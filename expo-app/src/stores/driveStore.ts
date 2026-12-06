import { AppState, type NativeEventSubscription } from 'react-native';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';
import { ensureRootFolder, getDatabase } from '../services/database/database';
import { encryptLocalPayload } from '../services/crypto/localVaultCrypto';
import {
  listActiveFolders,
  markFolderDeleted,
  purgeNonRootFolders,
  upsertFolder,
} from '../services/database/repositories/folderRepo';
import {
  getFileById,
  listActiveFiles,
  listDeletedFiles,
  listTombstonedIds,
  markFileDeleted,
  pruneFilesToLimit,
  purgeFileRecord,
  recordTombstone,
  removeFilesByTelegramMessageIds,
  removeTombstone,
  restoreFileRecord,
  updateFileGcsMeta,
  updateFileThumbnailPath,
  upsertFile,
} from '../services/database/repositories/fileRepo';
import {
  DEFAULT_LOCAL_METADATA_LIMIT,
  deleteLifecycleRuleRecord,
  getAutoBackupConfig,
  getLocalMetadataLimit,
  getSetting,
  listLifecycleRules,
  saveAutoBackupConfig,
  setLocalMetadataLimit as persistLocalMetadataLimit,
  setSetting,
  toggleLifecycleRuleEnabled,
} from '../services/database/repositories/settingsRepo';
import {
  clearFailedBackupItems,
  listFailedBackupItems,
  promoteWaitingChannelItems,
} from '../services/database/repositories/backupRepo';
import {
  clearFinishedTransfers,
  deleteTransferRecord,
  listPersistedTransfers,
  upsertTransfer,
} from '../services/database/repositories/transferRepo';
import {
  deleteChannelMessagesRemote,
  fetchChannelMessagesPage,
  fetchChannelRecoveryMetadata,
  fetchChannelStateAndDiff,
  publishFileMoveMetadata,
  publishFolderMetadata,
  publishObjectMetadataUpdate,
  publishRestoreMetadata,
  publishTombstone,
  searchChannelMessagesRemote,
  type ExtractedRemoteMessage,
} from '../services/telegram/telegramMessages';
import { verifyChannelAccess } from '../services/telegram/telegramChannel';
import {
  fetchAccountUploadLimits,
  uploadFileToChannel,
} from '../services/telegram/telegramUpload';
import {
  clearLocalCacheOnly,
  getCacheStats,
  getCachedFilePath,
  removeCachedFilesByFileIds,
} from '../services/cache/lruCache';
import {
  clearAllLocalThumbnails,
  deleteLocalThumbnails,
  generateUploadThumbnail,
  getExistingThumbnailUri,
  preloadThumbnailsBatch,
  queueThumbnailFetch,
} from '../services/thumbnails/thumbnailService';
import {
  requestTransferNotificationPermission,
  uploadBatchCoordinator,
} from '../services/fileSystem/backgroundTransfers';
import {
  requestAutoBackupPermission,
  retryFailedBackupItems,
  runAutoBackupBatch,
  syncAutoBackupBackgroundSchedule,
} from '../services/fileSystem/autoBackupService';
import { evaluatePowerGuard } from '../services/fileSystem/powerThermalService';
import {
  classifyChannelError,
  isDeletePermissionError,
  isTransientTelegramError,
} from '../services/telegram/telegramClient';
import { DEFAULT_LRU_CACHE_LIMIT_BYTES } from '../constants/telegram';
import { classifyMimeType, inferExtensionFromMime } from '../utils/formatters';
import { extractPhotoCapturedAtIso } from '../utils/exifDate';
import { useAuthStore } from './authStore';
import type {
  AccountUploadLimits,
  AutoBackupConfig,
  BackupFolderSource,
  CacheStats,
  ChannelConnectionStatus,
  CustomMetadataMap,
  FailedBackupItem,
  FileCategoryFilter,
  FolderBackupStats,
  LifecycleRule,
  StorageChannel,
  TransferCheckpoint,
  TransferJob,
  VaultFile,
  VaultFolder,
} from '../types/domain';

const activeAbortControllers = new Map<string, AbortController>();
const attemptedThumbFileIds = new Set<string>();
const IDLE_PRUNE_MS = 2 * 60 * 1000;
let idlePruneTimer: ReturnType<typeof setTimeout> | null = null;
let appStateSubscription: NativeEventSubscription | null = null;

/** Uploaded files are shown instantly: they are buffered and merged into `files` in small batches. */
let pendingInserts: VaultFile[] = [];
let insertFlushTimer: ReturnType<typeof setTimeout> | null = null;
const INSERT_FLUSH_MS = 350;

function mergeFilesIntoList(current: VaultFile[], incoming: VaultFile[]): VaultFile[] {
  if (incoming.length === 0) return current;
  const incomingIds = new Set(incoming.map((f) => f.id));
  const rest = current.filter((f) => !incomingIds.has(f.id));
  // Newest first, same order as listActiveFiles().
  return [...incoming.slice().reverse(), ...rest];
}

function flushPendingInserts(
  set: (fn: (state: DriveState) => Partial<DriveState>) => void
): void {
  if (insertFlushTimer) {
    clearTimeout(insertFlushTimer);
    insertFlushTimer = null;
  }
  if (pendingInserts.length === 0) return;
  const batch = pendingInserts;
  pendingInserts = [];
  set((state) => ({ files: mergeFilesIntoList(state.files, batch) }));
}

function queueFileInsert(
  file: VaultFile,
  set: (fn: (state: DriveState) => Partial<DriveState>) => void
): void {
  pendingInserts.push(file);
  if (!insertFlushTimer) {
    insertFlushTimer = setTimeout(() => flushPendingInserts(set), INSERT_FLUSH_MS);
  }
}

function scheduleIdlePrune(get: () => DriveState): void {
  if (idlePruneTimer) {
    clearTimeout(idlePruneTimer);
    idlePruneTimer = null;
  }
  const st = get();
  if (st.files.length <= st.localMetadataLimit) return;

  idlePruneTimer = setTimeout(() => {
    const current = get();
    const hasActiveUploads = current.transfers.some((t) => t.status === 'active');
    if (hasActiveUploads) {
      scheduleIdlePrune(get);
      return;
    }
    void current.pruneMetadataToLimit();
  }, IDLE_PRUNE_MS);
}

function registerAppStatePruneListener(get: () => DriveState): void {
  if (appStateSubscription) return;
  appStateSubscription = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'background' || nextState === 'inactive') {
      void get().pruneMetadataToLimit();
    }
  });
}

function deriveDirectFileRecord(channel: StorageChannel, msg: ExtractedRemoteMessage) {
  const mediaKind = msg.mediaKind || (msg.hasPhoto ? 'photo' : 'document');
  const mimeType =
    mediaKind === 'photo' ? 'image/jpeg' : msg.documentMimeType || 'application/octet-stream';
  const cleanDocName = (msg.documentFileName || '').trim();
  const rawCaption = (msg.caption || '').trim();
  const captionTitle =
    rawCaption && !rawCaption.startsWith('{') && rawCaption.length <= 120 && !rawCaption.includes('\n')
      ? rawCaption
      : undefined;
  const prefix =
    mediaKind === 'photo'
      ? 'photo'
      : mimeType.startsWith('video/')
        ? 'video'
        : mimeType.startsWith('audio/')
          ? 'audio'
          : 'file';
  const ext = inferExtensionFromMime(mimeType);
  const fileName = cleanDocName || captionTitle || `${prefix}_${msg.messageId}.${ext}`;
  const fileSize = Math.max(0, Number(msg.documentSize ?? msg.photoSizeBytes ?? 0));

  return {
    id: `tg_${channel.channelId}_${msg.messageId}`,
    folderId: 'root',
    fileName,
    mimeType,
    fileSize,
    telegramMessageId: msg.messageId,
    telegramChannelId: channel.channelId,
    checksum: `tg-msg-${msg.messageId}`,
    uploadedAt: msg.date,
    updatedAt: msg.date,
    customMetadata: rawCaption ? { telegramCaption: rawCaption.slice(0, 120) } : undefined,
    temporaryHold: false,
    sourceType: 'telegram_direct' as const,
    mediaKind: mediaKind as 'photo' | 'document',
    syncStatus: 'synced',
  };
}

async function applyIncomingMessagesToDb(
  channel: StorageChannel,
  incoming: ExtractedRemoteMessage[]
): Promise<number> {
  const sorted = [...incoming].sort((a, b) => a.messageId - b.messageId);
  const [tombstonedFiles, tombstonedFolders] = await Promise.all([
    listTombstonedIds('file'),
    listTombstonedIds('folder'),
  ]);
  let maxId = 0;

  for (const msg of sorted) {
    if (msg.messageId > maxId) maxId = msg.messageId;
    const p = msg.payload;
    if (!p) {
      if (msg.hasDocument || msg.hasPhoto) {
        const directFile = deriveDirectFileRecord(channel, msg);
        if (tombstonedFiles.has(directFile.id)) continue;
        await upsertFile(directFile);
      }
      continue;
    }

    if (p.type === 'folder') {
      if (tombstonedFolders.has(p.folderId)) continue;
      await upsertFolder({
        id: p.folderId,
        name: p.name,
        parentId: p.parentId,
        telegramMessageId: msg.messageId,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        syncStatus: 'synced',
      });
    } else if (p.type === 'file') {
      if (tombstonedFiles.has(p.fileId)) continue;
      // Move / rename publish a metadata-only message (no media). Keep pointing at the ORIGINAL media
      // message, otherwise downloads break after the next resync.
      const carriesMedia = msg.hasDocument || msg.hasPhoto;
      const existing = carriesMedia ? null : await getFileById(p.fileId);
      await upsertFile({
        id: p.fileId,
        folderId: p.folderId,
        fileName: p.fileName,
        mimeType: p.mimeType,
        fileSize: p.fileSize,
        telegramMessageId: existing?.telegram_message_id ?? msg.messageId,
        telegramChannelId: channel.channelId,
        checksum: p.checksum,
        thumbnailPath: existing?.thumbnail_path ?? null,
        uploadedAt: p.uploadedAt,
        updatedAt: p.updatedAt || p.uploadedAt,
        capturedAt: p.capturedAt ?? p.sourceModifiedAt ?? existing?.captured_at ?? null,
        sourceModifiedAt: p.sourceModifiedAt ?? null,
        cacheControl: p.cacheControl,
        customMetadata: p.customMetadata,
        temporaryHold: Boolean(p.temporaryHold),
        sourceType: String(p.fileId || '').startsWith('tg_') ? 'telegram_direct' : 'app',
        mediaKind: existing?.mediaKind ?? (msg.hasPhoto ? 'photo' : 'document'),
        syncStatus: 'synced',
      });
    } else if (p.type === 'object_meta') {
      if (tombstonedFiles.has(p.fileId)) continue;
      await updateFileGcsMeta(p.fileId, {
        mimeType: p.mimeType,
        cacheControl: p.cacheControl,
        customMetadata: p.customMetadata,
        temporaryHold: p.temporaryHold,
        updatedAt: p.updatedAt,
      });
    } else if (p.type === 'restore') {
      if (p.targetType === 'file') {
        tombstonedFiles.delete(p.targetId);
        await removeTombstone(p.targetId);
        await restoreFileRecord(p.targetId, p.restoredAt);
      }
    } else if (p.type === 'tombstone') {
      if (p.targetType === 'file') {
        tombstonedFiles.add(p.targetId);
        await recordTombstone({
          targetId: p.targetId,
          targetType: 'file',
          channelId: channel.channelId,
          deletedAt: p.deletedAt,
        });
        await markFileDeleted(p.targetId, p.deletedAt);
      } else {
        tombstonedFolders.add(p.targetId);
        await recordTombstone({
          targetId: p.targetId,
          targetType: 'folder',
          channelId: channel.channelId,
          deletedAt: p.deletedAt,
        });
        await markFolderDeleted(p.targetId, p.deletedAt);
      }
    }
  }
  return maxId;
}

export interface DriveState {
  folders: VaultFolder[];
  files: VaultFile[];
  trashedFiles: VaultFile[];
  transfers: TransferJob[];
  accountLimits: AccountUploadLimits | null;
  syncing: boolean;
  loadingMoreFiles: boolean;
  loadMoreError: string | null;
  hasMoreRemote: boolean;
  oldestLoadedMessageId: number | null;
  localMetadataLimit: number;
  lastSyncedMessageId: number;
  channelPts: number;
  lastSyncAt: string | null;
  uploadNotice: string | null;
  syncNotice: string | null;
  remoteSearchResults: VaultFile[];
  searchingRemote: boolean;
  searchCategoryFilter: FileCategoryFilter;
  selectedFileIds: string[];
  lifecycleRules: LifecycleRule[];
  cacheStats: CacheStats;
  autoBackupConfig: AutoBackupConfig;
  autoBackupRunning: boolean;
  retryingFailedBackups: boolean;
  autoBackupStatus: string | null;
  folderBackupStats: FolderBackupStats[];
  failedBackupItems: FailedBackupItem[];
  error: string | null;

  initDrive: (isPremium?: boolean) => Promise<void>;
  handleChannelDisconnected: (
    status?: ChannelConnectionStatus,
    message?: string | null,
    purgeLocalCaches?: boolean
  ) => Promise<void>;
  onChannelConnected: (channel: StorageChannel) => Promise<void>;
  onAppForegroundResumed: () => Promise<void>;
  setSearchCategoryFilter: (cat: FileCategoryFilter) => void;
  clearUploadNotice: () => void;
  clearSyncNotice: () => void;
  toggleSelectFile: (fileId: string) => void;
  selectAllFiles: (fileIds: string[]) => void;
  clearSelection: () => void;
  refreshCacheStats: () => Promise<void>;
  syncWithChannel: (channel: StorageChannel | null, fullResync?: boolean) => Promise<void>;
  loadMoreFiles: (channel: StorageChannel | null) => Promise<void>;
  retryLoadMoreFiles: (channel: StorageChannel | null) => Promise<void>;
  searchRemoteFiles: (channel: StorageChannel | null, query: string) => Promise<void>;
  includeRemoteFileInSession: (file: VaultFile) => void;
  setLocalMetadataLimit: (limit: number) => Promise<void>;
  pruneMetadataToLimit: () => Promise<void>;
  createFolder: (channel: StorageChannel, name: string, parentId?: string) => Promise<VaultFolder | null>;
  renameFolder: (channel: StorageChannel, folder: VaultFolder, newName: string) => Promise<void>;
  deleteFolder: (channel: StorageChannel, folderId: string) => Promise<void>;
  deleteFile: (channel: StorageChannel, fileId: string) => Promise<boolean>;
  renameFile: (channel: StorageChannel, fileId: string, newName: string) => Promise<boolean>;
  restoreFile: (channel: StorageChannel, fileId: string) => Promise<void>;
  purgeFile: (channel: StorageChannel | null, fileId: string) => Promise<void>;
  updateObjectMetadata: (
    channel: StorageChannel,
    fileId: string,
    updates: {
      mimeType?: string;
      cacheControl?: string;
      customMetadata?: CustomMetadataMap;
      temporaryHold?: boolean;
    }
  ) => Promise<void>;
  batchMoveFiles: (
    channel: StorageChannel,
    fileIds: string[],
    targetFolderId: string
  ) => Promise<void>;
  batchSetHold: (channel: StorageChannel, fileIds: string[], hold: boolean) => Promise<void>;
  batchDeleteFiles: (channel: StorageChannel, fileIds: string[]) => Promise<void>;
  addLifecycleRule: (
    folderId: string,
    folderName: string,
    expireAfterDays: number
  ) => Promise<void>;
  toggleLifecycleRule: (ruleId: string) => Promise<void>;
  deleteLifecycleRule: (ruleId: string) => Promise<void>;
  applyLifecycleRulesNow: (channel: StorageChannel) => Promise<void>;
  cancelTransfer: (transferId: string) => Promise<void>;
  dismissTransfer: (transferId: string) => Promise<void>;
  clearCompletedTransfers: () => Promise<void>;
  retryOrResumeTransfer: (channel: StorageChannel, transferId: string) => Promise<void>;
  queueAndUploadFile: (params: {
    channel: StorageChannel;
    fileUri: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    folderId?: string;
    existingTransferId?: string;
    resumeFromPart?: number;
    existingTelegramFileId?: string;
    partConcurrency?: number;
  }) => Promise<void>;
  /** Registers every picked file as "queued" at once, then uploads them with adaptive parallelism. */
  enqueueUploads: (params: {
    channel: StorageChannel;
    assets: { uri: string; name: string; mimeType: string; size: number }[];
    folderId?: string;
  }) => Promise<number>;
  updateAutoBackupSettings: (patch: Partial<AutoBackupConfig>) => Promise<boolean>;
  runAutoBackupNow: (
    channel: StorageChannel,
    selectedFoldersOverride?: BackupFolderSource[]
  ) => Promise<void>;
  retryFailedBackups: (channel: StorageChannel) => Promise<void>;
  clearFailedBackups: (folderId?: string) => Promise<void>;
  refreshBackupHealth: () => Promise<void>;
  ensureFileThumbnail: (channel: StorageChannel, file: VaultFile) => Promise<string | null>;
  batchPrefetchThumbnails: (channel: StorageChannel, targetFiles: VaultFile[]) => Promise<void>;
  clearCache: () => Promise<void>;
}

export const useDriveStore = create<DriveState>((set, get) => ({
  folders: [],
  files: [],
  trashedFiles: [],
  transfers: [],
  accountLimits: null,
  syncing: false,
  loadingMoreFiles: false,
  loadMoreError: null,
  hasMoreRemote: false,
  oldestLoadedMessageId: null,
  localMetadataLimit: DEFAULT_LOCAL_METADATA_LIMIT,
  lastSyncedMessageId: 0,
  channelPts: 0,
  lastSyncAt: null,
  uploadNotice: null,
  syncNotice: null,
  remoteSearchResults: [],
  searchingRemote: false,
  searchCategoryFilter: 'all',
  selectedFileIds: [],
  lifecycleRules: [],
  cacheStats: {
    itemCount: 0,
    totalBytes: 0,
    maxBytes: DEFAULT_LRU_CACHE_LIMIT_BYTES,
  },
  autoBackupConfig: {
    enabled: false,
    selectedAlbums: [],
    selectedFolders: [],
    includePhotos: true,
    includeVideos: true,
    includeDocuments: false,
    includeAudio: false,
    wifiOnly: true,
    pauseOnLowBattery: true,
    syncIntervalHours: 6,
    lastBackedUpAt: null,
    totalBackedUpCount: 0,
    lastBackgroundOutcome: null,
    lastFolderStats: [],
  },
  autoBackupRunning: false,
  retryingFailedBackups: false,
  autoBackupStatus: null,
  folderBackupStats: [],
  failedBackupItems: [],
  error: null,

  initDrive: async (isPremium = false) => {
    registerAppStatePruneListener(get);
    const db = await getDatabase();
    const rootEnc = await encryptLocalPayload(
      JSON.stringify({ id: 'root', name: 'My Cloud Storage' })
    );
    await ensureRootFolder(db, rootEnc);

    const authState = useAuthStore.getState();
    const activeChannel = authState.channel;
    const isChannelDisconnected =
      !activeChannel ||
      authState.channelMissing ||
      authState.channelStatus === 'missing_or_deleted' ||
      authState.channelStatus === 'permission_denied' ||
      authState.channelStatus === 'disconnected';
    const effectiveChannelId = isChannelDisconnected ? null : activeChannel.channelId;

    const savedLimit = await getLocalMetadataLimit();
    const pruned = await pruneFilesToLimit(savedLimit, effectiveChannelId);

    const [
      folders,
      files,
      trashedFiles,
      persistedTransfers,
      lastIdRaw,
      ptsRaw,
      lastSyncAt,
      rulesRows,
      cacheStats,
      autoBackupConfig,
      failedBackupItems,
    ] = await Promise.all([
      effectiveChannelId ? listActiveFolders() : Promise.resolve([]),
      listActiveFiles(effectiveChannelId),
      listDeletedFiles(effectiveChannelId),
      listPersistedTransfers(),
      getSetting('last_synced_message_id'),
      getSetting('channel_pts'),
      getSetting('last_sync_at'),
      listLifecycleRules(),
      getCacheStats(),
      getAutoBackupConfig(),
      listFailedBackupItems(),
    ]);

    set({
      folders,
      files,
      trashedFiles,
      transfers: persistedTransfers,
      localMetadataLimit: savedLimit,
      hasMoreRemote: pruned.prunedCount > 0,
      oldestLoadedMessageId: pruned.oldestKeptMessageId,
      lifecycleRules: rulesRows,
      cacheStats,
      autoBackupConfig,
      folderBackupStats: autoBackupConfig.lastFolderStats || [],
      failedBackupItems,
      lastSyncedMessageId: effectiveChannelId && lastIdRaw ? Number.parseInt(lastIdRaw, 10) : 0,
      channelPts: effectiveChannelId && ptsRaw ? Number.parseInt(ptsRaw, 10) : 0,
      lastSyncAt,
      remoteSearchResults: effectiveChannelId ? get().remoteSearchResults : [],
      selectedFileIds: effectiveChannelId ? get().selectedFileIds : [],
    });

    try {
      const limits = await fetchAccountUploadLimits(isPremium);
      set({ accountLimits: limits });
    } catch {
      // Offline or unconfigured
    }
  },

  handleChannelDisconnected: async (
    status = 'disconnected',
    message = null,
    purgeLocalCaches = true
  ) => {
    for (const [, controller] of activeAbortControllers.entries()) {
      controller.abort();
    }
    activeAbortControllers.clear();
    pendingInserts = [];
    if (insertFlushTimer) {
      clearTimeout(insertFlushTimer);
      insertFlushTimer = null;
    }
    attemptedThumbFileIds.clear();

    if (purgeLocalCaches) {
      await clearAllLocalThumbnails().catch(() => undefined);
      await clearLocalCacheOnly().catch(() => undefined);
    }

    await useAuthStore
      .getState()
      .markChannelDisconnected(status, message ?? undefined)
      .catch(() => undefined);

    const cacheStats = await getCacheStats().catch(() => get().cacheStats);
    set({
      folders: [],
      files: [],
      trashedFiles: [],
      remoteSearchResults: [],
      selectedFileIds: [],
      syncing: false,
      loadingMoreFiles: false,
      autoBackupRunning: false,
      retryingFailedBackups: false,
      autoBackupStatus: null,
      lastSyncedMessageId: 0,
      channelPts: 0,
      hasMoreRemote: false,
      oldestLoadedMessageId: null,
      cacheStats,
      syncNotice:
        message ||
        'Connected Telegram channel is unavailable. Connect or create a channel to restore access.',
      error: message || null,
    });
  },

  onChannelConnected: async (channel) => {
    if (!channel) return;
    const prevChannelId = await getSetting('last_channel_id');
    const switched = Boolean(prevChannelId && prevChannelId !== channel.channelId);

    if (switched) {
      await purgeNonRootFolders().catch(() => undefined);
      await setSetting('last_synced_message_id', '0');
      await setSetting('channel_pts', '0');
      await clearAllLocalThumbnails().catch(() => undefined);
      await clearLocalCacheOnly().catch(() => undefined);
      attemptedThumbFileIds.clear();
      set({
        folders: [],
        files: [],
        trashedFiles: [],
        remoteSearchResults: [],
        selectedFileIds: [],
        lastSyncedMessageId: 0,
        channelPts: 0,
        hasMoreRemote: false,
        oldestLoadedMessageId: null,
      });
    }

    await setSetting('last_channel_id', channel.channelId);
    await promoteWaitingChannelItems().catch(() => undefined);

    const [folders, files, trashedFiles, failedBackupItems, cacheStats] = await Promise.all([
      listActiveFolders(),
      listActiveFiles(channel.channelId),
      listDeletedFiles(channel.channelId),
      listFailedBackupItems(),
      getCacheStats().catch(() => get().cacheStats),
    ]);

    set({
      folders,
      files,
      trashedFiles,
      failedBackupItems,
      cacheStats,
    });

    await get().syncWithChannel(channel, switched || files.length === 0);
  },

  onAppForegroundResumed: async () => {
    const auth = useAuthStore.getState();
    if (auth.status !== 'authenticated') return;

    const res = await auth.verifyCurrentChannel();
    if (!res || !res.accessible || !res.canPost) {
      await get().handleChannelDisconnected(
        res?.status ?? 'disconnected',
        res?.message ?? 'No Telegram channel connected.',
        true
      );
      return;
    }

    const updatedChannel = useAuthStore.getState().channel;
    if (updatedChannel && res.status === 'connected') {
      await get().syncWithChannel(updatedChannel, false);
      await get().refreshBackupHealth();
    }
  },

  setSearchCategoryFilter: (cat: FileCategoryFilter) => set({ searchCategoryFilter: cat }),
  clearUploadNotice: () => set({ uploadNotice: null }),
  clearSyncNotice: () => set({ syncNotice: null }),

  toggleSelectFile: (fileId: string) =>
    set((state) => ({
      selectedFileIds: state.selectedFileIds.includes(fileId)
        ? state.selectedFileIds.filter((id) => id !== fileId)
        : [...state.selectedFileIds, fileId],
    })),

  selectAllFiles: (fileIds: string[]) =>
    set({
      selectedFileIds: Array.from(new Set(fileIds)),
    }),

  clearSelection: () => set({ selectedFileIds: [] }),

  refreshCacheStats: async () => {
    const cacheStats = await getCacheStats();
    set({ cacheStats });
  },

  syncWithChannel: async (channel, fullResync = false) => {
    if (!channel) {
      await get().handleChannelDisconnected('disconnected', 'No Telegram channel connected.', false);
      return;
    }
    set({ syncing: true, error: null });
    try {
      const check = await verifyChannelAccess(channel);
      if (!check.accessible || !check.canPost) {
        await get().handleChannelDisconnected(check.status, check.message, true);
        return;
      }
      if (check.status === 'offline_unverified') {
        const [folders, files, trashedFiles] = await Promise.all([
          listActiveFolders(),
          listActiveFiles(channel.channelId),
          listDeletedFiles(channel.channelId),
        ]);
        set({
          folders,
          files,
          trashedFiles,
          syncing: false,
          syncNotice: check.message || 'Offline — showing cached cloud index until reconnected.',
        });
        return;
      }

      await setSetting('last_channel_id', channel.channelId);

      // Reconcile any locally queued pending folders first
      const preSyncFolders = await listActiveFolders();
      for (const f of preSyncFolders) {
        if (f.id !== 'root' && f.sync_status === 'pending') {
          try {
            const msgId = await publishFolderMetadata(channel, {
              id: f.id,
              name: f.name,
              parentId: f.parent_id,
              createdAt: f.created_at,
              updatedAt: f.updated_at,
            });
            await upsertFolder({
              id: f.id,
              name: f.name,
              parentId: f.parent_id,
              telegramMessageId: msgId,
              createdAt: f.created_at,
              updatedAt: f.updated_at,
              syncStatus: 'synced',
            });
          } catch {
            // Will retry on next sync
          }
        }
      }

      const state = get();
      const limit = state.localMetadataLimit;
      const isInitial = fullResync || state.lastSyncedMessageId === 0;
      const minId = isInitial ? 0 : state.lastSyncedMessageId;

      const dedup = (arr: ExtractedRemoteMessage[]) => {
        const map = new Map<number, ExtractedRemoteMessage>();
        for (const item of arr) map.set(item.messageId, item);
        return Array.from(map.values()).sort((a, b) => a.messageId - b.messageId);
      };

      if (isInitial) {
        attemptedThumbFileIds.clear();
        const existingLocalFiles = await listActiveFiles(channel.channelId);
        const existingLocalTrash = await listDeletedFiles(channel.channelId);
        const trackedBeforeResync = [...existingLocalFiles, ...existingLocalTrash]
          .map((f) => f.telegram_message_id)
          .filter((id) => Number.isFinite(id) && id > 0);

        const [recoveryMsgs, page, diffState] = await Promise.all([
          fetchChannelRecoveryMetadata(channel),
          fetchChannelMessagesPage(channel, {
            minMessageId: 0,
            maxMessages: 50,
          }),
          fetchChannelStateAndDiff(channel, 0, trackedBeforeResync),
        ]);

        const combined = dedup([...recoveryMsgs, ...page.messages]);
        const batchMax = await applyIncomingMessagesToDb(channel, combined);
        const removedFileIds = await removeFilesByTelegramMessageIds(
          diffState.deletedMessageIds,
          channel.channelId
        );
        if (removedFileIds.length > 0) {
          await Promise.all([
            deleteLocalThumbnails(removedFileIds),
            removeCachedFilesByFileIds(removedFileIds),
          ]);
        }

        const pruned = await pruneFilesToLimit(limit, channel.channelId);
        const now = new Date().toISOString();

        await setSetting('last_synced_message_id', String(batchMax));
        await setSetting('channel_pts', String(diffState.currentPts));
        await setSetting('last_sync_at', now);

        const [folders, files, trashedFiles] = await Promise.all([
          listActiveFolders(),
          listActiveFiles(channel.channelId),
          listDeletedFiles(channel.channelId),
        ]);

        const removedSet = new Set(removedFileIds);
        set((prev) => ({
          folders,
          files,
          trashedFiles,
          remoteSearchResults: prev.remoteSearchResults.filter((f) => !removedSet.has(f.id)),
          selectedFileIds: prev.selectedFileIds.filter((id) => !removedSet.has(id)),
          lastSyncedMessageId: batchMax,
          channelPts: diffState.currentPts,
          lastSyncAt: now,
          hasMoreRemote: Boolean(page.hasMoreOlder || pruned.prunedCount > 0),
          oldestLoadedMessageId: pruned.oldestKeptMessageId ?? page.oldestMessageId,
          syncing: false,
          syncNotice: `Recovered ${folders.length} folders and latest ${files.length} files from Telegram.`,
        }));
        void get().batchPrefetchThumbnails(channel, files);
        return;
      }

      const trackedIds = [...state.files, ...state.trashedFiles]
        .map((f) => f.telegram_message_id)
        .filter((id) => Number.isFinite(id) && id > 0);

      const [diffState, page] = await Promise.all([
        fetchChannelStateAndDiff(channel, state.channelPts, trackedIds),
        fetchChannelMessagesPage(channel, {
          minMessageId: minId,
          maxMessages: 200,
        }),
      ]);

      const combined = dedup([...page.messages, ...diffState.newMessages]);
      const batchMax = await applyIncomingMessagesToDb(channel, combined);
      const removedFileIds = await removeFilesByTelegramMessageIds(
        diffState.deletedMessageIds,
        channel.channelId
      );
      if (removedFileIds.length > 0) {
        await Promise.all([
          deleteLocalThumbnails(removedFileIds),
          removeCachedFilesByFileIds(removedFileIds),
        ]);
      }

      const maxId = Math.max(minId, batchMax);
      const nextPts = Math.max(state.channelPts, diffState.currentPts);

      const pruned = await pruneFilesToLimit(limit, channel.channelId);
      const now = new Date().toISOString();
      await setSetting('last_synced_message_id', String(maxId));
      await setSetting('channel_pts', String(nextPts));
      await setSetting('last_sync_at', now);

      const [folders, files, trashedFiles] = await Promise.all([
        listActiveFolders(),
        listActiveFiles(channel.channelId),
        listDeletedFiles(channel.channelId),
      ]);

      const removedSet = new Set(removedFileIds);
      set((prev) => ({
        folders,
        files,
        trashedFiles,
        remoteSearchResults: prev.remoteSearchResults.filter((f) => !removedSet.has(f.id)),
        selectedFileIds: prev.selectedFileIds.filter((id) => !removedSet.has(id)),
        lastSyncedMessageId: maxId,
        channelPts: nextPts,
        lastSyncAt: now,
        hasMoreRemote: Boolean(page.hasMoreOlder || pruned.prunedCount > 0 || state.hasMoreRemote),
        oldestLoadedMessageId:
          pruned.oldestKeptMessageId ?? page.oldestMessageId ?? state.oldestLoadedMessageId,
        syncing: false,
        syncNotice:
          removedFileIds.length > 0
            ? `Synced ${combined.length} messages and removed ${removedFileIds.length} file(s) deleted in Telegram.`
            : combined.length > 0
              ? `Synced ${combined.length} new message(s) from Telegram.`
              : 'Your local vault is up to date.',
      }));

      void get().batchPrefetchThumbnails(channel, files);
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Sync failed.';
      set({ syncing: false, error: msg });
    }
  },

  loadMoreFiles: async (channel) => {
    const state = get();
    if (!channel || state.loadingMoreFiles) return;

    set({ loadingMoreFiles: true, loadMoreError: null, syncNotice: null });
    try {
      const offsetId = state.oldestLoadedMessageId || 0;
      const page = await fetchChannelMessagesPage(channel, {
        offsetId,
        maxMessages: 50,
      });

      await applyIncomingMessagesToDb(channel, page.messages);

      const [folders, files, trashedFiles] = await Promise.all([
        listActiveFolders(),
        listActiveFiles(channel.channelId),
        listDeletedFiles(channel.channelId),
      ]);

      const lastFile = files[files.length - 1];
      const validCandidates = [page.oldestMessageId, lastFile?.telegram_message_id].filter(
        (id): id is number => typeof id === 'number' && Number.isFinite(id) && id > 0
      );
      const oldestMsg = validCandidates.length > 0 ? Math.min(...validCandidates) : offsetId;

      set({
        folders,
        files,
        trashedFiles,
        hasMoreRemote: page.hasMoreOlder,
        oldestLoadedMessageId: oldestMsg,
        loadingMoreFiles: false,
        loadMoreError: null,
        syncNotice:
          page.messages.length > 0
            ? `Loaded ${page.messages.length} older message(s) and cached locally.`
            : 'All available Telegram channel files are loaded.',
      });
      void get().batchPrefetchThumbnails(channel, files);
      scheduleIdlePrune(get);
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Failed to load older files.';
      set({ loadingMoreFiles: false, loadMoreError: msg, error: msg });
    }
  },

  retryLoadMoreFiles: async (channel) => {
    if (!channel) return;
    set({ loadMoreError: null, error: null });
    await get().loadMoreFiles(channel);
  },

  searchRemoteFiles: async (channel, query) => {
    const clean = String(query || '').trim();
    if (!channel || !clean) {
      set({ remoteSearchResults: [], searchingRemote: false });
      return;
    }
    set({ searchingRemote: true });
    try {
      const [found, tombstoned] = await Promise.all([
        searchChannelMessagesRemote(channel, clean, 50),
        listTombstonedIds('file'),
      ]);
      const mapped: VaultFile[] = [];
      for (const msg of found) {
        const p = msg.payload;
        if (p && p.type === 'file') {
          if (tombstoned.has(p.fileId)) continue;
          mapped.push({
            id: p.fileId,
            folder_id: p.folderId,
            file_name: p.fileName,
            mime_type: p.mimeType,
            file_size: p.fileSize,
            telegram_message_id: msg.messageId,
            telegram_channel_id: channel.channelId,
            checksum: p.checksum,
            thumbnail_path: null,
            uploaded_at: p.uploadedAt,
            updated_at: p.updatedAt || p.uploadedAt,
            captured_at: p.capturedAt ?? p.sourceModifiedAt ?? null,
            deleted_at: null,
            sync_status: 'synced',
            cacheControl: p.cacheControl || '',
            customMetadata: p.customMetadata || {},
            temporaryHold: Boolean(p.temporaryHold),
            sourceType: String(p.fileId || '').startsWith('tg_') ? 'telegram_direct' : 'app',
            mediaKind: msg.hasPhoto ? 'photo' : 'document',
          });
        } else if (!p && (msg.hasDocument || msg.hasPhoto)) {
          const d = deriveDirectFileRecord(channel, msg);
          if (tombstoned.has(d.id)) continue;
          mapped.push({
            id: d.id,
            folder_id: d.folderId,
            file_name: d.fileName,
            mime_type: d.mimeType,
            file_size: d.fileSize,
            telegram_message_id: d.telegramMessageId,
            telegram_channel_id: d.telegramChannelId,
            checksum: d.checksum,
            thumbnail_path: null,
            uploaded_at: d.uploadedAt,
            updated_at: d.updatedAt,
            captured_at: null,
            deleted_at: null,
            sync_status: 'synced',
            cacheControl: '',
            customMetadata: d.customMetadata || {},
            temporaryHold: false,
            sourceType: 'telegram_direct',
            mediaKind: d.mediaKind,
          });
        }
      }
      set({ remoteSearchResults: mapped, searchingRemote: false });
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Remote search failed.';
      set({ searchingRemote: false, syncNotice: msg });
    }
  },

  includeRemoteFileInSession: (file: VaultFile) => {
    set((state) => {
      if (state.files.some((f) => f.id === file.id)) return {};
      return { files: [file, ...state.files] };
    });
    scheduleIdlePrune(get);
  },

  setLocalMetadataLimit: async (limit: number) => {
    const channelId = useAuthStore.getState().channel?.channelId ?? null;
    const safeLimit = await persistLocalMetadataLimit(limit);
    const pruned = await pruneFilesToLimit(safeLimit, channelId);
    const files = await listActiveFiles(channelId);
    set((state) => ({
      localMetadataLimit: safeLimit,
      files,
      hasMoreRemote: Boolean(state.hasMoreRemote || pruned.prunedCount > 0),
      oldestLoadedMessageId: pruned.oldestKeptMessageId ?? state.oldestLoadedMessageId,
      syncNotice: `Local SQLite limit updated to ${safeLimit} latest files.`,
    }));
  },

  pruneMetadataToLimit: async () => {
    const channelId = useAuthStore.getState().channel?.channelId ?? null;
    const state = get();
    if (!channelId || state.files.length <= state.localMetadataLimit) return;
    const pruned = await pruneFilesToLimit(state.localMetadataLimit, channelId);
    if (pruned.prunedCount > 0) {
      const files = await listActiveFiles(channelId);
      set({
        files,
        hasMoreRemote: true,
        oldestLoadedMessageId: pruned.oldestKeptMessageId ?? state.oldestLoadedMessageId,
      });
    }
  },

  createFolder: async (channel, name, parentId = 'root') => {
    const cleanName = name.trim();
    if (!cleanName) return null;

    const existingList = await listActiveFolders();
    const duplicate = existingList.find(
      (f) =>
        f.id !== 'root' &&
        (f.parent_id || 'root') === (parentId || 'root') &&
        f.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      set({ syncNotice: `Folder "${duplicate.name}" already exists.` });
      return duplicate;
    }

    const now = new Date().toISOString();
    const folderInput = {
      id: `fld_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: cleanName,
      parentId,
      createdAt: now,
      updatedAt: now,
      syncStatus: 'synced',
    };

    try {
      const msgId = await publishFolderMetadata(channel, folderInput);
      await upsertFolder({ ...folderInput, telegramMessageId: msgId });
      const folders = await listActiveFolders();
      set({ folders, syncNotice: `Created folder "${cleanName}".` });
      return folders.find((f) => f.id === folderInput.id) || null;
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return null;
      }
      if (isTransientTelegramError(err) || (err as { code?: string })?.code === 'NETWORK_TIMEOUT') {
        await upsertFolder({ ...folderInput, syncStatus: 'pending' });
        const folders = await listActiveFolders();
        set({
          folders,
          syncNotice: `Created "${cleanName}" locally — will sync to Telegram when connected.`,
        });
        return folders.find((f) => f.id === folderInput.id) || null;
      }
      const msg = (err as { message?: string })?.message || 'Failed to create folder.';
      set({ syncNotice: msg, error: msg });
      return null;
    }
  },

  renameFolder: async (channel, folder, newName) => {
    const clean = newName.trim();
    if (!clean) return;
    try {
      const now = new Date().toISOString();
      const msgId = await publishFolderMetadata(channel, {
        id: folder.id,
        name: clean,
        parentId: folder.parent_id,
        createdAt: folder.created_at,
        updatedAt: now,
      });
      await upsertFolder({
        id: folder.id,
        name: clean,
        parentId: folder.parent_id,
        telegramMessageId: msgId,
        createdAt: folder.created_at,
        updatedAt: now,
        syncStatus: 'synced',
      });
      set({ folders: await listActiveFolders(), syncNotice: `Renamed folder to "${clean}".` });
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Failed to rename folder.';
      set({ syncNotice: msg, error: msg });
    }
  },

  deleteFolder: async (channel, folderId) => {
    if (folderId === 'root') return;
    try {
      const { deletedAt } = await publishTombstone(channel, 'folder', folderId);
      await recordTombstone({
        targetId: folderId,
        targetType: 'folder',
        channelId: channel.channelId,
        deletedAt,
      });
      await markFolderDeleted(folderId, deletedAt);
      set({ folders: await listActiveFolders(), syncNotice: 'Folder deleted.' });
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Failed to delete folder.';
      set({ syncNotice: msg, error: msg });
    }
  },

  deleteFile: async (channel, fileId) => {
    const target = get().files.find((f) => f.id === fileId);
    if (target && target.temporaryHold) {
      set({ syncNotice: 'Cannot delete object while Temporary Hold is active.' });
      return false;
    }
    try {
      const { deletedAt } = await publishTombstone(channel, 'file', fileId);
      await markFileDeleted(fileId, deletedAt);
      // Updated in memory: instant, and no full database re-read.
      set((state) => {
        const removed = state.files.find((f) => f.id === fileId);
        return {
          files: state.files.filter((f) => f.id !== fileId),
          trashedFiles: removed
            ? [{ ...removed, deleted_at: deletedAt }, ...state.trashedFiles]
            : state.trashedFiles,
          remoteSearchResults: state.remoteSearchResults.filter((f) => f.id !== fileId),
          selectedFileIds: state.selectedFileIds.filter((id) => id !== fileId),
          syncNotice: 'Object moved to Trash.',
        };
      });
      return true;
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return false;
      }
      const msg = (err as { message?: string })?.message || 'Failed to delete object.';
      set({ syncNotice: msg, error: msg });
      return false;
    }
  },

  restoreFile: async (channel, fileId) => {
    try {
      const { restoredAt } = await publishRestoreMetadata(channel, 'file', fileId);
      await removeTombstone(fileId);
      await restoreFileRecord(fileId, restoredAt);
      const [files, trashedFiles] = await Promise.all([
        listActiveFiles(channel.channelId),
        listDeletedFiles(channel.channelId),
      ]);
      set({
        files,
        trashedFiles,
        syncNotice: 'Object restored from Trash.',
      });
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Failed to restore object.';
      set({ syncNotice: msg, error: msg });
    }
  },

  purgeFile: async (channel, fileId) => {
    const target = [...get().trashedFiles, ...get().files].find((f) => f.id === fileId);
    if (!target) return;
    if (target.temporaryHold) {
      set({ syncNotice: 'Release Temporary Hold before purging.' });
      return;
    }

    let remoteDeleteWarning: string | null = null;
    try {
      if (channel && target.telegram_message_id > 0) {
        try {
          await deleteChannelMessagesRemote(channel, [target.telegram_message_id]);
        } catch (err) {
          const chErr = classifyChannelError(err);
          if (chErr.fatal) {
            await get().handleChannelDisconnected(chErr.status, chErr.message, true);
            return;
          }
          if (isDeletePermissionError(err)) {
            remoteDeleteWarning =
              'Deleted locally, but Telegram denied deleting the channel message (missing delete permission).';
          }
        }
      }

      const channelId = channel?.channelId ?? target.telegram_channel_id;
      await recordTombstone({
        targetId: fileId,
        targetType: 'file',
        telegramMessageId: target.telegram_message_id,
        channelId,
      });
      await purgeFileRecord(fileId);
      await Promise.all([
        deleteLocalThumbnails([fileId]),
        removeCachedFilesByFileIds([fileId]),
      ]);
      const [files, trashedFiles, cacheStats] = await Promise.all([
        listActiveFiles(channelId),
        listDeletedFiles(channelId),
        getCacheStats().catch(() => get().cacheStats),
      ]);
      set((state) => ({
        files,
        trashedFiles,
        cacheStats,
        remoteSearchResults: state.remoteSearchResults.filter((f) => f.id !== fileId),
        selectedFileIds: state.selectedFileIds.filter((id) => id !== fileId),
        syncNotice:
          remoteDeleteWarning ||
          'Permanently deleted object from Telegram channel and local index.',
      }));
    } catch (err) {
      const msg = (err as { message?: string })?.message || 'Failed to purge object.';
      set({ syncNotice: msg, error: msg });
    }
  },

  updateObjectMetadata: async (channel, fileId, updates) => {
    try {
      const { updatedAt } = await publishObjectMetadataUpdate(channel, fileId, updates);
      await updateFileGcsMeta(fileId, { ...updates, updatedAt });
      set((state) => ({
        files: state.files.map((f) =>
          f.id === fileId
            ? {
                ...f,
                mime_type: updates.mimeType ?? f.mime_type,
                cacheControl: updates.cacheControl ?? f.cacheControl,
                customMetadata: updates.customMetadata ?? f.customMetadata,
                temporaryHold:
                  updates.temporaryHold !== undefined ? Boolean(updates.temporaryHold) : f.temporaryHold,
                updated_at: updatedAt ?? f.updated_at,
              }
            : f
        ),
        syncNotice: 'Object metadata updated.',
      }));
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Failed to update metadata.';
      set({ syncNotice: msg, error: msg });
    }
  },

  renameFile: async (channel, fileId, newName) => {
    const target = get().files.find((f) => f.id === fileId);
    const clean = newName.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 200);
    if (!target || !clean) return false;
    if (clean === target.file_name) return true;
    try {
      const { updatedAt } = await publishFileMoveMetadata(
        channel,
        { ...target, file_name: clean },
        target.folder_id
      );
      await upsertFile({
        id: target.id,
        folderId: target.folder_id,
        fileName: clean,
        mimeType: target.mime_type,
        fileSize: target.file_size,
        telegramMessageId: target.telegram_message_id,
        telegramChannelId: target.telegram_channel_id,
        checksum: target.checksum,
        thumbnailPath: target.thumbnail_path,
        uploadedAt: target.uploaded_at,
        updatedAt,
        capturedAt: target.captured_at ?? null,
        cacheControl: target.cacheControl,
        customMetadata: target.customMetadata,
        temporaryHold: target.temporaryHold,
        sourceType: target.sourceType,
        mediaKind: target.mediaKind,
        syncStatus: 'synced',
      });
      set({
        files: await listActiveFiles(channel.channelId),
        syncNotice: `Renamed to "${clean}".`,
      });
      return true;
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return false;
      }
      const msg = (err as { message?: string })?.message || 'Failed to rename file.';
      set({ syncNotice: msg, error: msg });
      return false;
    }
  },

  batchMoveFiles: async (channel, fileIds, targetFolderId) => {
    try {
      let moved = 0;
      for (const fileId of fileIds) {
        const target = get().files.find((f) => f.id === fileId);
        if (!target) continue;
        const { updatedAt } = await publishFileMoveMetadata(channel, target, targetFolderId);
        await upsertFile({
          id: target.id,
          folderId: targetFolderId,
          fileName: target.file_name,
          mimeType: target.mime_type,
          fileSize: target.file_size,
          telegramMessageId: target.telegram_message_id,
          telegramChannelId: target.telegram_channel_id,
          checksum: target.checksum,
          thumbnailPath: target.thumbnail_path,
          uploadedAt: target.uploaded_at,
          updatedAt,
          capturedAt: target.captured_at ?? null,
          cacheControl: target.cacheControl,
          customMetadata: target.customMetadata,
          temporaryHold: target.temporaryHold,
          sourceType: target.sourceType,
          mediaKind: target.mediaKind,
          syncStatus: 'synced',
        });
        moved++;
      }
      set({
        files: await listActiveFiles(channel.channelId),
        selectedFileIds: [],
        syncNotice: `Moved ${moved} object(s).`,
      });
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Bulk move failed.';
      set({
        files: await listActiveFiles(channel.channelId).catch(() => get().files),
        syncNotice: msg,
        error: msg,
      });
    }
  },

  batchSetHold: async (channel, fileIds, hold) => {
    try {
      let updated = 0;
      for (const fileId of fileIds) {
        const { updatedAt } = await publishObjectMetadataUpdate(channel, fileId, {
          temporaryHold: hold,
        });
        await updateFileGcsMeta(fileId, { temporaryHold: hold, updatedAt });
        updated++;
      }
      set({
        files: await listActiveFiles(channel.channelId),
        selectedFileIds: [],
        syncNotice: `${hold ? 'Applied' : 'Released'} hold on ${updated} object(s).`,
      });
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Bulk hold update failed.';
      set({
        files: await listActiveFiles(channel.channelId).catch(() => get().files),
        syncNotice: msg,
        error: msg,
      });
    }
  },

  batchDeleteFiles: async (channel, fileIds) => {
    try {
      let deleted = 0;
      let skipped = 0;
      const deletedSet = new Set<string>();
      for (const fileId of fileIds) {
        const target = get().files.find((f) => f.id === fileId);
        if (!target) continue;
        if (target.temporaryHold) {
          skipped++;
          continue;
        }
        const { deletedAt } = await publishTombstone(channel, 'file', fileId);
        await markFileDeleted(fileId, deletedAt);
        deletedSet.add(fileId);
        deleted++;
      }
      const [files, trashedFiles] = await Promise.all([
        listActiveFiles(channel.channelId),
        listDeletedFiles(channel.channelId),
      ]);
      set((state) => ({
        files,
        trashedFiles,
        remoteSearchResults: state.remoteSearchResults.filter((f) => !deletedSet.has(f.id)),
        selectedFileIds: [],
        syncNotice:
          skipped > 0
            ? `Moved ${deleted} object(s) to Trash (${skipped} held skipped).`
            : `Moved ${deleted} object(s) to Trash.`,
      }));
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Bulk delete failed.';
      const [files, trashedFiles] = await Promise.all([
        listActiveFiles(channel.channelId).catch(() => get().files),
        listDeletedFiles(channel.channelId).catch(() => get().trashedFiles),
      ]);
      set({ files, trashedFiles, syncNotice: msg, error: msg });
    }
  },

  addLifecycleRule: async (folderId, folderName, expireAfterDays) => {
    const db = await getDatabase();
    const safeDays = Math.max(1, Math.min(3650, Math.floor(Number(expireAfterDays) || 30)));
    const rule: LifecycleRule = {
      id: `lcr_${Date.now()}`,
      folder_id: folderId,
      folder_name: folderName,
      action: 'soft_delete',
      expire_after_days: safeDays,
      enabled: 1,
      created_at: new Date().toISOString(),
    };
    await db.runAsync(
      `INSERT INTO lifecycle_rules (id, folder_id, folder_name, action, expire_after_days, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        rule.id,
        rule.folder_id,
        rule.folder_name,
        rule.action,
        rule.expire_after_days,
        1,
        rule.created_at,
      ]
    );
    const rulesRows = await listLifecycleRules();
    set({ lifecycleRules: rulesRows, syncNotice: `Added lifecycle rule (${safeDays} days).` });
  },

  toggleLifecycleRule: async (ruleId) => {
    const rulesRows = await toggleLifecycleRuleEnabled(ruleId);
    set({ lifecycleRules: rulesRows });
  },

  deleteLifecycleRule: async (ruleId) => {
    const rulesRows = await deleteLifecycleRuleRecord(ruleId);
    set({ lifecycleRules: rulesRows, syncNotice: 'Removed lifecycle rule.' });
  },

  applyLifecycleRulesNow: async (channel) => {
    const { files, lifecycleRules } = get();
    const enabledRules = lifecycleRules.filter((r) => Boolean(r.enabled));
    const now = Date.now();
    let expired = 0;
    let heldSkipped = 0;

    try {
      for (const file of files) {
        const ageDays = (now - new Date(file.uploaded_at).getTime()) / (1000 * 60 * 60 * 24);
        const matches = enabledRules.some(
          (r) =>
            (r.folder_id === 'all' || r.folder_id === file.folder_id) &&
            ageDays >= r.expire_after_days
        );
        if (!matches) continue;
        if (file.temporaryHold) {
          heldSkipped++;
          continue;
        }
        const { deletedAt } = await publishTombstone(channel, 'file', file.id);
        await markFileDeleted(file.id, deletedAt);
        expired++;
      }

      const [nextFiles, trashedFiles] = await Promise.all([
        listActiveFiles(channel.channelId),
        listDeletedFiles(channel.channelId),
      ]);
      set({
        files: nextFiles,
        trashedFiles,
        syncNotice: `Lifecycle check moved ${expired} object(s) to Trash (${heldSkipped} held skipped).`,
      });
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Lifecycle rule execution failed.';
      set({ syncNotice: msg, error: msg });
    }
  },

  cancelTransfer: async (transferId) => {
    const controller = activeAbortControllers.get(transferId);
    if (controller) {
      controller.abort();
      activeAbortControllers.delete(transferId);
    }
    const existing = get().transfers.find((t) => t.id === transferId);
    const updatedJob: TransferJob | null = existing
      ? {
          ...existing,
          status: 'cancelled',
          speedBytesPerSec: 0,
          errorMessage: null,
          updatedAt: new Date().toISOString(),
        }
      : null;

    set((state) => ({
      transfers: state.transfers.map((t) =>
        t.id === transferId && updatedJob ? updatedJob : t
      ),
    }));
    if (updatedJob) {
      await upsertTransfer(updatedJob);
    }
  },

  dismissTransfer: async (transferId) => {
    const controller = activeAbortControllers.get(transferId);
    if (controller) {
      controller.abort();
      activeAbortControllers.delete(transferId);
    }
    set((state) => ({
      transfers: state.transfers.filter((t) => t.id !== transferId),
    }));
    await deleteTransferRecord(transferId);
  },

  clearCompletedTransfers: async () => {
    set((state) => ({
      transfers: state.transfers.filter(
        (t) => t.status === 'active' || t.status === 'queued' || t.status === 'paused' || t.status === 'failed'
      ),
    }));
    await clearFinishedTransfers();
  },

  retryOrResumeTransfer: async (channel, transferId) => {
    const job = get().transfers.find((t) => t.id === transferId);
    if (!job || !job.localUri) {
      set({ uploadNotice: 'Local file handle is unavailable. Please pick the file again.' });
      return;
    }
    await get().queueAndUploadFile({
      channel,
      fileUri: job.localUri,
      fileName: job.fileName,
      mimeType: job.mimeType,
      fileSize: job.fileSize,
      folderId: job.folderId,
      existingTransferId: job.id,
      resumeFromPart: job.checkpoint?.partCompleted ?? 0,
      existingTelegramFileId: job.checkpoint?.telegramFileId,
    });
  },

  queueAndUploadFile: async ({
    channel,
    fileUri,
    fileName,
    mimeType,
    fileSize,
    folderId = 'root',
    existingTransferId,
    resumeFromPart = 0,
    existingTelegramFileId,
    partConcurrency,
  }) => {
    const existingJob = existingTransferId
      ? get().transfers.find((t) => t.id === existingTransferId)
      : undefined;
    const transferId =
      existingTransferId || `tx_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const fileId =
      existingJob?.fileId || `fil_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;

    const controller = new AbortController();
    activeAbortControllers.set(transferId, controller);

    const now = new Date().toISOString();
    const initialJob: TransferJob = {
      id: transferId,
      fileId,
      fileName,
      fileSize,
      mimeType,
      folderId,
      localUri: fileUri,
      progress: existingJob?.progress ?? 0,
      speedBytesPerSec: 0,
      status: 'active',
      errorMessage: null,
      checkpoint: existingJob?.checkpoint ?? null,
      createdAt: existingJob?.createdAt ?? now,
      updatedAt: now,
    };

    set((state) => ({
      uploadNotice: null,
      transfers: existingJob
        ? state.transfers.map((t) => (t.id === transferId ? initialJob : t))
        : [initialJob, ...state.transfers],
    }));
    await upsertTransfer(initialJob);

    const manageOwnBatch = !existingTransferId;
    if (manageOwnBatch) {
      const targetFolderName =
        get().folders.find((f) => f.id === folderId)?.name || 'My Cloud';
      void requestTransferNotificationPermission().catch(() => false);
      uploadBatchCoordinator.startBatch({
        batchId: transferId,
        kind: 'single',
        folderName: targetFolderName,
        items: [{ key: transferId, fileName, folderName: targetFolderName, size: fileSize }],
      });
    }
    uploadBatchCoordinator.markUploading(transferId);

    try {
      const mediaCategory = classifyMimeType(mimeType, fileName);
      const isImage = mediaCategory === 'image';
      const isVideo = mediaCategory === 'video';
      const thumbMeta =
        isImage || isVideo
          ? await generateUploadThumbnail(fileUri, fileId, mimeType)
          : { localThumbUri: null, thumbBuffer: null, width: undefined, height: undefined };

      let fileMtimeMs: number | null = null;
      try {
        const fInfo = await LegacyFileSystem.getInfoAsync(fileUri);
        const rawMod = Number((fInfo as { modificationTime?: number }).modificationTime || 0);
        if (Number.isFinite(rawMod) && rawMod > 0) {
          fileMtimeMs = rawMod < 10_000_000_000 ? rawMod * 1000 : rawMod;
        }
      } catch {
        // Ignore stat error
      }
      const { capturedAt, sourceModifiedAt } = await extractPhotoCapturedAtIso({
        localUri: fileUri,
        mimeType,
        modificationTimeMs: fileMtimeMs,
      });

      const res = await uploadFileToChannel({
        fileUri,
        fileId,
        fileName,
        mimeType,
        fileSize,
        folderId,
        channel,
        thumbBuffer: thumbMeta.thumbBuffer,
        mediaWidth: thumbMeta.width,
        mediaHeight: thumbMeta.height,
        capturedAt,
        sourceModifiedAt,
        abortSignal: controller.signal,
        resumeFromPart,
        existingTelegramFileId,
        partConcurrency,
        onProgress: ({ percent, speedBytesPerSec, partCompleted, totalParts, telegramFileId, uploadedBytes }) => {
          if (controller.signal.aborted) return;
          const checkpoint: TransferCheckpoint = {
            telegramFileId,
            partCompleted,
            totalParts,
            uploadedBytes,
          };
          set((state) => ({
            transfers: state.transfers.map((t) =>
              t.id === transferId && t.status === 'active'
                ? {
                    ...t,
                    progress: percent,
                    speedBytesPerSec,
                    checkpoint,
                    updatedAt: new Date().toISOString(),
                  }
                : t
            ),
          }));

          uploadBatchCoordinator.updateProgress(transferId, percent);
        },
        onCheckpoint: (checkpoint) => {
          const current = get().transfers.find((t) => t.id === transferId);
          if (current) {
            void upsertTransfer({ ...current, checkpoint, updatedAt: new Date().toISOString() });
          }
        },
      });

      if (controller.signal.aborted) {
        throw new Error('UPLOAD_CANCELLED');
      }
      activeAbortControllers.delete(transferId);

      if ((isImage || isVideo) && fileSize <= 25 * 1024 * 1024) {
        try {
          const cachedPath = await getCachedFilePath(fileId, fileName);
          await LegacyFileSystem.copyAsync({ from: fileUri, to: cachedPath });
        } catch {
          // Non-fatal LRU seed
        }
      }

      await upsertFile({
        id: fileId,
        folderId,
        fileName,
        mimeType,
        fileSize,
        telegramMessageId: res.telegramMessageId,
        telegramChannelId: channel.channelId,
        checksum: res.checksum,
        thumbnailPath: thumbMeta.localThumbUri,
        uploadedAt: res.uploadedAt,
        updatedAt: res.uploadedAt,
        capturedAt,
        sourceModifiedAt,
        temporaryHold: false,
        sourceType: 'app',
        mediaKind: isImage ? 'photo' : 'document',
        syncStatus: 'synced',
      });

      // Show the file immediately from memory (no full database re-read + decrypt per upload).
      const uploadedRecord: VaultFile = {
        id: fileId,
        folder_id: folderId,
        file_name: fileName,
        mime_type: mimeType,
        file_size: fileSize,
        telegram_message_id: res.telegramMessageId,
        telegram_channel_id: channel.channelId,
        checksum: res.checksum,
        thumbnail_path: thumbMeta.localThumbUri,
        uploaded_at: res.uploadedAt,
        updated_at: res.uploadedAt,
        captured_at: capturedAt,
        deleted_at: null,
        sync_status: 'synced',
        cacheControl: '',
        customMetadata: {},
        temporaryHold: false,
        sourceType: 'app',
        mediaKind: isImage ? 'photo' : 'document',
      };

      const completedJob: TransferJob = {
        ...(get().transfers.find((t) => t.id === transferId) || initialJob),
        progress: 100,
        speedBytesPerSec: 0,
        status: 'completed',
        updatedAt: new Date().toISOString(),
      };
      await upsertTransfer(completedJob);

      uploadBatchCoordinator.markCompleted(transferId, false);
      if (manageOwnBatch) {
        uploadBatchCoordinator.finishBatch();
      }
      set((state) => ({
        files: mergeFilesIntoList(state.files, [uploadedRecord]),
        transfers: state.transfers.map((t) => (t.id === transferId ? completedJob : t)),
        uploadNotice: `Uploaded "${fileName}" to ${channel.title}.`,
      }));
      void getCacheStats()
        .then((cacheStats) => set({ cacheStats }))
        .catch(() => undefined);
      scheduleIdlePrune(get);
    } catch (err) {
      activeAbortControllers.delete(transferId);
      const isCancelled =
        controller.signal.aborted ||
        (err instanceof Error && err.message === 'UPLOAD_CANCELLED');
      const chErr = classifyChannelError(err);
      const errMsg = chErr.fatal
        ? chErr.message
        : (err as { message?: string })?.message || 'Upload failed.';
      uploadBatchCoordinator.markFailed(transferId, isCancelled ? 'Cancelled' : errMsg);
      if (manageOwnBatch) {
        uploadBatchCoordinator.finishBatch();
      }
      const current = get().transfers.find((t) => t.id === transferId) || initialJob;
      const failedOrCancelled: TransferJob = {
        ...current,
        status: isCancelled ? 'cancelled' : 'failed',
        errorMessage: isCancelled ? null : errMsg,
        speedBytesPerSec: 0,
        updatedAt: new Date().toISOString(),
      };
      await upsertTransfer(failedOrCancelled);
      set((state) => ({
        transfers: state.transfers.map((t) =>
          t.id === transferId ? failedOrCancelled : t
        ),
      }));
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
      }
    }
  },

  enqueueUploads: async ({ channel, assets, folderId = 'root' }) => {
    if (assets.length === 0) return 0;
    const channelCheck = await verifyChannelAccess(channel);
    if (!channelCheck.accessible || !channelCheck.canPost) {
      await get().handleChannelDisconnected(channelCheck.status, channelCheck.message, true);
      return 0;
    }

    const now = new Date().toISOString();
    const targetFolderName =
      get().folders.find((f) => f.id === folderId)?.name || 'My Cloud';

    // 1. Everything shows up as "queued" immediately.
    const jobs: TransferJob[] = assets.map((asset, i) => ({
      id: `tx_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      fileId: `fil_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      fileName: asset.name,
      fileSize: asset.size,
      mimeType: asset.mimeType,
      folderId,
      localUri: asset.uri,
      progress: 0,
      speedBytesPerSec: 0,
      status: 'queued',
      errorMessage: null,
      checkpoint: null,
      createdAt: now,
      updatedAt: now,
    }));
    set((state) => ({ uploadNotice: null, transfers: [...jobs, ...state.transfers] }));
    await Promise.all(jobs.map((job) => upsertTransfer(job)));

    // 2. Register consolidated upload batch (single or multi-file) for unified notification & UI sync.
    void requestTransferNotificationPermission().catch(() => false);
    const guard = await evaluatePowerGuard(true);
    uploadBatchCoordinator.setPace(guard.paceLabel);
    uploadBatchCoordinator.startBatch({
      batchId: `manual_${Date.now()}`,
      kind: jobs.length === 1 ? 'single' : 'multiple',
      folderName: targetFolderName,
      items: jobs.map((job) => ({
        key: job.id,
        fileName: job.fileName,
        folderName: targetFolderName,
        size: job.fileSize,
      })),
    });

    // 3. Pool size follows battery / charging state.
    const poolSize = Math.max(1, Math.min(guard.maxConcurrentUploads || 1, jobs.length));
    let cursor = 0;

    try {
      const worker = async () => {
        while (cursor < jobs.length) {
          if (!useAuthStore.getState().channel) return;
          const job = jobs[cursor++];
          if (!job) return;
          // The user may have cancelled/dismissed it while it waited in the queue.
          const live = get().transfers.find((t) => t.id === job.id);
          if (!live || live.status !== 'queued') {
            uploadBatchCoordinator.markFailed(job.id, 'Cancelled');
            continue;
          }
          await get().queueAndUploadFile({
            channel,
            fileUri: job.localUri,
            fileName: job.fileName,
            mimeType: job.mimeType,
            fileSize: job.fileSize,
            folderId: job.folderId,
            existingTransferId: job.id,
            partConcurrency: guard.partConcurrency,
          });
        }
      };
      await Promise.all(Array.from({ length: poolSize }, () => worker()));
    } finally {
      uploadBatchCoordinator.finishBatch();
    }
    return jobs.length;
  },

  updateAutoBackupSettings: async (patch) => {
    const current = get().autoBackupConfig;
    const next: AutoBackupConfig = { ...current, ...patch };

    if (next.enabled && !current.enabled) {
      const hasNonMediaFolders = (next.selectedFolders || []).some(
        (f) => f.kind !== 'media_album'
      );
      if (!hasNonMediaFolders) {
        const granted = await requestAutoBackupPermission();
        if (!granted) {
          set({
            syncNotice: 'Media Library permission or custom folder selection is required.',
          });
        }
      }
    }

    await saveAutoBackupConfig(next);
    await syncAutoBackupBackgroundSchedule(next.enabled, next.syncIntervalHours ?? 6);
    set({ autoBackupConfig: next });
    return true;
  },

  runAutoBackupNow: async (channel, selectedFoldersOverride) => {
    if (get().autoBackupRunning) return;
    const currentConfig = get().autoBackupConfig;
    const effectiveConfig: AutoBackupConfig = selectedFoldersOverride
      ? {
          ...currentConfig,
          selectedFolders: selectedFoldersOverride,
          selectedAlbums: selectedFoldersOverride
            .filter((f) => f.kind === 'media_album')
            .map((f) => f.id),
        }
      : currentConfig;

    if (
      (!effectiveConfig.selectedFolders || effectiveConfig.selectedFolders.length === 0) &&
      (!effectiveConfig.selectedAlbums || effectiveConfig.selectedAlbums.length === 0)
    ) {
      set({
        uploadNotice: 'Select at least one phone folder in the scanner before starting backup.',
      });
      return;
    }

    set({
      autoBackupRunning: true,
      autoBackupStatus: 'Scanning selected phone folders...',
      uploadNotice: null,
    });

    try {
      await requestTransferNotificationPermission().catch(() => false);
      const res = await runAutoBackupBatch({
        channel,
        config: effectiveConfig,
        maxAssetsPerRun: 75,
        onAssetProgress: ({ fileName, folderName, index, total }) => {
          set({
            autoBackupStatus: `Backing up ${fileName} (${index}/${total}) → ${folderName}`,
          });
        },
        // The destination folder is created first and appears in the app right away.
        onFolderReady: () => {
          void listActiveFolders().then((folders) => set({ folders }));
        },
        // Each file appears inside its folder the moment it finishes uploading.
        onFileUploaded: (file) => queueFileInsert(file, set),
      });

      flushPendingInserts(set);
      if (res.fatalChannelVerification) {
        await get().handleChannelDisconnected(
          res.fatalChannelVerification.status,
          res.fatalChannelVerification.message,
          true
        );
        return;
      }

      const [folders, files] = await Promise.all([
        listActiveFolders(),
        listActiveFiles(channel.channelId),
      ]);
      const notice = res.deferredReason
        ? res.deferredReason
        : res.uploadedCount > 0 && res.failedCount > 0
        ? `Backed up ${res.uploadedCount} item(s), ${res.failedCount} failed. Tap Retry Failed below.`
        : res.uploadedCount > 0
        ? `Backed up ${res.uploadedCount} new item(s) into mirrored Telegram folders.`
        : res.failedCount > 0
        ? `${res.failedCount} item(s) failed to upload. Tap Retry Failed below.`
        : res.folderStats.some((s) => s.permissionMissing)
        ? 'Some folders need permission re-granting in Folder Scanner.'
        : 'Selected folders are already up to date.';

      set({
        folders,
        files,
        autoBackupConfig: res.updatedConfig,
        folderBackupStats: res.folderStats,
        failedBackupItems: res.failedItems,
        autoBackupRunning: false,
        autoBackupStatus: null,
        uploadNotice: notice,
      });
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Folder backup scan failed.';
      const failedItems = await listFailedBackupItems().catch(() => get().failedBackupItems);
      set({
        autoBackupRunning: false,
        autoBackupStatus: null,
        failedBackupItems: failedItems,
        uploadNotice: msg,
      });
    }
  },

  retryFailedBackups: async (channel) => {
    if (get().retryingFailedBackups || get().autoBackupRunning) {
      set({
        uploadNotice: 'Finish or pause the active backup before retrying failed items.',
      });
      return;
    }
    set({
      retryingFailedBackups: true,
      autoBackupRunning: true,
      autoBackupStatus: 'Retrying failed backup items...',
      uploadNotice: null,
    });

    try {
      await requestTransferNotificationPermission().catch(() => false);
      const res = await retryFailedBackupItems({
        channel,
        config: get().autoBackupConfig,
        onAssetProgress: ({ fileName, folderName, index, total }) => {
          set({
            autoBackupStatus: `Retrying ${fileName} (${index}/${total}) → ${folderName}`,
          });
        },
        onFolderReady: () => {
          void listActiveFolders().then((folders) => set({ folders }));
        },
        onFileUploaded: (file) => queueFileInsert(file, set),
      });
      flushPendingInserts(set);
      if (res.fatalChannelVerification) {
        await get().handleChannelDisconnected(
          res.fatalChannelVerification.status,
          res.fatalChannelVerification.message,
          true
        );
        return;
      }

      const [folders, files] = await Promise.all([
        listActiveFolders(),
        listActiveFiles(channel.channelId),
      ]);
      const notice = res.deferredReason
        ? res.deferredReason
        : res.remainingFailedItems.length === 0
        ? `Recovered and backed up ${res.uploadedCount} previously failed file(s).`
        : `Retried: ${res.uploadedCount} uploaded · ${res.remainingFailedItems.length} still failed.`;

      set({
        folders,
        files,
        autoBackupConfig: res.updatedConfig,
        folderBackupStats: res.folderStats,
        failedBackupItems: res.remainingFailedItems,
        retryingFailedBackups: false,
        autoBackupRunning: false,
        autoBackupStatus: null,
        uploadNotice: notice,
      });
    } catch (err) {
      const chErr = classifyChannelError(err);
      if (chErr.fatal) {
        await get().handleChannelDisconnected(chErr.status, chErr.message, true);
        return;
      }
      const msg = (err as { message?: string })?.message || 'Retry failed.';
      const failedItems = await listFailedBackupItems().catch(() => get().failedBackupItems);
      set({
        retryingFailedBackups: false,
        autoBackupRunning: false,
        autoBackupStatus: null,
        failedBackupItems: failedItems,
        uploadNotice: msg,
      });
    }
  },

  clearFailedBackups: async (folderId) => {
    await clearFailedBackupItems(folderId);
    const remaining = await listFailedBackupItems();
    const updatedStats = get().folderBackupStats.map((st) =>
      !folderId || st.folderId === folderId
        ? { ...st, failedCount: 0, lastError: null }
        : st
    );
    const updatedConfig = { ...get().autoBackupConfig, lastFolderStats: updatedStats };
    await saveAutoBackupConfig(updatedConfig);
    set({
      failedBackupItems: remaining,
      folderBackupStats: updatedStats,
      autoBackupConfig: updatedConfig,
    });
  },

  refreshBackupHealth: async () => {
    const [failedBackupItems, autoBackupConfig] = await Promise.all([
      listFailedBackupItems(),
      getAutoBackupConfig(),
    ]);
    set({
      failedBackupItems,
      autoBackupConfig,
      folderBackupStats: autoBackupConfig.lastFolderStats || [],
    });
  },

  ensureFileThumbnail: async (channel, file) => {
    if (file.thumbnail_path) return file.thumbnail_path;
    const existing = await getExistingThumbnailUri(file.id);
    if (existing) {
      await updateFileThumbnailPath(file.id, existing);
      set((state) => ({
        files: state.files.map((f) => (f.id === file.id ? { ...f, thumbnail_path: existing } : f)),
      }));
      return existing;
    }

    const kind = classifyMimeType(file.mime_type, file.file_name);
    if (kind !== 'image' && kind !== 'video' && kind !== 'document') return null;

    try {
      const cloudThumb = await queueThumbnailFetch({
        channel,
        telegramMessageId: file.telegram_message_id,
        fileId: file.id,
      });

      if (cloudThumb) {
        await updateFileThumbnailPath(file.id, cloudThumb);
        set((state) => ({
          files: state.files.map((f) =>
            f.id === file.id ? { ...f, thumbnail_path: cloudThumb } : f
          ),
        }));
        return cloudThumb;
      }
    } catch {
      // safe fallback
    }
    return null;
  },

  batchPrefetchThumbnails: async (channel, targetFiles) => {
    const candidates = targetFiles.filter((f) => {
      if (
        f.thumbnail_path ||
        attemptedThumbFileIds.has(f.id) ||
        !f.telegram_message_id ||
        f.telegram_message_id <= 0
      ) {
        return false;
      }
      const kind = classifyMimeType(f.mime_type, f.file_name);
      return kind === 'image' || kind === 'video' || kind === 'document';
    });
    if (candidates.length === 0) return;

    const batch = candidates.slice(0, 50);
    const resolvedMap = await preloadThumbnailsBatch(
      channel,
      batch.map((f) => ({
        fileId: f.id,
        telegramMessageId: f.telegram_message_id,
      }))
    );
    for (const item of batch) {
      attemptedThumbFileIds.add(item.id);
    }

    const entries = Object.entries(resolvedMap);
    if (entries.length === 0) return;

    await Promise.all(entries.map(([fileId, path]) => updateFileThumbnailPath(fileId, path)));
    set((state) => ({
      files: state.files.map((f) =>
        resolvedMap[f.id] ? { ...f, thumbnail_path: resolvedMap[f.id] ?? null } : f
      ),
    }));
  },

  clearCache: async () => {
    attemptedThumbFileIds.clear();
    await clearLocalCacheOnly();
    const cacheStats = await getCacheStats();
    set({ cacheStats, syncNotice: 'Cleared local LRU preview cache.' });
  },
}));
