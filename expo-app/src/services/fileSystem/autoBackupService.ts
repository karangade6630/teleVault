import { Linking, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import * as MediaLibrary from 'expo-media-library/legacy';
import { Directory as ModernDirectory, File as ModernFile } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as TaskManager from 'expo-task-manager';
import {
  CAMERA_BACKUP_FOLDER_ID,
  CAMERA_BACKUP_FOLDER_NAME,
} from '../../constants/telegram';
import type {
  AutoBackupConfig,
  BackupErrorCode,
  BackupFolderSource,
  ChannelVerificationResult,
  FailedBackupItem,
  FolderBackupStats,
  FolderTypeFilters,
  PickedCollectionAsset,
  StorageChannel,
  VaultFile,
} from '../../types/domain';
import { classifyDetailedMediaKind, classifyMimeType } from '../../utils/formatters';
import { extractPhotoCapturedAtIso } from '../../utils/exifDate';
import {
  getBackedUpAssetsMap,
  listFailedBackupItems,
  markAssetBackedUp,
  promotePermissionRevokedItems,
  recordFailedBackupItem,
  removeFailedBackupItem,
} from '../database/repositories/backupRepo';
import { getSavedChannelConfig, verifyChannelAccess } from '../telegram/telegramChannel';
import { getAutoBackupConfig, saveAutoBackupConfig } from '../database/repositories/settingsRepo';
import { listActiveFolders, upsertFolder } from '../database/repositories/folderRepo';
import { publishFolderMetadata } from '../telegram/telegramMessages';
import { uploadFileToChannel } from '../telegram/telegramUpload';
import {
  classifyChannelError,
  isAuthInvalidTelegramError,
  isTransientTelegramError,
  normalizeTelegramError,
  resetTelegramClient,
} from '../telegram/telegramClient';
import { upsertFile } from '../database/repositories/fileRepo';
import { generateUploadThumbnail } from '../thumbnails/thumbnailService';
import { getCachedFilePath } from '../cache/lruCache';
import {
  showBackupPausedNotification,
  uploadBatchCoordinator,
} from './backgroundTransfers';
import {
  buildLocalAssetFingerprint,
  detectBackupAssetDisposition,
} from './uploadBatchFormatter';
import { evaluatePowerGuard, type PowerGuardResult } from './powerThermalService';
import { useLiveBackupStore } from '../../stores/liveBackupStore';

let activeBackupLock = false;
const mirroredFolderLocks = new Map<string, Promise<string>>();

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type OptionalExpoBackgroundTaskModule = {
  registerTaskAsync?: (
    taskName: string,
    options?: { minimumInterval?: number }
  ) => Promise<void>;
  unregisterTaskAsync?: (taskName: string) => Promise<void>;
  BackgroundTaskResult?: {
    Success?: number;
    Failed?: number;
  };
};

const BACKGROUND_TASK_SUCCESS = 1;
const BACKGROUND_TASK_FAILED = 2;
const MAX_LOCAL_CACHE_SEED_BYTES = 25 * 1024 * 1024;
const MAX_SCAN_DEPTH = 5;
const MEDIA_PAGE_SIZE = 100;

export const AUTO_BACKUP_TASK_NAME = 'TELEVAULT_CAMERA_AUTO_BACKUP';
const APP_FILES_BACKUP_DIR = `${FileSystem.documentDirectory ?? ''}TeleVaultBackup/`;
const IOS_FILES_BACKUP_DIR = APP_FILES_BACKUP_DIR;
const PICKED_COLLECTION_STAGING_DIR = `${FileSystem.documentDirectory ?? ''}TeleVaultPickedStaging/`;
const DEFAULT_ANDROID_DOCUMENTS_TREE_URI =
  'content://com.android.externalstorage.documents/document/primary%3ADocuments';

export function isBlockedAndroidSafUri(uri: string): boolean {
  if (!uri) return false;
  try {
    const decoded = decodeURIComponent(uri).toLowerCase();
    const afterTree = decoded.includes('/tree/')
      ? decoded.split('/tree/').pop() || decoded
      : decoded;
    const cleaned = afterTree.replace(/\/+$/, '').trim();
    if (
      cleaned === 'primary:' ||
      cleaned === 'primary' ||
      cleaned === 'primary:/' ||
      cleaned === 'home:'
    ) {
      return true;
    }
    const rel = cleaned.includes(':') ? cleaned.split(':').pop() || '' : cleaned;
    const norm = rel.replace(/^\/+|\/+$/g, '');
    return (
      norm === '' ||
      norm === 'download' ||
      norm === 'downloads' ||
      norm === 'android' ||
      norm === 'android/data' ||
      norm === 'android/obb'
    );
  } catch {
    return false;
  }
}

export function classifyBackupErrorCode(err: unknown): BackupErrorCode {
  if (classifyChannelError(err).fatal) {
    return 'WAITING_FOR_CHANNEL';
  }
  const norm = normalizeTelegramError(err);
  if (norm.code === 'EMPTY_FILE') return 'EMPTY_FILE';
  if (norm.code === 'FILE_NOT_FOUND') return 'FILE_MISSING';
  if (norm.code === 'FLOOD_WAIT' || norm.code === 'NETWORK_TIMEOUT' || isTransientTelegramError(err)) {
    return 'NETWORK_ERROR';
  }
  const raw = String((err as { message?: string })?.message || '').toLowerCase();
  if (raw.includes('permission') || raw.includes('eacces') || raw.includes('revoked') || raw.includes('expired')) {
    return 'PERMISSION_REVOKED';
  }
  if (raw.includes('file_not_found') || raw.includes('missing') || raw.includes('no such file')) {
    return 'FILE_MISSING';
  }
  if (raw.includes('0-byte') || raw.includes('empty')) {
    return 'EMPTY_FILE';
  }
  return 'TELEGRAM_ERROR';
}

function inferMimeFromFileName(fileName: string, fallbackMediaType?: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (fallbackMediaType === 'video') return 'video/mp4';
  if (fallbackMediaType === 'photo') return 'image/jpeg';
  if (fallbackMediaType === 'audio') return 'audio/mpeg';
  return 'application/octet-stream';
}

export const DEFAULT_FOLDER_FILTERS: FolderTypeFilters = {
  photos: true,
  videos: true,
  pdfs: true,
  docs: true,
  audio: true,
  other: false,
};

export function resolveFolderFilters(
  folder: Pick<BackupFolderSource, 'filters'> | undefined,
  config: AutoBackupConfig
): FolderTypeFilters {
  if (folder?.filters) {
    return folder.filters;
  }
  return {
    photos: config.includePhotos !== false,
    videos: Boolean(config.includeVideos),
    pdfs: Boolean(config.includeDocuments),
    docs: Boolean(config.includeDocuments),
    audio: Boolean(config.includeAudio),
    other: false,
  };
}

function isCategoryAllowed(
  mimeType: string,
  fileName: string,
  filters: FolderTypeFilters
): boolean {
  const kind = classifyDetailedMediaKind(mimeType, fileName);
  if (kind === 'image') return filters.photos;
  if (kind === 'video') return filters.videos;
  if (kind === 'pdf') return filters.pdfs;
  if (kind === 'document') return filters.docs;
  if (kind === 'audio') return filters.audio;
  return filters.other;
}

function extractFolderDisplayNameFromSafUri(uri: string): string {
  try {
    const decoded = decodeURIComponent(uri);
    const afterColon = decoded.includes(':') ? decoded.split(':').pop() || decoded : decoded;
    const clean = afterColon.replace(/\/+$/, '');
    const leaf = clean.split('/').pop();
    return leaf && leaf.trim() ? leaf.trim() : 'Device Folder';
  } catch {
    return 'Device Folder';
  }
}

function extractFileNameFromUri(uri: string): string {
  try {
    const decoded = decodeURIComponent(uri);
    const segment = decoded.split('/').pop() || decoded;
    const afterColon = segment.includes(':') ? segment.split(':').pop() || segment : segment;
    return afterColon.trim() || `file_${Date.now()}`;
  } catch {
    return `file_${Date.now()}`;
  }
}

export function formatActionableBackupError(err: unknown): string {
  if (isAuthInvalidTelegramError(err)) {
    return 'Telegram session expired. Sign in again in Settings to resume uploads.';
  }
  const chErr = classifyChannelError(err);
  if (chErr.fatal) {
    return chErr.message;
  }
  const norm = normalizeTelegramError(err);
  if (norm.code === 'FLOOD_WAIT') {
    return `Telegram rate limit active (${norm.waitSeconds ?? 10}s). Retry shortly.`;
  }
  if (norm.code === 'EMPTY_FILE') {
    return 'Skipped 0-byte empty or placeholder file.';
  }
  if (norm.code === 'FILE_NOT_FOUND') {
    return 'File missing or permission revoked on device.';
  }
  if (norm.code === 'NETWORK_TIMEOUT' || isTransientTelegramError(err)) {
    return 'Network interrupted while uploading to Telegram. Tap Retry Failed to resume.';
  }
  const raw = (err as { message?: string })?.message || norm.message || 'Upload failed.';
  if (raw.includes('ACCESS_MEDIA_LOCATION') || raw.includes('exifInterface')) {
    return 'Skipped EXIF metadata read safely; retry to upload file.';
  }
  if (raw.toLowerCase().includes('permission') || raw.includes('EACCES')) {
    return 'Folder or file permission was revoked. Re-grant access in Folder Scanner.';
  }
  return raw;
}

export function isRetryableBackupError(err: unknown): boolean {
  if (isAuthInvalidTelegramError(err)) return false;
  if (classifyChannelError(err).fatal) return true;
  const norm = normalizeTelegramError(err);
  if (norm.code === 'EMPTY_FILE') return false;
  if (norm.code === 'FILE_NOT_FOUND') return true;
  if (norm.code === 'FLOOD_WAIT' || norm.code === 'NETWORK_TIMEOUT') return true;
  if (isTransientTelegramError(err)) return true;
  const raw = String((err as { message?: string })?.message || '').toLowerCase();
  if (raw.includes('0-byte')) {
    return false;
  }
  return true;
}

export interface MediaLibraryAccessStatus {
  granted: boolean;
  accessPrivileges: 'all' | 'limited' | 'none';
}

export async function getMediaLibraryAccessStatus(): Promise<MediaLibraryAccessStatus> {
  try {
    const perm = await MediaLibrary.getPermissionsAsync(false);
    const privileges =
      (perm as { accessPrivileges?: 'all' | 'limited' | 'none' }).accessPrivileges ??
      (perm.granted ? 'all' : 'none');
    return {
      granted: perm.status === 'granted' || Boolean(perm.granted),
      accessPrivileges: privileges,
    };
  } catch {
    return { granted: false, accessPrivileges: 'none' };
  }
}

export async function requestAutoBackupPermission(): Promise<boolean> {
  try {
    const { status } = await MediaLibrary.requestPermissionsAsync(false);
    return status === 'granted';
  } catch {
    // Missing native module / manifest entry must surface as "not granted", never as a crash.
    return false;
  }
}

export async function presentIosLimitedPhotoPicker(): Promise<void> {
  try {
    const fn = (MediaLibrary as { presentPermissionsPickerAsync?: () => Promise<void> })
      .presentPermissionsPickerAsync;
    if (typeof fn === 'function') {
      await fn();
      return;
    }
    await Linking.openSettings();
  } catch {
    await Linking.openSettings().catch(() => undefined);
  }
}

export async function openSystemAppSettings(): Promise<void> {
  await Linking.openSettings().catch(() => undefined);
}

export async function ensureMirroredBackupFolder(
  channel: StorageChannel,
  folderName: string
): Promise<string> {
  const cleanName = (folderName || '').trim() || CAMERA_BACKUP_FOLDER_NAME;
  const lockKey = `${channel.channelId}:${cleanName.toLowerCase()}`;
  const inFlight = mirroredFolderLocks.get(lockKey);
  if (inFlight) return inFlight;

  const task = (async () => {
    const folders = await listActiveFolders();
    const existing = folders.find(
      (f) => f.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (existing) {
      if (existing.sync_status === 'pending') {
        try {
          const msgId = await publishFolderMetadata(channel, {
            id: existing.id,
            name: existing.name,
            parentId: existing.parent_id,
            createdAt: existing.created_at,
            updatedAt: existing.updated_at,
          });
          await upsertFolder({
            id: existing.id,
            name: existing.name,
            parentId: existing.parent_id,
            telegramMessageId: msgId,
            createdAt: existing.created_at,
            updatedAt: existing.updated_at,
            syncStatus: 'synced',
          });
        } catch {
          // Keep local mirrored folder usable even if metadata publish is transient
        }
      }
      return existing.id;
    }

    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32);
    const folderId =
      cleanName === CAMERA_BACKUP_FOLDER_NAME
        ? CAMERA_BACKUP_FOLDER_ID
        : `bkp_dir_${slug || Date.now()}`;

    const now = new Date().toISOString();
    const folderInput = {
      id: folderId,
      name: cleanName,
      parentId: 'root',
      createdAt: now,
      updatedAt: now,
      syncStatus: 'synced',
    };
    const msgId = await publishFolderMetadata(channel, folderInput);
    await upsertFolder({ ...folderInput, telegramMessageId: msgId });
    return folderId;
  })().finally(() => {
    mirroredFolderLocks.delete(lockKey);
  });

  mirroredFolderLocks.set(lockKey, task);
  return task;
}

async function ensureIosFilesBaseDir(): Promise<void> {
  if (!FileSystem.documentDirectory) return;
  const info = await FileSystem.getInfoAsync(APP_FILES_BACKUP_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(APP_FILES_BACKUP_DIR, { intermediates: true });
  }
}

export async function ensureAppBackupFolderSource(): Promise<BackupFolderSource> {
  await ensureIosFilesBaseDir();
  const collected: Array<{ uri: string; fileName: string; relKey: string; size: number; mtimeMs?: number }> = [];
  if (APP_FILES_BACKUP_DIR) {
    await collectIosFilesRecursive(APP_FILES_BACKUP_DIR, '', 0, collected).catch(() => undefined);
  }
  return {
    id: Platform.OS === 'ios' ? 'ios_dir:__root__' : 'app_dir:__root__',
    name: Platform.OS === 'ios' ? 'TeleVault Files (iOS)' : 'App Backup Folder',
    kind: Platform.OS === 'ios' ? 'ios_files_dir' : 'app_backup_dir',
    assetCount: collected.length,
    permissionMissing: false,
    lastError: null,
  };
}

async function collectSafFilesRecursive(
  dirUri: string,
  depth: number,
  visited: Set<string>,
  out: Array<{ uri: string; fileName: string; size: number; mtimeMs?: number }>
): Promise<void> {
  if (depth > MAX_SCAN_DEPTH || visited.has(dirUri)) return;
  visited.add(dirUri);

  const saf = FileSystem.StorageAccessFramework;
  if (!saf) return;
  const children = await saf.readDirectoryAsync(dirUri);

  for (const childUri of children) {
    const fileName = extractFileNameFromUri(childUri);
    if (fileName.startsWith('.')) continue;

    let isDir = false;
    let size = 0;
    let mtimeMs: number | undefined;
    try {
      const info = await FileSystem.getInfoAsync(childUri);
      isDir = Boolean(info.isDirectory);
      size = Number((info as { size?: number }).size || 0);
      const rawMod = Number((info as { modificationTime?: number }).modificationTime || 0);
      if (Number.isFinite(rawMod) && rawMod > 0) {
        mtimeMs = rawMod < 10_000_000_000 ? rawMod * 1000 : rawMod;
      }
    } catch {
      // Some Android SAF providers throw getInfoAsync on subtree URIs; probe directory safely
      try {
        await saf.readDirectoryAsync(childUri);
        isDir = true;
      } catch {
        isDir = false;
      }
    }

    if (isDir) {
      await collectSafFilesRecursive(childUri, depth + 1, visited, out).catch(() => undefined);
    } else {
      out.push({ uri: childUri, fileName, size, mtimeMs });
    }
  }
}

async function collectIosFilesRecursive(
  dirUri: string,
  relPrefix: string,
  depth: number,
  out: Array<{ uri: string; fileName: string; relKey: string; size: number; mtimeMs?: number }>
): Promise<void> {
  if (depth > MAX_SCAN_DEPTH) return;
  const entries = await FileSystem.readDirectoryAsync(dirUri);
  for (const entry of entries) {
    if (entry.startsWith('.')) continue;
    const cleanDir = dirUri.endsWith('/') ? dirUri : `${dirUri}/`;
    const childUri = `${cleanDir}${entry}`;
    try {
      const info = await FileSystem.getInfoAsync(childUri);
      if (!info.exists) continue;
      if (info.isDirectory) {
        await collectIosFilesRecursive(
          `${childUri}/`,
          relPrefix ? `${relPrefix}/${entry}` : entry,
          depth + 1,
          out
        );
      } else {
        const size = Number((info as { size?: number }).size || 0);
        const rawMod = Number((info as { modificationTime?: number }).modificationTime || 0);
        const mtimeMs =
          Number.isFinite(rawMod) && rawMod > 0
            ? rawMod < 10_000_000_000
              ? rawMod * 1000
              : rawMod
            : undefined;
        if (size > 0) {
          out.push({
            uri: childUri,
            fileName: entry,
            relKey: relPrefix ? `${relPrefix}/${entry}` : entry,
            size,
            mtimeMs,
          });
        }
      }
    } catch {
      // Skip unreadable entry safely
    }
  }
}

export async function scanDeviceFoldersForBackup(
  existingFolders: BackupFolderSource[] = []
): Promise<{ permissionGranted: boolean; folders: BackupFolderSource[] }> {
  const discovered: BackupFolderSource[] = [];
  const seenIds = new Set<string>();
  const existingById = new Map(existingFolders.map((f) => [f.id, f]));

  const permissionGranted = await requestAutoBackupPermission();

  if (permissionGranted) {
    try {
      const albums = await MediaLibrary.getAlbumsAsync({ includeSmartAlbums: true });
      const sorted = [...albums]
        .filter((a) => Number(a.assetCount || 0) > 0)
        .sort((a, b) => Number(b.assetCount || 0) - Number(a.assetCount || 0));

      for (const album of sorted) {
        if (!seenIds.has(album.id)) {
          seenIds.add(album.id);
          discovered.push({
            id: album.id,
            name: album.title || 'Album',
            kind: 'media_album',
            assetCount: Number(album.assetCount || 0),
            permissionMissing: false,
            lastError: null,
          });
        }
      }
    } catch {
      // Fallback safely if album enumeration fails on restricted devices
    }
  }

  // Re-verify any previously added Android SAF directories; keep revoked ones visible for Re-grant
  if (Platform.OS === 'android' && FileSystem.StorageAccessFramework) {
    for (const saved of existingFolders) {
      if (saved.kind !== 'saf_directory' || seenIds.has(saved.id)) continue;
      seenIds.add(saved.id);
      try {
        const collected: Array<{ uri: string; fileName: string; size: number }> = [];
        await collectSafFilesRecursive(saved.id, 0, new Set(), collected);
        await promotePermissionRevokedItems(saved.id).catch(() => undefined);
        discovered.push({
          ...saved,
          assetCount: collected.length,
          permissionMissing: false,
          lastError: null,
        });
      } catch {
        discovered.push({
          ...saved,
          permissionMissing: true,
          lastError: 'Folder access permission was revoked. Tap Re-grant to restore access.',
        });
      }
    }
  }

  // Scan App Backup Folder (Android app-specific persistent folder)
  if (
    Platform.OS === 'android' ||
    existingFolders.some((f) => f.kind === 'app_backup_dir')
  ) {
    try {
      const appSrc = await ensureAppBackupFolderSource();
      if (!seenIds.has(appSrc.id) && ((appSrc.assetCount ?? 0) > 0 || existingById.has(appSrc.id))) {
        seenIds.add(appSrc.id);
        discovered.push(appSrc);
      }
    } catch {
      // Safe fallback
    }
  }

  // Preserve previously saved media albums if media permission is temporarily missing
  for (const saved of existingFolders) {
    if (saved.kind === 'media_album' && !seenIds.has(saved.id)) {
      seenIds.add(saved.id);
      discovered.push({
        ...saved,
        permissionMissing: !permissionGranted,
        lastError: !permissionGranted
          ? 'Media library permission is required to read this album.'
          : existingById.get(saved.id)?.lastError ?? null,
      });
    }
  }

  // Re-verify any previously added iOS native picked directories; surface expiry for 1-tap Re-grant
  if (Platform.OS === 'ios' || existingFolders.some((f) => f.kind === 'ios_picked_dir')) {
    for (const saved of existingFolders) {
      if (saved.kind !== 'ios_picked_dir' || seenIds.has(saved.id)) continue;
      seenIds.add(saved.id);
      try {
        const collected: Array<{ uri: string; fileName: string; relKey: string; size: number }> = [];
        await collectModernDirectoryRecursive(new ModernDirectory(saved.id), '', 0, collected);
        discovered.push({
          ...saved,
          assetCount: collected.length,
          permissionMissing: false,
          lastError: null,
        });
      } catch {
        discovered.push({
          ...saved,
          permissionMissing: true,
          lastError:
            'iOS folder access expired after app restart. Tap Re-grant to re-select this folder or pick files directly.',
        });
      }
    }
  }

  // Re-verify any cross-platform picked file / photo collections
  for (const saved of existingFolders) {
    if (saved.kind !== 'picked_collection' || seenIds.has(saved.id)) continue;
    seenIds.add(saved.id);
    const verified = await verifyPickedCollectionSource(saved);
    discovered.push(verified);
  }

  // Scan iOS Files App / TeleVaultBackup subfolders (and root if non-empty)
  if (Platform.OS === 'ios' || existingFolders.some((f) => f.kind === 'ios_files_dir')) {
    try {
      await ensureIosFilesBaseDir();
      const entries = await FileSystem.readDirectoryAsync(IOS_FILES_BACKUP_DIR);
      let rootFileCount = 0;

      for (const entry of entries) {
        const fullPath = `${IOS_FILES_BACKUP_DIR}${entry}`;
        const info = await FileSystem.getInfoAsync(fullPath);
        if (info.exists && info.isDirectory) {
          const collected: Array<{ uri: string; fileName: string; relKey: string; size: number }> = [];
          await collectIosFilesRecursive(`${fullPath}/`, '', 0, collected).catch(() => undefined);
          const folderId = `ios_dir:${entry}`;
          if (!seenIds.has(folderId)) {
            seenIds.add(folderId);
            discovered.push({
              id: folderId,
              name: entry,
              kind: 'ios_files_dir',
              assetCount: collected.length,
              permissionMissing: false,
              lastError: null,
            });
          }
        } else if (info.exists) {
          rootFileCount += 1;
        }
      }

      const rootId = 'ios_dir:__root__';
      if (!seenIds.has(rootId)) {
        seenIds.add(rootId);
        discovered.push({
          id: rootId,
          name: 'TeleVault Files (iOS)',
          kind: 'ios_files_dir',
          assetCount: rootFileCount,
          permissionMissing: false,
          lastError: null,
        });
      }
    } catch {
      // Safe fallback
    }
  }

  return { permissionGranted, folders: discovered };
}

async function collectModernDirectoryRecursive(
  dir: ModernDirectory,
  relPrefix: string,
  depth: number,
  out: Array<{ uri: string; fileName: string; relKey: string; size: number }>
): Promise<void> {
  if (depth > MAX_SCAN_DEPTH) return;
  const entries = dir.list();
  for (const item of entries) {
    const name = (item.name || extractFileNameFromUri(item.uri)).trim();
    if (!name || name.startsWith('.')) continue;
    const isSubDir = item instanceof ModernDirectory || typeof (item as ModernDirectory).list === 'function';
    if (isSubDir) {
      await collectModernDirectoryRecursive(
        item as ModernDirectory,
        relPrefix ? `${relPrefix}/${name}` : name,
        depth + 1,
        out
      );
    } else {
      const size = Number((item as ModernFile).size || 0);
      if (size > 0) {
        out.push({
          uri: item.uri,
          fileName: name,
          relKey: relPrefix ? `${relPrefix}/${name}` : name,
          size,
        });
      }
    }
  }
}

async function verifyPickedCollectionSource(saved: BackupFolderSource): Promise<BackupFolderSource> {
  const assets = saved.pickedAssets ?? [];
  if (assets.length === 0) {
    return { ...saved, permissionMissing: false, lastError: null, assetCount: 0 };
  }
  const backedUpMap = await getBackedUpAssetsMap().catch(() => new Map());
  let readableUnbacked = 0;
  let missingUnbacked = 0;
  for (const asset of assets) {
    const dedupKey = `picked:${saved.id}:${asset.fileName}:${asset.size}`;
    if (backedUpMap.has(dedupKey)) {
      readableUnbacked += 1;
      continue;
    }
    const targetUri = asset.stagedUri || asset.uri;
    const info = await resolveLocalFileSize(targetUri, asset.size);
    if (info.exists) {
      readableUnbacked += 1;
    } else {
      missingUnbacked += 1;
    }
  }
  const needsRecovery = readableUnbacked === 0 && missingUnbacked > 0;
  return {
    ...saved,
    assetCount: assets.length,
    permissionMissing: needsRecovery,
    lastError: needsRecovery
      ? 'Picked file access expired before upload. Tap Re-grant to pick those files again.'
      : null,
  };
}

export interface SafPickOutcome {
  folder: BackupFolderSource | null;
  cancelled: boolean;
  blockedBySystem?: boolean;
  error?: string;
}

export async function pickCustomBackupFolderAndroidWithOutcome(): Promise<SafPickOutcome> {
  if (Platform.OS !== 'android' || !FileSystem.StorageAccessFramework) {
    return { folder: null, cancelled: true };
  }
  let perms: { granted: boolean; directoryUri?: string };
  try {
    perms = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync(
      DEFAULT_ANDROID_DOCUMENTS_TREE_URI
    );
  } catch {
    perms = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  }

  if (!perms.granted || !perms.directoryUri) {
    return { folder: null, cancelled: true };
  }

  if (isBlockedAndroidSafUri(perms.directoryUri)) {
    return {
      folder: null,
      cancelled: false,
      blockedBySystem: true,
      error:
        'Android blocks selecting root internal storage or top-level Download/Android folders. Choose a subfolder inside Documents/Pictures, use App Backup Folder, or pick files directly.',
    };
  }

  let count = 0;
  try {
    const collected: Array<{ uri: string; fileName: string; size: number }> = [];
    await collectSafFilesRecursive(perms.directoryUri, 0, new Set(), collected);
    count = collected.length;
    await promotePermissionRevokedItems(perms.directoryUri).catch(() => undefined);
  } catch {
    return {
      folder: null,
      cancelled: false,
      blockedBySystem: true,
      error:
        'Android blocked access to that folder ("Can\'t use this folder"). Pick a subfolder inside Documents, use App Backup Folder, or pick files directly.',
    };
  }

  return {
    cancelled: false,
    folder: {
      id: perms.directoryUri,
      name: extractFolderDisplayNameFromSafUri(perms.directoryUri),
      kind: 'saf_directory',
      assetCount: count,
      permissionMissing: false,
      lastError: null,
    },
  };
}

export async function pickCustomBackupFolderAndroid(): Promise<BackupFolderSource | null> {
  const outcome = await pickCustomBackupFolderAndroidWithOutcome();
  return outcome.folder;
}

export async function pickExternalDirectoryIos(): Promise<{
  folder: BackupFolderSource | null;
  cancelled: boolean;
  error?: string;
}> {
  if (Platform.OS !== 'ios') {
    return { folder: null, cancelled: true };
  }
  if (typeof ModernDirectory?.pickDirectoryAsync !== 'function') {
    return {
      folder: null,
      cancelled: false,
      error: 'Native iOS folder picker is unavailable in this build. Use Pick Files to import into a folder.',
    };
  }
  try {
    const picked = await ModernDirectory.pickDirectoryAsync();
    if (!picked) {
      return { folder: null, cancelled: true };
    }
    const collected: Array<{ uri: string; fileName: string; relKey: string; size: number }> = [];
    await collectModernDirectoryRecursive(picked, '', 0, collected);
    const displayName =
      (picked.name && picked.name.trim()) ||
      extractFileNameFromUri(picked.uri) ||
      'iOS Folder';
    return {
      cancelled: false,
      folder: {
        id: picked.uri,
        name: displayName,
        kind: 'ios_picked_dir',
        assetCount: collected.length,
        permissionMissing: false,
        lastError: null,
      },
    };
  } catch (err) {
    const rawMsg = String((err as { message?: string })?.message || '');
    if (rawMsg.toLowerCase().includes('cancel')) {
      return { folder: null, cancelled: true };
    }
    return {
      folder: null,
      cancelled: false,
      error: rawMsg || 'Could not open that iOS folder. Try Pick Files to import files directly.',
    };
  }
}

export interface PendingDocumentImportDraft {
  folderName: string;
  assets: DocumentPicker.DocumentPickerAsset[];
}

export interface PendingCollectionImportDraft {
  folderName: string;
  assets: PickedCollectionAsset[];
}

export async function pickDocumentsDraft(
  targetFolderName = 'Documents Backup'
): Promise<PendingDocumentImportDraft | null> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
    type: '*/*',
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }

  const safeName = targetFolderName.replace(/[\\/]/g, '_').trim() || 'Documents Backup';
  return {
    folderName: safeName,
    assets: result.assets,
  };
}

export async function pickDocumentsCollectionDraft(
  targetFolderName = 'Downloads'
): Promise<PendingCollectionImportDraft | null> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
    type: '*/*',
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }

  const cleanName = targetFolderName.replace(/[\\/]/g, '_').trim() || 'Downloads';
  const assets: PickedCollectionAsset[] = result.assets.map((a) => ({
    uri: a.uri,
    fileName: a.name || extractFileNameFromUri(a.uri),
    mimeType: a.mimeType || inferMimeFromFileName(a.name || extractFileNameFromUri(a.uri)),
    size: Number(a.size || 0),
  }));
  return { folderName: cleanName, assets };
}

export async function pickVisualMediaCollectionDraft(
  targetFolderName = 'Phone Media'
): Promise<PendingCollectionImportDraft | null> {
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: true,
    quality: 1,
  });

  if (picked.canceled || !picked.assets || picked.assets.length === 0) {
    return null;
  }

  const cleanName = targetFolderName.replace(/[\\/]/g, '_').trim() || 'Phone Media';
  const assets: PickedCollectionAsset[] = [];
  for (const item of picked.assets) {
    const fallbackName =
      item.type === 'video' ? `video_${Date.now()}.mp4` : `photo_${Date.now()}.jpg`;
    const fileName = item.fileName || fallbackName;
    let size = Number(item.fileSize || 0);
    if (size <= 0) {
      const info = await resolveLocalFileSize(item.uri);
      size = info.size;
    }
    assets.push({
      uri: item.uri,
      fileName,
      mimeType: item.mimeType || inferMimeFromFileName(fileName, item.type ?? undefined),
      size,
    });
  }
  return { folderName: cleanName, assets };
}

export async function commitPickedCollectionFolder(
  targetFolderName: string,
  assets: PickedCollectionAsset[],
  filters?: FolderTypeFilters,
  existingFolder?: BackupFolderSource
): Promise<BackupFolderSource> {
  const cleanName = targetFolderName.replace(/[\\/]/g, '_').trim() || 'Downloads';
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || `col_${Date.now()}`;
  const folderId = existingFolder?.kind === 'picked_collection' ? existingFolder.id : `picked_dir:${slug}`;

  const stagingDir = `${PICKED_COLLECTION_STAGING_DIR}${slug}/`;
  try {
    const baseInfo = await FileSystem.getInfoAsync(PICKED_COLLECTION_STAGING_DIR);
    if (!baseInfo.exists) {
      await FileSystem.makeDirectoryAsync(PICKED_COLLECTION_STAGING_DIR, { intermediates: true });
    }
    const dirInfo = await FileSystem.getInfoAsync(stagingDir);
    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(stagingDir, { intermediates: true });
    }
  } catch {
    // Fallback to raw URI if staging dir cannot be created
  }

  const stagedAssets: PickedCollectionAsset[] = [];
  for (const asset of assets) {
    const safeFileName = asset.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const dest = `${stagingDir}${Date.now()}_${safeFileName}`;
    let stagedUri: string | null = null;
    try {
      await FileSystem.copyAsync({ from: asset.uri, to: dest });
      const info = await resolveLocalFileSize(dest, asset.size);
      if (info.exists && info.size > 0) {
        stagedUri = dest;
        stagedAssets.push({ ...asset, size: info.size, stagedUri });
        continue;
      }
    } catch {
      // Keep original URI cleanly if direct copy fails
    }
    stagedAssets.push({ ...asset, stagedUri });
  }

  const previous = existingFolder?.kind === 'picked_collection' ? existingFolder.pickedAssets ?? [] : [];
  const mergedByKey = new Map<string, PickedCollectionAsset>();
  for (const prev of previous) {
    mergedByKey.set(`${prev.fileName}:${prev.size}`, prev);
  }
  for (const next of stagedAssets) {
    mergedByKey.set(`${next.fileName}:${next.size}`, next);
  }
  const merged = Array.from(mergedByKey.values());

  return {
    id: folderId,
    name: cleanName,
    kind: 'picked_collection',
    assetCount: merged.length,
    permissionMissing: false,
    lastError: null,
    filters: filters ?? existingFolder?.filters ?? { ...DEFAULT_FOLDER_FILTERS },
    pickedAssets: merged,
  };
}

export async function commitPickedDocumentsFolder(
  targetFolderName: string,
  assets: DocumentPicker.DocumentPickerAsset[],
  filters?: FolderTypeFilters
): Promise<BackupFolderSource> {
  await ensureIosFilesBaseDir();
  const safeName = targetFolderName.replace(/[\\/]/g, '_').trim() || 'Documents Backup';
  const dirPath = `${IOS_FILES_BACKUP_DIR}${safeName}/`;
  const dirInfo = await FileSystem.getInfoAsync(dirPath);
  if (!dirInfo.exists) {
    await FileSystem.makeDirectoryAsync(dirPath, { intermediates: true });
  }

  for (const asset of assets) {
    const dest = `${dirPath}${asset.name || `file_${Date.now()}`}`;
    await FileSystem.copyAsync({ from: asset.uri, to: dest });
  }

  const collected: Array<{ uri: string; fileName: string; relKey: string; size: number }> = [];
  await collectIosFilesRecursive(dirPath, '', 0, collected).catch(() => undefined);
  return {
    id: `ios_dir:${safeName}`,
    name: safeName,
    kind: 'ios_files_dir',
    assetCount: collected.length,
    permissionMissing: false,
    lastError: null,
    filters: filters ?? { ...DEFAULT_FOLDER_FILTERS },
  };
}

export async function importDocumentsIntoFolder(
  targetFolderName = 'Documents Backup'
): Promise<BackupFolderSource | null> {
  const draft = await pickDocumentsDraft(targetFolderName);
  if (!draft) return null;
  return commitPickedDocumentsFolder(draft.folderName, draft.assets);
}

async function resolveSafeMediaAssetUri(asset: MediaLibrary.Asset): Promise<{
  uri: string;
  reportedSize: number;
  needsTempCopy: boolean;
} | null> {
  let localUri = asset.uri || '';
  let reportedSize = 0;

  // NEVER invoke getAssetInfoAsync on Android — Android's ExpoMediaLibrary throws ExifInterface
  // ACCESS_MEDIA_LOCATION SecurityException when ACCESS_MEDIA_LOCATION is intentionally omitted.
  if (
    Platform.OS === 'ios' &&
    (!localUri || localUri.startsWith('ph://') || localUri.startsWith('assets-library://'))
  ) {
    try {
      const info = await MediaLibrary.getAssetInfoAsync(asset.id, {
        shouldDownloadFromNetwork: false,
      });
      if (info?.localUri) localUri = info.localUri;
      reportedSize = Number((info as { fileSize?: number })?.fileSize || 0);
    } catch {
      // Fall back to asset.uri cleanly
    }
  }

  if (!localUri) return null;
  const needsTempCopy = !localUri.startsWith('file://');
  return {
    uri: localUri,
    reportedSize,
    needsTempCopy,
  };
}

async function resolveLocalFileSize(uri: string, reportedSize?: number): Promise<{
  exists: boolean;
  size: number;
}> {
  if (reportedSize && reportedSize > 0) {
    return { exists: true, size: reportedSize };
  }
  try {
    const info = await FileSystem.getInfoAsync(uri);
    return {
      exists: Boolean(info.exists),
      size: Number((info as { size?: number }).size || 0),
    };
  } catch {
    return { exists: uri.startsWith('content://') || uri.startsWith('ph://'), size: 0 };
  }
}

type OptionalExpoNetworkModule = {
  getNetworkStateAsync?: () => Promise<{
    isConnected?: boolean;
    type?: string;
  }>;
};

async function assertNetworkAllowed(wifiOnly: boolean): Promise<void> {
  if (!wifiOnly) return;
  try {
    const networkMod = requireOptionalNativeModule<OptionalExpoNetworkModule>('ExpoNetwork');
    if (!networkMod?.getNetworkStateAsync) {
      return;
    }
    const net = await networkMod.getNetworkStateAsync();
    if (net.isConnected === false) {
      throw new Error('No internet connection available for backup.');
    }
    const netType = String(net.type || '').toUpperCase();
    if (netType && netType !== 'WIFI' && netType !== 'ETHERNET') {
      throw new Error(
        'Wi-Fi Only mode is enabled. Connect to Wi-Fi or disable Wi-Fi Only to back up.'
      );
    }
  } catch (err) {
    if (err instanceof Error && (err.message.includes('Wi-Fi') || err.message.includes('internet'))) {
      throw err;
    }
  }
}

interface PendingBackupItem {
  dedupKey: string;
  folderId: string;
  folderName: string;
  folderKind: BackupFolderSource['kind'];
  sourceUri: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  needsTempCopy: boolean;
  mediaTypeHint: 'photo' | 'video' | 'audio' | 'document';
  fingerprint: string;
  isUpdate: boolean;
  existingFileId?: string;
  creationTimeMs?: number | null;
  modificationTimeMs?: number | null;
}

async function uploadSingleBackupItemWithRetry(params: {
  channel: StorageChannel;
  item: PendingBackupItem;
  folderIdCache: Map<string, string>;
  partConcurrency?: number;
  onProgress?: (percent: number) => void;
}): Promise<VaultFile> {
  const { channel, item, folderIdCache, partConcurrency, onProgress } = params;
  const fileId =
    item.isUpdate && item.existingFileId
      ? item.existingFileId
      : `bkp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let uploadUri = item.sourceUri;
  let tempUri: string | null = null;

  try {
    let targetFolderId = folderIdCache.get(item.folderName);
    if (!targetFolderId) {
      targetFolderId = await ensureMirroredBackupFolder(channel, item.folderName);
      folderIdCache.set(item.folderName, targetFolderId);
    }

    if (item.needsTempCopy || !uploadUri.startsWith('file://')) {
      const cacheBase = FileSystem.cacheDirectory;
      if (!cacheBase) {
        throw new Error('Local cache directory is unavailable.');
      }
      const safeName = item.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      tempUri = `${cacheBase}bkp_tmp_${fileId}_${safeName}`;
      await FileSystem.copyAsync({ from: item.sourceUri, to: tempUri });
      uploadUri = tempUri;
    }

    const verifiedInfo = await FileSystem.getInfoAsync(uploadUri);
    if (!verifiedInfo.exists) {
      throw new Error('FILE_NOT_FOUND');
    }
    const resolvedBytes = Number((verifiedInfo as { size?: number }).size || item.fileSize || 0);
    if (!Number.isFinite(resolvedBytes) || resolvedBytes <= 0) {
      throw new Error('EMPTY_FILE');
    }

    const thumbMeta =
      item.mediaTypeHint === 'photo' || item.mediaTypeHint === 'video'
        ? await generateUploadThumbnail(uploadUri, fileId, item.mimeType)
        : { localThumbUri: null, thumbBuffer: null, width: undefined, height: undefined };

    const rawModTime = Number((verifiedInfo as { modificationTime?: number }).modificationTime || 0);
    const fallbackModMs =
      item.modificationTimeMs ??
      (Number.isFinite(rawModTime) && rawModTime > 0
        ? rawModTime < 10_000_000_000
          ? rawModTime * 1000
          : rawModTime
        : null);
    const { capturedAt, sourceModifiedAt } = await extractPhotoCapturedAtIso({
      localUri: uploadUri,
      mimeType: item.mimeType,
      creationTimeMs: item.creationTimeMs,
      modificationTimeMs: fallbackModMs,
    });

    let uploadRes: Awaited<ReturnType<typeof uploadFileToChannel>> | null = null;
    let lastUploadErr: unknown = null;
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        uploadRes = await uploadFileToChannel({
          fileUri: uploadUri,
          fileId,
          fileName: item.fileName,
          mimeType: item.mimeType,
          fileSize: resolvedBytes,
          folderId: targetFolderId,
          channel,
          thumbBuffer: thumbMeta.thumbBuffer,
          mediaWidth: thumbMeta.width,
          mediaHeight: thumbMeta.height,
          capturedAt,
          sourceModifiedAt,
          partConcurrency,
          onProgress: onProgress ? ({ percent }) => onProgress(percent) : undefined,
        });
        break;
      } catch (err) {
        lastUploadErr = err;
        if (classifyChannelError(err).fatal || attempt >= maxAttempts || !isRetryableBackupError(err)) {
          throw err;
        }
        const norm = normalizeTelegramError(err);
        if (norm.code === 'FLOOD_WAIT' && norm.waitSeconds && norm.waitSeconds <= 45) {
          await delayMs((norm.waitSeconds + 1) * 1000);
        } else {
          await resetTelegramClient();
          await delayMs(900 * attempt);
        }
      }
    }

    if (!uploadRes) {
      throw lastUploadErr || new Error('Upload failed after retries.');
    }

    if (
      (item.mediaTypeHint === 'photo' || item.mediaTypeHint === 'video') &&
      resolvedBytes <= MAX_LOCAL_CACHE_SEED_BYTES
    ) {
      try {
        const cachedPath = await getCachedFilePath(fileId, item.fileName);
        await FileSystem.copyAsync({ from: uploadUri, to: cachedPath });
      } catch {
        // Non-fatal cache seed failure
      }
    }

    const updatedAt = resOrNow(uploadRes.uploadedAt);
    const mediaKind: VaultFile['mediaKind'] = item.mediaTypeHint === 'photo' ? 'photo' : 'document';
    const nextSyncStatus = item.isUpdate ? 'updated' : 'synced';
    await upsertFile({
      id: fileId,
      folderId: targetFolderId,
      fileName: item.fileName,
      mimeType: item.mimeType,
      fileSize: resolvedBytes,
      telegramMessageId: uploadRes.telegramMessageId,
      telegramChannelId: channel.channelId,
      checksum: uploadRes.checksum,
      thumbnailPath: thumbMeta.localThumbUri,
      uploadedAt: uploadRes.uploadedAt,
      updatedAt,
      capturedAt,
      sourceModifiedAt,
      temporaryHold: false,
      sourceType: 'app',
      mediaKind,
      syncStatus: nextSyncStatus,
    });

    await markAssetBackedUp({
      assetId: item.dedupKey,
      fileId,
      fileName: item.fileName,
      mediaType: item.mediaTypeHint,
      fingerprint: item.fingerprint,
    });

    // Returned so the UI can show the file instantly without re-reading the whole database.
    return {
      id: fileId,
      folder_id: targetFolderId,
      file_name: item.fileName,
      mime_type: item.mimeType,
      file_size: resolvedBytes,
      telegram_message_id: uploadRes.telegramMessageId,
      telegram_channel_id: channel.channelId,
      checksum: uploadRes.checksum,
      thumbnail_path: thumbMeta.localThumbUri,
      uploaded_at: uploadRes.uploadedAt,
      updated_at: updatedAt,
      captured_at: capturedAt,
      deleted_at: null,
      sync_status: nextSyncStatus,
      cacheControl: '',
      customMetadata: {},
      temporaryHold: false,
      sourceType: 'app',
      mediaKind,
    };
  } finally {
    if (tempUri) {
      await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => undefined);
    }
  }
}

function resOrNow(val: string | undefined): string {
  return val && val.trim() ? val : new Date().toISOString();
}


export interface BackupRunHooks {
  /** Status line for the Transfers screen ("Backing up IMG_1.jpg (3/40) → Camera"). */
  onAssetProgress?: (info: {
    fileName: string;
    folderName: string;
    index: number;
    total: number;
  }) => void;
  /** Fired as soon as a destination folder exists (BEFORE its first file uploads). */
  onFolderReady?: (folderName: string, folderId: string) => void;
  /** Fired right after each file is on Telegram + saved locally, so the UI can show it instantly. */
  onFileUploaded?: (file: VaultFile) => void;
}

interface UploadQueueResult {
  uploadedCount: number;
  updatedCount: number;
  failedCount: number;
  deferredReason?: string;
  fatalChannelVerification?: ChannelVerificationResult;
  completedFolders: Set<string>;
}

const GUARD_REFRESH_MS = 10_000;

/**
 * Uploads backup items with adaptive parallelism:
 *  1. every destination folder is created FIRST (so it already exists in the app while files upload),
 *  2. every item is registered as "queued" in the live store and consolidated notification manager,
 *  3. a small worker pool uploads files; the pool size follows battery / charging state.
 */
async function runUploadQueue(params: {
  channel: StorageChannel;
  items: PendingBackupItem[];
  config: AutoBackupConfig;
  hooks: BackupRunHooks;
  onItemSuccess: (item: PendingBackupItem, file: VaultFile) => Promise<void> | void;
  onItemFailure: (
    item: PendingBackupItem,
    err: unknown,
    readableError: string
  ) => Promise<void> | void;
}): Promise<UploadQueueResult> {
  const { channel, items, config, hooks, onItemSuccess, onItemFailure } = params;
  const live = useLiveBackupStore.getState();
  const pauseOnLowBattery = config.pauseOnLowBattery !== false;
  const folderIdCache = new Map<string, string>();
  const completedFolders = new Set<string>();
  let uploadedCount = 0;
  let updatedCount = 0;
  let failedCount = 0;
  let deferredReason: string | undefined;

  if (items.length === 0) {
    return { uploadedCount, updatedCount, failedCount, completedFolders };
  }

  // 1. Create all destination folders before any upload starts.
  const uniqueFolderNames = Array.from(new Set(items.map((i) => i.folderName)));
  for (const folderName of uniqueFolderNames) {
    const folderId = await ensureMirroredBackupFolder(channel, folderName);
    folderIdCache.set(folderName, folderId);
    hooks.onFolderReady?.(folderName, folderId);
  }

  const batchLabel =
    uniqueFolderNames.length === 1
      ? uniqueFolderNames[0] || 'Folder Backup'
      : `${uniqueFolderNames.length} Folders`;

  // 2. Register everything as queued in live store AND consolidated notification coordinator.
  live.begin(
    items.map((item) => ({
      key: item.dedupKey,
      fileName: item.fileName,
      folderId: folderIdCache.get(item.folderName) ?? item.folderId,
      folderName: item.folderName,
      size: item.fileSize,
      kind: item.mediaTypeHint,
      previewUri: item.mediaTypeHint === 'photo' ? item.sourceUri : null,
    })),
    { kind: 'folder', label: batchLabel }
  );

  uploadBatchCoordinator.startBatch({
    batchId: `bkp_${Date.now()}`,
    kind: 'folder',
    folderName: batchLabel,
    items: items.map((item) => ({
      key: item.dedupKey,
      fileName: item.fileName,
      folderName: item.folderName,
      size: item.fileSize,
    })),
  });

  // 3. Worker pool.
  let cursor = 0;
  let started = 0;
  let inFlight = 0;
  let stop = false;
  let guard: PowerGuardResult = await evaluatePowerGuard(pauseOnLowBattery);
  let guardCheckedAt = Date.now();

  const refreshGuard = async (): Promise<PowerGuardResult> => {
    if (Date.now() - guardCheckedAt < GUARD_REFRESH_MS) return guard;
    guardCheckedAt = Date.now();
    guard = await evaluatePowerGuard(pauseOnLowBattery);
    live.setPace(guard.paceLabel);
    uploadBatchCoordinator.setPace(guard.paceLabel);
    try {
      await assertNetworkAllowed(config.wifiOnly);
    } catch (netErr) {
      guard = {
        ...guard,
        pauseReason:
          netErr instanceof Error ? netErr.message : 'Network unavailable — paused backup.',
      };
    }
    return guard;
  };
  live.setPace(guard.paceLabel);
  uploadBatchCoordinator.setPace(guard.paceLabel);

  const worker = async (): Promise<void> => {
    while (!stop) {
      if (cursor >= items.length) return;
      const g = await refreshGuard();
      if (g.pauseReason) {
        deferredReason = deferredReason ?? g.pauseReason;
        stop = true;
        return;
      }
      if (inFlight >= Math.max(1, g.maxConcurrentUploads)) {
        await delayMs(200);
        continue;
      }
      if (cursor >= items.length) return;

      const item = items[cursor++];
      if (!item) return;
      inFlight += 1;
      started += 1;
      const position = started;

      live.markUploading(item.dedupKey);
      uploadBatchCoordinator.markUploading(item.dedupKey);
      hooks.onAssetProgress?.({
        fileName: item.fileName,
        folderName: item.folderName,
        index: position,
        total: items.length,
      });

      try {
        const file = await uploadSingleBackupItemWithRetry({
          channel,
          item,
          folderIdCache,
          partConcurrency: g.partConcurrency,
          onProgress: (pct) => {
            live.setProgress(item.dedupKey, pct);
            uploadBatchCoordinator.updateProgress(item.dedupKey, pct);
          },
        });
        uploadedCount += 1;
        if (item.isUpdate) updatedCount += 1;
        completedFolders.add(item.folderName);
        live.markDone(item.dedupKey, item.isUpdate);
        uploadBatchCoordinator.markCompleted(item.dedupKey, item.isUpdate);
        hooks.onFileUploaded?.(file);
        await onItemSuccess(item, file);
      } catch (err) {
        const readableErr = formatActionableBackupError(err);
        live.markFailed(item.dedupKey, readableErr);
        uploadBatchCoordinator.markFailed(item.dedupKey, readableErr);
        const chErr = classifyChannelError(err);
        if (isAuthInvalidTelegramError(err) || chErr.fatal) {
          deferredReason = deferredReason ?? readableErr;
          stop = true;
        } else {
          failedCount += 1;
        }
        await onItemFailure(item, err, readableErr);
      } finally {
        inFlight -= 1;
      }

      if (!stop && g.interFileDelayMs > 0 && cursor < items.length) {
        await delayMs(g.interFileDelayMs);
      }
    }
  };

  try {
    const poolSize = Math.max(1, Math.min(3, items.length));
    await Promise.all(Array.from({ length: poolSize }, () => worker()));
  } finally {
    live.end();
    if (deferredReason) {
      uploadBatchCoordinator.markPaused(deferredReason);
    } else {
      uploadBatchCoordinator.finishBatch();
    }
  }

  return { uploadedCount, updatedCount, failedCount, deferredReason, completedFolders };
}

export async function runAutoBackupBatch(params: {
  channel: StorageChannel;
  config: AutoBackupConfig;
  maxAssetsPerRun?: number;
} & BackupRunHooks): Promise<{
  uploadedCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  folderStats: FolderBackupStats[];
  failedItems: FailedBackupItem[];
  deferredReason?: string;
  fatalChannelVerification?: ChannelVerificationResult;
  updatedConfig: AutoBackupConfig;
}> {
  const {
    channel,
    config,
    maxAssetsPerRun = 50,
    onAssetProgress,
    onFolderReady,
    onFileUploaded,
  } = params;

  if (activeBackupLock) {
    const existingFailed = await listFailedBackupItems();
    return {
      uploadedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      failedCount: existingFailed.length,
      folderStats: config.lastFolderStats || [],
      failedItems: existingFailed,
      deferredReason: 'Backup batch already running.',
      updatedConfig: config,
    };
  }
  activeBackupLock = true;

  try {
    const channelCheck = await verifyChannelAccess(channel);
    if (!channelCheck.accessible || !channelCheck.canPost) {
      const existingFailed = await listFailedBackupItems();
      return {
        uploadedCount: 0,
        updatedCount: 0,
        skippedCount: 0,
        failedCount: existingFailed.length,
        folderStats: config.lastFolderStats || [],
        failedItems: existingFailed,
        deferredReason:
          channelCheck.message ||
          'Connected Telegram channel is deleted or lacks upload permissions.',
        fatalChannelVerification: channelCheck,
        updatedConfig: config,
      };
    }

    await assertNetworkAllowed(config.wifiOnly);

    const pauseOnLowBattery = config.pauseOnLowBattery !== false;
    const initialPowerGuard = await evaluatePowerGuard(pauseOnLowBattery);
    if (initialPowerGuard.pauseReason) {
      await showBackupPausedNotification(initialPowerGuard.pauseReason);
      const updated = { ...config, lastBackgroundOutcome: initialPowerGuard.pauseReason };
      await saveAutoBackupConfig(updated);
      const existingFailed = await listFailedBackupItems();
      return {
        uploadedCount: 0,
        updatedCount: 0,
        skippedCount: 0,
        failedCount: existingFailed.length,
        folderStats: config.lastFolderStats || [],
        failedItems: existingFailed,
        deferredReason: initialPowerGuard.pauseReason,
        updatedConfig: updated,
      };
    }

    const rawSources: BackupFolderSource[] =
      config.selectedFolders && config.selectedFolders.length > 0
        ? config.selectedFolders
        : (config.selectedAlbums || []).map((id) => ({
            id,
            name: CAMERA_BACKUP_FOLDER_NAME,
            kind: 'media_album' as const,
          }));

    if (rawSources.length === 0) {
      return {
        uploadedCount: 0,
        updatedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        folderStats: [],
        failedItems: [],
        updatedConfig: config,
      };
    }

    const sources: BackupFolderSource[] = rawSources.map((s) => ({ ...s }));
    const statsByFolderKey = new Map<string, FolderBackupStats>();
    for (const src of sources) {
      statsByFolderKey.set(`${src.kind}:${src.id}`, {
        folderId: src.id,
        folderName: src.name,
        kind: src.kind,
        scannedCount: 0,
        uploadedCount: 0,
        updatedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        permissionMissing: false,
        lastError: null,
      });
    }

    const backedUpMap = await getBackedUpAssetsMap();
    const enqueuedKeys = new Set<string>();
    const pendingItems: PendingBackupItem[] = [];
    let skippedCount = 0;

    // 1. Scan Media Albums with Full Cursor Pagination
    const albumSources = sources.filter((s) => s.kind === 'media_album');
    if (albumSources.length > 0) {
      const perm = await MediaLibrary.getPermissionsAsync(false);
      if (perm.status !== 'granted') {
        for (const albumSource of albumSources) {
          albumSource.permissionMissing = true;
          albumSource.lastError = 'Media Library permission is required to read this album.';
          const st = statsByFolderKey.get(`${albumSource.kind}:${albumSource.id}`);
          if (st) {
            st.permissionMissing = true;
            st.lastError = albumSource.lastError;
          }
        }
      } else {
        for (const albumSource of albumSources) {
          if (pendingItems.length >= maxAssetsPerRun) break;
          const albumFilters = resolveFolderFilters(albumSource, config);
          const mediaTypes: MediaLibrary.MediaTypeValue[] = [];
          if (albumFilters.photos) mediaTypes.push('photo');
          if (albumFilters.videos) mediaTypes.push('video');
          if (albumFilters.audio) mediaTypes.push('audio');
          if (mediaTypes.length === 0) continue;

          const st = statsByFolderKey.get(`${albumSource.kind}:${albumSource.id}`)!;

          let afterCursor: string | undefined = undefined;
          let hasNextPage = true;
          let albumError: string | null = null;

          while (hasNextPage && pendingItems.length < maxAssetsPerRun) {
            try {
              const page = await MediaLibrary.getAssetsAsync({
                first: MEDIA_PAGE_SIZE,
                after: afterCursor,
                album: albumSource.id,
                mediaType: mediaTypes,
                sortBy: [[MediaLibrary.SortBy.creationTime, false]],
              });

              for (const asset of page.assets) {
                st.scannedCount += 1;
                const dedupKey = `ml:${asset.id}`;
                if (enqueuedKeys.has(dedupKey)) {
                  st.skippedCount += 1;
                  skippedCount += 1;
                  continue;
                }

                const resolved = await resolveSafeMediaAssetUri(asset);
                if (!resolved) {
                  st.skippedCount += 1;
                  skippedCount += 1;
                  continue;
                }

                const fileName =
                  asset.filename ||
                  `media_${asset.id}.${
                    asset.mediaType === 'video'
                      ? 'mp4'
                      : asset.mediaType === 'audio'
                      ? 'mp3'
                      : 'jpg'
                  }`;
                const mimeType = inferMimeFromFileName(fileName, asset.mediaType);
                if (!isCategoryAllowed(mimeType, fileName, albumFilters)) {
                  st.skippedCount += 1;
                  skippedCount += 1;
                  continue;
                }

                  const fileInfo = await resolveLocalFileSize(resolved.uri, resolved.reportedSize);
                  if (!resolved.needsTempCopy && (!fileInfo.exists || fileInfo.size <= 0)) {
                    st.skippedCount += 1;
                    skippedCount += 1;
                    continue;
                  }

                  const fingerprint = buildLocalAssetFingerprint({
                    modificationTime: asset.modificationTime,
                    fileSize: fileInfo.size,
                  });
                  const existingRecord = backedUpMap.get(dedupKey);
                  const disposition = detectBackupAssetDisposition(existingRecord, fingerprint);
                  if (disposition === 'skip') {
                    st.skippedCount += 1;
                    skippedCount += 1;
                    continue;
                  }

                  if (pendingItems.length >= maxAssetsPerRun) {
                    break;
                  }

                  const category = classifyMimeType(mimeType, fileName);
                  enqueuedKeys.add(dedupKey);
                  pendingItems.push({
                    dedupKey,
                    folderId: albumSource.id,
                    folderName: albumSource.name,
                    folderKind: 'media_album',
                    sourceUri: resolved.uri,
                    fileName,
                    mimeType,
                    fileSize: fileInfo.size,
                    needsTempCopy: resolved.needsTempCopy,
                    mediaTypeHint: category === 'image' ? 'photo' : category,
                    fingerprint,
                    isUpdate: disposition === 'update',
                    existingFileId: existingRecord?.fileId,
                    creationTimeMs: asset.creationTime,
                    modificationTimeMs: asset.modificationTime,
                  });
                }

                if (
                  !page.hasNextPage ||
                  !page.endCursor ||
                  page.endCursor === afterCursor ||
                  page.assets.length === 0
                ) {
                  hasNextPage = false;
                } else {
                  afterCursor = page.endCursor;
                }
              } catch (err) {
                albumError = formatActionableBackupError(err);
                hasNextPage = false;
              }
            }

            if (albumError) {
              albumSource.lastError = albumError;
              st.lastError = albumError;
            } else {
              albumSource.permissionMissing = false;
              albumSource.lastError = null;
            }
          }
        }
      }

    // 2. Scan Android SAF Directories Recursively
    const safSources = sources.filter((s) => s.kind === 'saf_directory');
    if (Platform.OS === 'android' && FileSystem.StorageAccessFramework && safSources.length > 0) {
      for (const safSource of safSources) {
        if (pendingItems.length >= maxAssetsPerRun) break;
        const st = statsByFolderKey.get(`${safSource.kind}:${safSource.id}`)!;

        try {
          const safEntries: Array<{ uri: string; fileName: string; size: number; mtimeMs?: number }> = [];
          await collectSafFilesRecursive(safSource.id, 0, new Set(), safEntries);
          safSource.permissionMissing = false;
          safSource.lastError = null;
          safSource.assetCount = safEntries.length;

          const safFilters = resolveFolderFilters(safSource, config);
          for (const entry of safEntries) {
            st.scannedCount += 1;
            const mimeType = inferMimeFromFileName(entry.fileName);
            if (!isCategoryAllowed(mimeType, entry.fileName, safFilters)) {
              st.skippedCount += 1;
              skippedCount += 1;
              continue;
            }

            const dedupKey = `saf:${safSource.id}:${entry.fileName}`;
            const sizeLegacyKey = `saf:${safSource.id}:${entry.fileName}:${entry.size}`;
            const nameLegacyKey = `saf:${safSource.name}:${entry.fileName}:${entry.size}`;
            const fingerprint = buildLocalAssetFingerprint({
              modificationTime: entry.mtimeMs,
              fileSize: entry.size,
            });
            const existingRecord = backedUpMap.get(dedupKey);
            const disposition = detectBackupAssetDisposition(
              existingRecord,
              fingerprint,
              backedUpMap.has(sizeLegacyKey) || backedUpMap.has(nameLegacyKey)
            );
            if (disposition === 'skip' || enqueuedKeys.has(dedupKey)) {
              st.skippedCount += 1;
              skippedCount += 1;
              continue;
            }

            if (pendingItems.length >= maxAssetsPerRun) break;

            const category = classifyMimeType(mimeType, entry.fileName);
            enqueuedKeys.add(dedupKey);
            pendingItems.push({
              dedupKey,
              folderId: safSource.id,
              folderName: safSource.name,
              folderKind: 'saf_directory',
              sourceUri: entry.uri,
              fileName: entry.fileName,
              mimeType,
              fileSize: entry.size,
              needsTempCopy: true,
              mediaTypeHint: category === 'image' ? 'photo' : category,
              fingerprint,
              isUpdate: disposition === 'update',
              existingFileId: existingRecord?.fileId,
              modificationTimeMs: entry.mtimeMs,
            });
          }
        } catch {
          const msg =
            'Folder access permission was revoked. Open Folder Scanner and tap Re-grant.';
          safSource.permissionMissing = true;
          safSource.lastError = msg;
          st.permissionMissing = true;
          st.lastError = msg;
        }
      }
    }

    // 3. Scan App Backup Folder & iOS Local Files Backup Directories Recursively
    const iosSources = sources.filter(
      (s) => s.kind === 'ios_files_dir' || s.kind === 'app_backup_dir'
    );
    if (iosSources.length > 0) {
      await ensureIosFilesBaseDir();
      for (const iosSource of iosSources) {
        if (pendingItems.length >= maxAssetsPerRun) break;
        const st = statsByFolderKey.get(`${iosSource.kind}:${iosSource.id}`)!;
        const subDirName = iosSource.id.replace(/^(ios_dir:|app_dir:)/, '');
        const dirUri =
          subDirName === '__root__'
            ? APP_FILES_BACKUP_DIR
            : `${APP_FILES_BACKUP_DIR}${subDirName}/`;

        try {
          const iosEntries: Array<{
            uri: string;
            fileName: string;
            relKey: string;
            size: number;
            mtimeMs?: number;
          }> = [];
          await collectIosFilesRecursive(dirUri, '', 0, iosEntries);
          iosSource.assetCount = iosEntries.length;
          iosSource.permissionMissing = false;
          iosSource.lastError = null;

          const iosFilters = resolveFolderFilters(iosSource, config);
          for (const entry of iosEntries) {
            st.scannedCount += 1;
            const mimeType = inferMimeFromFileName(entry.fileName);
            if (!isCategoryAllowed(mimeType, entry.fileName, iosFilters)) {
              st.skippedCount += 1;
              skippedCount += 1;
              continue;
            }

            const keyPrefix = iosSource.kind === 'app_backup_dir' ? 'app' : 'ios';
            const dedupKey = `${keyPrefix}:${subDirName}:${entry.relKey}`;
            const sizeLegacyKey = `${keyPrefix}:${subDirName}:${entry.relKey}:${entry.size}`;
            const flatLegacyKey = `${keyPrefix}:${subDirName}:${entry.fileName}:${entry.size}`;
            const fingerprint = buildLocalAssetFingerprint({
              modificationTime: entry.mtimeMs,
              fileSize: entry.size,
            });
            const existingRecord = backedUpMap.get(dedupKey);
            const disposition = detectBackupAssetDisposition(
              existingRecord,
              fingerprint,
              backedUpMap.has(sizeLegacyKey) || backedUpMap.has(flatLegacyKey)
            );
            if (disposition === 'skip' || enqueuedKeys.has(dedupKey)) {
              st.skippedCount += 1;
              skippedCount += 1;
              continue;
            }

            if (pendingItems.length >= maxAssetsPerRun) break;

            const category = classifyMimeType(mimeType, entry.fileName);
            enqueuedKeys.add(dedupKey);
            pendingItems.push({
              dedupKey,
              folderId: iosSource.id,
              folderName: iosSource.name,
              folderKind: iosSource.kind,
              sourceUri: entry.uri,
              fileName: entry.fileName,
              mimeType,
              fileSize: entry.size,
              needsTempCopy: false,
              mediaTypeHint: category === 'image' ? 'photo' : category,
              fingerprint,
              isUpdate: disposition === 'update',
              existingFileId: existingRecord?.fileId,
              modificationTimeMs: entry.mtimeMs,
            });
          }
        } catch (err) {
          const msg = formatActionableBackupError(err);
          iosSource.lastError = msg;
          st.lastError = msg;
        }
      }
    }

    // 4. Scan Native iOS Picked External Directories (Files App / iCloud Drive / Downloads)
    const iosPickedSources = sources.filter((s) => s.kind === 'ios_picked_dir');
    if (Platform.OS === 'ios' && iosPickedSources.length > 0) {
      for (const iosPickedSource of iosPickedSources) {
        if (pendingItems.length >= maxAssetsPerRun) break;
        const st = statsByFolderKey.get(`${iosPickedSource.kind}:${iosPickedSource.id}`)!;
        try {
          const entries: Array<{ uri: string; fileName: string; relKey: string; size: number }> = [];
          await collectModernDirectoryRecursive(
            new ModernDirectory(iosPickedSource.id),
            '',
            0,
            entries
          );
          iosPickedSource.assetCount = entries.length;
          iosPickedSource.permissionMissing = false;
          iosPickedSource.lastError = null;

          const filters = resolveFolderFilters(iosPickedSource, config);
          for (const entry of entries) {
            st.scannedCount += 1;
            const mimeType = inferMimeFromFileName(entry.fileName);
            if (!isCategoryAllowed(mimeType, entry.fileName, filters)) {
              st.skippedCount += 1;
              skippedCount += 1;
              continue;
            }

            const dedupKey = `ios_ext:${iosPickedSource.id}:${entry.relKey}`;
            const fingerprint = buildLocalAssetFingerprint({ fileSize: entry.size });
            const existingRecord = backedUpMap.get(dedupKey);
            const disposition = detectBackupAssetDisposition(existingRecord, fingerprint);
            if (disposition === 'skip' || enqueuedKeys.has(dedupKey)) {
              st.skippedCount += 1;
              skippedCount += 1;
              continue;
            }
            if (pendingItems.length >= maxAssetsPerRun) break;
            const category = classifyMimeType(mimeType, entry.fileName);
            enqueuedKeys.add(dedupKey);
            pendingItems.push({
              dedupKey,
              folderId: iosPickedSource.id,
              folderName: iosPickedSource.name,
              folderKind: 'ios_picked_dir',
              sourceUri: entry.uri,
              fileName: entry.fileName,
              mimeType,
              fileSize: entry.size,
              needsTempCopy: true,
              mediaTypeHint: category === 'image' ? 'photo' : category,
              fingerprint,
              isUpdate: disposition === 'update',
              existingFileId: existingRecord?.fileId,
            });
          }
        } catch {
          const msg =
            'iOS folder access expired after app restart. Open Folder Scanner and tap Re-grant.';
          iosPickedSource.permissionMissing = true;
          iosPickedSource.lastError = msg;
          st.permissionMissing = true;
          st.lastError = msg;
        }
      }
    }

    // 5. Scan Direct Picked File & Photo Collections (Android & iOS)
    const pickedSources = sources.filter((s) => s.kind === 'picked_collection');
    for (const pickedSource of pickedSources) {
      if (pendingItems.length >= maxAssetsPerRun) break;
      const st = statsByFolderKey.get(`${pickedSource.kind}:${pickedSource.id}`)!;
      const assets = pickedSource.pickedAssets ?? [];
      pickedSource.assetCount = assets.length;
      const filters = resolveFolderFilters(pickedSource, config);
      let unbackedReadable = 0;
      let unbackedMissing = 0;

      for (const asset of assets) {
        st.scannedCount += 1;
        const mimeType = asset.mimeType || inferMimeFromFileName(asset.fileName);
        if (!isCategoryAllowed(mimeType, asset.fileName, filters)) {
          st.skippedCount += 1;
          skippedCount += 1;
          continue;
        }
        const dedupKey = `picked:${pickedSource.id}:${asset.fileName}:${asset.size}`;
        const fingerprint = buildLocalAssetFingerprint({ fileSize: asset.size });
        const existingRecord = backedUpMap.get(dedupKey);
        const disposition = detectBackupAssetDisposition(existingRecord, fingerprint);
        if (disposition === 'skip' || enqueuedKeys.has(dedupKey)) {
          st.skippedCount += 1;
          skippedCount += 1;
          continue;
        }

        const effectiveUri = asset.stagedUri || asset.uri;
        const sizeInfo = await resolveLocalFileSize(effectiveUri, asset.size);
        if (!sizeInfo.exists) {
          unbackedMissing += 1;
          continue;
        }
        unbackedReadable += 1;
        if (pendingItems.length >= maxAssetsPerRun) break;

        const category = classifyMimeType(mimeType, asset.fileName);
        enqueuedKeys.add(dedupKey);
        pendingItems.push({
          dedupKey,
          folderId: pickedSource.id,
          folderName: pickedSource.name,
          folderKind: 'picked_collection',
          sourceUri: effectiveUri,
          fileName: asset.fileName,
          mimeType,
          fileSize: sizeInfo.size > 0 ? sizeInfo.size : asset.size,
          needsTempCopy: !effectiveUri.startsWith('file://'),
          mediaTypeHint: category === 'image' ? 'photo' : category,
          fingerprint,
          isUpdate: disposition === 'update',
          existingFileId: existingRecord?.fileId,
        });
      }

      if (unbackedReadable === 0 && unbackedMissing > 0) {
        const msg = 'Picked file access expired. Open Folder Scanner and tap Re-grant.';
        pickedSource.permissionMissing = true;
        pickedSource.lastError = msg;
        st.permissionMissing = true;
        st.lastError = msg;
      } else {
        pickedSource.permissionMissing = false;
        pickedSource.lastError = null;
      }
    }

    const stagedCleanupMap = new Map<string, string>();
    for (const ps of pickedSources) {
      for (const a of ps.pickedAssets ?? []) {
        if (a.stagedUri) {
          stagedCleanupMap.set(`picked:${ps.id}:${a.fileName}:${a.size}`, a.stagedUri);
        }
      }
    }

    const queueResult = await runUploadQueue({
      channel,
      items: pendingItems,
      config,
      hooks: { onAssetProgress, onFolderReady, onFileUploaded },
      onItemSuccess: async (item) => {
        const st = statsByFolderKey.get(`${item.folderKind}:${item.folderId}`);
        if (st) {
          st.uploadedCount += 1;
          if (item.isUpdate) st.updatedCount = (st.updatedCount || 0) + 1;
        }
        const stagedToDelete = stagedCleanupMap.get(item.dedupKey);
        if (stagedToDelete) {
          await FileSystem.deleteAsync(stagedToDelete, { idempotent: true }).catch(() => undefined);
        }
      },
      onItemFailure: async (item, err, readableErr) => {
        const st = statsByFolderKey.get(`${item.folderKind}:${item.folderId}`);
        if (st) {
          st.failedCount += 1;
          st.lastError = readableErr;
        }
        if (isAuthInvalidTelegramError(err)) return;
        await recordFailedBackupItem({
          dedupKey: item.dedupKey,
          folderId: item.folderId,
          folderName: item.folderName,
          folderKind: item.folderKind,
          sourceUri: item.sourceUri,
          fileName: item.fileName,
          mimeType: item.mimeType,
          fileSize: item.fileSize,
          mediaTypeHint: item.mediaTypeHint,
          errorReason: readableErr,
          errorCode: classifyBackupErrorCode(err),
          retryable: isRetryableBackupError(err),
          failedAt: new Date().toISOString(),
        });
      },
    });
    const { uploadedCount, updatedCount, failedCount, deferredReason } = queueResult;

    const folderStats = Array.from(statsByFolderKey.values());
    const remainingFailed = await listFailedBackupItems();

    const nowIso = new Date().toISOString();
    const outcomeSummary = deferredReason
      ? deferredReason
      : uploadedCount > 0 && failedCount > 0
      ? `Backed up ${uploadedCount} (${updatedCount} updated) · ${failedCount} failed`
      : uploadedCount > 0
      ? `Done · Backed up ${uploadedCount} file(s)${updatedCount > 0 ? ` (${updatedCount} updated)` : ''}`
      : failedCount > 0
      ? `${failedCount} file(s) failed — tap Retry Failed`
      : folderStats.some((s) => s.permissionMissing)
      ? 'Folder permission needed for some folders'
      : 'Up to date · No new files';

    const updatedConfig: AutoBackupConfig = {
      ...config,
      selectedFolders:
        config.selectedFolders && config.selectedFolders.length > 0 ? sources : config.selectedFolders,
      lastBackedUpAt: uploadedCount > 0 ? nowIso : config.lastBackedUpAt,
      totalBackedUpCount: config.totalBackedUpCount + uploadedCount,
      lastBackgroundOutcome: outcomeSummary,
      lastFolderStats: folderStats,
    };
    await saveAutoBackupConfig(updatedConfig);

    return {
      uploadedCount,
      updatedCount,
      skippedCount,
      failedCount,
      folderStats,
      failedItems: remainingFailed,
      deferredReason,
      updatedConfig,
    };
  } finally {
    activeBackupLock = false;
  }
}

export async function retryFailedBackupItems(params: {
  channel: StorageChannel;
  config: AutoBackupConfig;
} & BackupRunHooks): Promise<{
  uploadedCount: number;
  failedCount: number;
  remainingFailedItems: FailedBackupItem[];
  folderStats: FolderBackupStats[];
  deferredReason?: string;
  fatalChannelVerification?: ChannelVerificationResult;
  updatedConfig: AutoBackupConfig;
}> {
  const { channel, config, onAssetProgress, onFolderReady, onFileUploaded } = params;
  const failedItems = await listFailedBackupItems();
  if (failedItems.length === 0) {
    return {
      uploadedCount: 0,
      failedCount: 0,
      remainingFailedItems: [],
      folderStats: config.lastFolderStats || [],
      updatedConfig: config,
    };
  }

  if (activeBackupLock) {
    return {
      uploadedCount: 0,
      failedCount: failedItems.length,
      remainingFailedItems: failedItems,
      folderStats: config.lastFolderStats || [],
      deferredReason: 'Another backup upload is finishing — please try again in a moment.',
      updatedConfig: config,
    };
  }
  activeBackupLock = true;

  try {
    const channelCheck = await verifyChannelAccess(channel);
    if (!channelCheck.accessible || !channelCheck.canPost) {
      return {
        uploadedCount: 0,
        failedCount: failedItems.length,
        remainingFailedItems: failedItems,
        folderStats: config.lastFolderStats || [],
        deferredReason:
          channelCheck.message ||
          'Connected Telegram channel is deleted or lacks upload permissions.',
        fatalChannelVerification: channelCheck,
        updatedConfig: config,
      };
    }

    await assertNetworkAllowed(config.wifiOnly);

    const pauseOnLowBattery = config.pauseOnLowBattery !== false;
    const initialPowerGuard = await evaluatePowerGuard(pauseOnLowBattery);
    if (initialPowerGuard.pauseReason) {
      await showBackupPausedNotification(initialPowerGuard.pauseReason);
      return {
        uploadedCount: 0,
        failedCount: failedItems.length,
        remainingFailedItems: failedItems,
        folderStats: config.lastFolderStats || [],
        deferredReason: initialPowerGuard.pauseReason,
        updatedConfig: config,
      };
    }

    // Re-check folder permissions and source readability before queueing retries
    const backedUpMap = await getBackedUpAssetsMap();
    const failedByKey = new Map(failedItems.map((f) => [f.dedupKey, f]));
    const pendingRetry: PendingBackupItem[] = [];
    const mediaPerm = failedItems.some((i) => i.folderKind === 'media_album')
      ? await MediaLibrary.getPermissionsAsync(false).catch(() => ({ status: 'denied' }))
      : null;

    // Cache SAF folder readability per folderId
    const safReadableMap = new Map<string, boolean>();

    for (const failed of failedItems) {
      let readable = true;
      let preCheckCode: BackupErrorCode | null = null;
      let preCheckReason = failed.errorReason;

      if (failed.folderKind === 'media_album' && mediaPerm && mediaPerm.status !== 'granted') {
        readable = false;
        preCheckCode = 'PERMISSION_REVOKED';
        preCheckReason = 'Media Library permission revoked — grant permission in Settings or Scanner.';
      } else if (failed.folderKind === 'saf_directory' && Platform.OS === 'android') {
        let folderOk = safReadableMap.get(failed.folderId);
        if (folderOk === undefined) {
          try {
            await FileSystem.StorageAccessFramework?.readDirectoryAsync(failed.folderId);
            folderOk = true;
          } catch {
            folderOk = false;
          }
          safReadableMap.set(failed.folderId, folderOk);
        }
        if (!folderOk) {
          readable = false;
          preCheckCode = 'PERMISSION_REVOKED';
          preCheckReason = 'Folder permission revoked — tap Re-grant in Folder Scanner.';
        }
      }

      if (readable && failed.sourceUri.startsWith('file://')) {
        const info = await resolveLocalFileSize(failed.sourceUri);
        if (!info.exists) {
          readable = false;
          preCheckCode = 'FILE_MISSING';
          preCheckReason = 'Source file was moved or deleted from this device.';
        }
      }

      if (!readable) {
        await recordFailedBackupItem({
          ...failed,
          errorCode: preCheckCode ?? 'PERMISSION_REVOKED',
          errorReason: preCheckReason,
          retryable: preCheckCode === 'PERMISSION_REVOKED',
          failedAt: new Date().toISOString(),
        });
        continue;
      }

      const existing = backedUpMap.get(failed.dedupKey);
      pendingRetry.push({
        dedupKey: failed.dedupKey,
        folderId: failed.folderId,
        folderName: failed.folderName,
        folderKind: failed.folderKind,
        sourceUri: failed.sourceUri,
        fileName: failed.fileName,
        mimeType: failed.mimeType,
        fileSize: failed.fileSize,
        needsTempCopy: !failed.sourceUri.startsWith('file://'),
        mediaTypeHint: failed.mediaTypeHint,
        fingerprint: buildLocalAssetFingerprint({ fileSize: failed.fileSize }),
        isUpdate: Boolean(existing),
        existingFileId: existing?.fileId,
      });
    }

    const queueResult = await runUploadQueue({
      channel,
      items: pendingRetry,
      config,
      hooks: { onAssetProgress, onFolderReady, onFileUploaded },
      onItemSuccess: async (item) => {
        await removeFailedBackupItem(item.dedupKey);
      },
      onItemFailure: async (item, err, readableErr) => {
        if (isAuthInvalidTelegramError(err)) return;
        const original = failedByKey.get(item.dedupKey);
        if (!original) return;
        await recordFailedBackupItem({
          ...original,
          errorReason: readableErr,
          errorCode: classifyBackupErrorCode(err),
          retryable: isRetryableBackupError(err),
          failedAt: new Date().toISOString(),
        });
      },
    });
    const { uploadedCount, failedCount, deferredReason } = queueResult;

    const remainingFailedItems = await listFailedBackupItems();
    const updatedStats: FolderBackupStats[] = (config.lastFolderStats || []).map((st) => {
      const remainingForFolder = remainingFailedItems.filter((item) => item.folderId === st.folderId);
      const recoveredForFolder = failedItems.filter(
        (orig) =>
          orig.folderId === st.folderId &&
          !remainingForFolder.some((rem) => rem.dedupKey === orig.dedupKey)
      ).length;
      return {
        ...st,
        uploadedCount: st.uploadedCount + recoveredForFolder,
        failedCount: remainingForFolder.length,
        lastError: remainingForFolder[0]?.errorReason ?? null,
      };
    });

    const nowIso = new Date().toISOString();
    const outcomeSummary = deferredReason
      ? deferredReason
      : remainingFailedItems.length === 0
      ? `Retry complete · Backed up ${uploadedCount} file(s)`
      : `Retried: ${uploadedCount} uploaded · ${remainingFailedItems.length} still failed`;

    const updatedConfig: AutoBackupConfig = {
      ...config,
      lastBackedUpAt: uploadedCount > 0 ? nowIso : config.lastBackedUpAt,
      totalBackedUpCount: config.totalBackedUpCount + uploadedCount,
      lastBackgroundOutcome: outcomeSummary,
      lastFolderStats: updatedStats,
    };
    await saveAutoBackupConfig(updatedConfig);

    return {
      uploadedCount,
      failedCount,
      remainingFailedItems,
      folderStats: updatedStats,
      deferredReason,
      updatedConfig,
    };
  } finally {
    activeBackupLock = false;
  }
}

export function defineAutoBackupBackgroundTask(): void {
  if (TaskManager.isTaskDefined(AUTO_BACKUP_TASK_NAME)) return;

  TaskManager.defineTask(AUTO_BACKUP_TASK_NAME, async () => {
    const bgTask = requireOptionalNativeModule<OptionalExpoBackgroundTaskModule>('ExpoBackgroundTask');
    const successResult = bgTask?.BackgroundTaskResult?.Success ?? BACKGROUND_TASK_SUCCESS;
    const failedResult = bgTask?.BackgroundTaskResult?.Failed ?? BACKGROUND_TASK_FAILED;

    try {
      const config = await getAutoBackupConfig();
      if (!config.enabled) {
        return successResult;
      }
      const channel = await getSavedChannelConfig();
      if (!channel) {
        return successResult;
      }
      await runAutoBackupBatch({ channel, config, maxAssetsPerRun: 35 });
      return successResult;
    } catch (err) {
      console.warn('[TeleVault] background backup failed:', (err as { message?: string })?.message ?? err);
      return failedResult;
    }
  });
}

export async function syncAutoBackupBackgroundSchedule(
  enabled: boolean,
  syncIntervalHours = 6
): Promise<void> {
  try {
    const bgTask = requireOptionalNativeModule<OptionalExpoBackgroundTaskModule>('ExpoBackgroundTask');
    if (!bgTask?.registerTaskAsync || !bgTask?.unregisterTaskAsync) {
      return;
    }

    defineAutoBackupBackgroundTask();
    const isRegistered = await TaskManager.isTaskRegisteredAsync(AUTO_BACKUP_TASK_NAME);
    const intervalMinutes = Math.max(15, Math.min(24 * 60, Math.round(syncIntervalHours * 60)));

    if (enabled) {
      if (isRegistered) {
        await bgTask.unregisterTaskAsync(AUTO_BACKUP_TASK_NAME);
      }
      await bgTask.registerTaskAsync(AUTO_BACKUP_TASK_NAME, {
        minimumInterval: intervalMinutes,
      });
    } else if (isRegistered) {
      await bgTask.unregisterTaskAsync(AUTO_BACKUP_TASK_NAME);
    }
  } catch {
    // Simulator / pre-built dev client without ExpoBackgroundTask native module
  }
}
