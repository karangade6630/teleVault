import {
  classifyMimeType,
  CustomMetadataMap,
  FileCategory,
  LifecycleRule,
  parseCaptionMetadata,
  SortDirection,
  SortField,
  TELEGRAM_FILE_PART_SIZE_BYTES,
} from './metadata';

export interface VirtualFolder {
  id: string;
  name: string;
  parentId: string | null;
  telegramMessageId: number | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  syncStatus: 'synced' | 'pending' | 'error';
}

export interface CloudFileRecord {
  id: string;
  folderId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  telegramMessageId: number;
  telegramChannelId: string;
  checksum: string;
  thumbnailDataUrl: string | null;
  localCacheKey: string | null;
  uploadedAt: string;
  updatedAt: string;
  deletedAt: string | null;
  syncStatus: 'synced' | 'pending' | 'error';
  cacheControl?: string;
  customMetadata?: CustomMetadataMap;
  temporaryHold?: boolean;
  sourceType?: 'app' | 'telegram_direct';
  mediaKind?: 'document' | 'photo';
}

export interface RemoteTelegramMessage {
  messageId: number;
  channelId: string;
  caption: string;
  date: string;
  hasDocument: boolean;
  hasPhoto?: boolean;
  mediaKind?: 'document' | 'photo';
  documentFileName?: string;
  documentSize?: number;
  photoSizeBytes?: number;
  documentMimeType?: string;
}

export interface TombstoneRecord {
  targetType: 'file' | 'folder';
  targetId: string;
  deletedAt: string;
}

export interface CacheEntryMeta {
  fileId: string;
  sizeBytes: number;
  lastAccessedAt: number;
}

export interface TelegramAccountLimits {
  isPremium: boolean;
  maxFileParts: number;
  partSizeBytes: number;
  maxUploadBytes: number;
  disclaimer: string;
}

export function computeAccountUploadLimits(params: {
  isPremium: boolean;
  configUploadMaxFileparts?: number;
}): TelegramAccountLimits {
  const fallbackParts = params.isPremium ? 8000 : 4000;
  const maxFileParts =
    params.configUploadMaxFileparts && params.configUploadMaxFileparts > 0
      ? params.configUploadMaxFileparts
      : fallbackParts;

  return {
    isPremium: params.isPremium,
    maxFileParts,
    partSizeBytes: TELEGRAM_FILE_PART_SIZE_BYTES,
    maxUploadBytes: maxFileParts * TELEGRAM_FILE_PART_SIZE_BYTES,
    disclaimer:
      'Limit fetched from Telegram account configuration. Telegram servers may enforce temporary rate limits or DC restrictions.',
  };
}

export function buildDirectTelegramFileId(channelId: string, messageId: number): string {
  return `tg_${channelId}_${messageId}`;
}

function inferExtensionFromMime(mimeType: string): string {
  const m = mimeType.toLowerCase();
  if (m === 'image/jpeg' || m === 'image/jpg') return 'jpg';
  if (m === 'image/png') return 'png';
  if (m === 'image/webp') return 'webp';
  if (m === 'image/gif') return 'gif';
  if (m === 'video/mp4') return 'mp4';
  if (m === 'video/quicktime') return 'mov';
  if (m === 'video/webm') return 'webm';
  if (m === 'audio/mpeg') return 'mp3';
  if (m === 'audio/ogg') return 'ogg';
  if (m === 'audio/mp4' || m === 'audio/m4a') return 'm4a';
  if (m === 'application/pdf') return 'pdf';
  if (m === 'application/zip') return 'zip';
  if (m === 'text/plain') return 'txt';
  const slashIdx = m.indexOf('/');
  if (slashIdx !== -1) {
    const sub = m.slice(slashIdx + 1).replace(/[^a-z0-9]/g, '');
    if (sub && sub.length <= 6) return sub;
  }
  return 'bin';
}

export function deriveDirectFileMetadata(msg: RemoteTelegramMessage): CloudFileRecord {
  const mediaKind: 'document' | 'photo' = msg.mediaKind ?? (msg.hasPhoto ? 'photo' : 'document');
  const mimeType =
    mediaKind === 'photo'
      ? 'image/jpeg'
      : msg.documentMimeType || 'application/octet-stream';
  const cleanDocName = msg.documentFileName?.trim();
  const rawCaption = msg.caption?.trim();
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
    id: buildDirectTelegramFileId(msg.channelId, msg.messageId),
    folderId: 'root',
    fileName,
    mimeType,
    fileSize,
    telegramMessageId: msg.messageId,
    telegramChannelId: msg.channelId,
    checksum: `tg-msg-${msg.messageId}`,
    thumbnailDataUrl: null,
    localCacheKey: null,
    uploadedAt: msg.date,
    updatedAt: msg.date,
    deletedAt: null,
    syncStatus: 'synced',
    temporaryHold: false,
    sourceType: 'telegram_direct',
    mediaKind,
    customMetadata: rawCaption ? { telegramCaption: rawCaption.slice(0, 120) } : undefined,
  };
}

export function applyDeletedTelegramMessageIds(params: {
  files: CloudFileRecord[];
  tombstones: TombstoneRecord[];
  deletedMessageIds: number[];
}): {
  files: CloudFileRecord[];
  tombstones: TombstoneRecord[];
  removedFileIds: string[];
  removedCount: number;
} {
  const deletedSet = new Set(
    params.deletedMessageIds.filter((id) => Number.isFinite(id) && id > 0)
  );
  if (deletedSet.size === 0) {
    return {
      files: params.files,
      tombstones: params.tombstones,
      removedFileIds: [],
      removedCount: 0,
    };
  }

  const removedFileIds: string[] = [];
  const nextFiles = params.files.filter((file) => {
    if (deletedSet.has(file.telegramMessageId)) {
      removedFileIds.push(file.id);
      return false;
    }
    return true;
  });

  if (removedFileIds.length === 0) {
    return {
      files: params.files,
      tombstones: params.tombstones,
      removedFileIds: [],
      removedCount: 0,
    };
  }

  const removedIdSet = new Set(removedFileIds);
  const nextTombstones = params.tombstones.filter(
    (t) => !(t.targetType === 'file' && removedIdSet.has(t.targetId))
  );

  return {
    files: nextFiles,
    tombstones: nextTombstones,
    removedFileIds,
    removedCount: removedFileIds.length,
  };
}

export function reconcileChannelSync(params: {
  localFolders: VirtualFolder[];
  localFiles: CloudFileRecord[];
  localTombstones: TombstoneRecord[];
  remoteMessages: RemoteTelegramMessage[];
  lastSyncedMessageId: number;
}): {
  folders: VirtualFolder[];
  files: CloudFileRecord[];
  tombstones: TombstoneRecord[];
  highestMessageId: number;
  addedFilesCount: number;
  addedFoldersCount: number;
  appliedTombstonesCount: number;
} {
  const folderMap = new Map<string, VirtualFolder>(
    params.localFolders.map((f) => [f.id, { ...f }])
  );
  const fileMap = new Map<string, CloudFileRecord>(
    params.localFiles.map((f) => [f.id, { ...f }])
  );
  const tombstoneMap = new Map<string, TombstoneRecord>(
    params.localTombstones.map((t) => [`${t.targetType}:${t.targetId}`, { ...t }])
  );

  let highestMessageId = params.lastSyncedMessageId;
  let addedFilesCount = 0;
  let addedFoldersCount = 0;
  let appliedTombstonesCount = 0;

  // Sort ascending so replay is deterministic
  const sortedMessages = [...params.remoteMessages].sort((a, b) => a.messageId - b.messageId);

  // Pass 1: Reconcile tombstones and restore events chronologically
  for (const msg of sortedMessages) {
    if (msg.messageId > highestMessageId) {
      highestMessageId = msg.messageId;
    }
    const payload = parseCaptionMetadata(msg.caption);
    if (!payload) continue;

    if (payload.type === 'tombstone') {
      const key = `${payload.targetType}:${payload.targetId}`;
      const existing = tombstoneMap.get(key);
      if (!existing || existing.deletedAt < payload.deletedAt) {
        tombstoneMap.set(key, {
          targetType: payload.targetType,
          targetId: payload.targetId,
          deletedAt: payload.deletedAt,
        });
        appliedTombstonesCount++;
      }
    } else if (payload.type === 'restore') {
      const key = `${payload.targetType}:${payload.targetId}`;
      const existing = tombstoneMap.get(key);
      if (existing && payload.restoredAt > existing.deletedAt) {
        tombstoneMap.delete(key);
      }
      if (payload.targetType === 'file') {
        const file = fileMap.get(payload.targetId);
        if (file && (!existing || payload.restoredAt > existing.deletedAt)) {
          file.deletedAt = null;
          file.updatedAt = payload.restoredAt;
          file.syncStatus = 'synced';
        }
      } else {
        const fld = folderMap.get(payload.targetId);
        if (fld && (!existing || payload.restoredAt > existing.deletedAt)) {
          fld.deletedAt = null;
          fld.updatedAt = payload.restoredAt;
          fld.syncStatus = 'synced';
        }
      }
    }
  }

  // Pass 2: Apply folders, files, direct Telegram uploads, and GCS object_meta updates
  for (const msg of sortedMessages) {
    const payload = parseCaptionMetadata(msg.caption);
    if (!payload) {
      if (msg.hasDocument || msg.hasPhoto) {
        const directFile = deriveDirectFileMetadata(msg);
        const tomb = tombstoneMap.get(`file:${directFile.id}`);
        if (tomb && tomb.deletedAt >= directFile.updatedAt) {
          const existing = fileMap.get(directFile.id);
          if (existing) {
            existing.deletedAt = tomb.deletedAt;
            existing.syncStatus = 'synced';
          }
          continue;
        }
        if (!fileMap.has(directFile.id)) {
          fileMap.set(directFile.id, directFile);
          addedFilesCount++;
        }
      }
      continue;
    }

    if (payload.type === 'folder') {
      const tomb = tombstoneMap.get(`folder:${payload.folderId}`);
      if (tomb && tomb.deletedAt >= payload.updatedAt) {
        const existing = folderMap.get(payload.folderId);
        if (existing) {
          existing.deletedAt = tomb.deletedAt;
          existing.syncStatus = 'synced';
        }
        continue;
      }

      const existing = folderMap.get(payload.folderId);
      if (!existing) {
        folderMap.set(payload.folderId, {
          id: payload.folderId,
          name: payload.name,
          parentId: payload.parentId,
          telegramMessageId: msg.messageId,
          createdAt: payload.createdAt,
          updatedAt: payload.updatedAt,
          deletedAt: null,
          syncStatus: 'synced',
        });
        addedFoldersCount++;
      } else if (payload.updatedAt > existing.updatedAt) {
        folderMap.set(payload.folderId, {
          ...existing,
          name: payload.name,
          parentId: payload.parentId,
          telegramMessageId: msg.messageId,
          updatedAt: payload.updatedAt,
          deletedAt: null,
          syncStatus: 'synced',
        });
      }
    }

    if (payload.type === 'file') {
      const fileUpdated = payload.updatedAt ?? payload.uploadedAt;
      const tomb = tombstoneMap.get(`file:${payload.fileId}`);
      if (tomb && tomb.deletedAt >= fileUpdated) {
        const existing = fileMap.get(payload.fileId);
        if (existing) {
          existing.deletedAt = tomb.deletedAt;
          existing.syncStatus = 'synced';
        }
        continue;
      }

      const existing = fileMap.get(payload.fileId);
      if (!existing) {
        fileMap.set(payload.fileId, {
          id: payload.fileId,
          folderId: payload.folderId,
          fileName: payload.fileName,
          mimeType: payload.mimeType,
          fileSize: payload.fileSize,
          telegramMessageId: msg.messageId,
          telegramChannelId: msg.channelId,
          checksum: payload.checksum,
          thumbnailDataUrl: null,
          localCacheKey: null,
          uploadedAt: payload.uploadedAt,
          updatedAt: fileUpdated,
          deletedAt: null,
          syncStatus: 'synced',
          cacheControl: payload.cacheControl,
          customMetadata: payload.customMetadata,
          temporaryHold: payload.temporaryHold ?? false,
          sourceType: payload.fileId.startsWith('tg_') ? 'telegram_direct' : 'app',
          mediaKind: msg.hasPhoto ? 'photo' : 'document',
        });
        addedFilesCount++;
      } else if (fileUpdated > existing.updatedAt) {
        fileMap.set(payload.fileId, {
          ...existing,
          folderId: payload.folderId,
          fileName: payload.fileName,
          mimeType: payload.mimeType,
          fileSize: payload.fileSize,
          telegramMessageId:
            msg.hasDocument || msg.hasPhoto ? msg.messageId : existing.telegramMessageId,
          updatedAt: fileUpdated,
          deletedAt: null,
          syncStatus: 'synced',
          cacheControl: payload.cacheControl ?? existing.cacheControl,
          customMetadata: payload.customMetadata ?? existing.customMetadata,
          temporaryHold: payload.temporaryHold ?? existing.temporaryHold ?? false,
          sourceType: existing.sourceType ?? (payload.fileId.startsWith('tg_') ? 'telegram_direct' : 'app'),
          mediaKind: existing.mediaKind ?? (msg.hasPhoto ? 'photo' : 'document'),
        });
      }
    }

    if (payload.type === 'object_meta') {
      const existing = fileMap.get(payload.fileId);
      if (existing && payload.updatedAt > existing.updatedAt) {
        fileMap.set(payload.fileId, {
          ...existing,
          mimeType: payload.mimeType ?? existing.mimeType,
          cacheControl: payload.cacheControl !== undefined ? payload.cacheControl : existing.cacheControl,
          customMetadata:
            payload.customMetadata !== undefined ? payload.customMetadata : existing.customMetadata,
          temporaryHold:
            payload.temporaryHold !== undefined ? payload.temporaryHold : existing.temporaryHold,
          updatedAt: payload.updatedAt,
          syncStatus: 'synced',
        });
      }
    }
  }

  // Pass 3: Enforce surviving tombstones
  for (const tomb of tombstoneMap.values()) {
    if (tomb.targetType === 'file') {
      const f = fileMap.get(tomb.targetId);
      if (f && (!f.deletedAt || tomb.deletedAt >= f.updatedAt)) {
        f.deletedAt = tomb.deletedAt;
        f.syncStatus = 'synced';
      }
    } else {
      const fld = folderMap.get(tomb.targetId);
      if (fld && (!fld.deletedAt || tomb.deletedAt >= fld.updatedAt)) {
        fld.deletedAt = tomb.deletedAt;
        fld.syncStatus = 'synced';
      }
    }
  }

  return {
    folders: Array.from(folderMap.values()),
    files: Array.from(fileMap.values()),
    tombstones: Array.from(tombstoneMap.values()),
    highestMessageId,
    addedFilesCount,
    addedFoldersCount,
    appliedTombstonesCount,
  };
}

export function planLruCacheEviction(
  entries: CacheEntryMeta[],
  maxBudgetBytes: number
): { keepIds: string[]; evictIds: string[]; freedBytes: number } {
  const sorted = [...entries].sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
  let used = 0;
  const keepIds: string[] = [];
  const evictIds: string[] = [];
  let freedBytes = 0;

  for (const entry of sorted) {
    if (used + entry.sizeBytes <= maxBudgetBytes) {
      used += entry.sizeBytes;
      keepIds.push(entry.fileId);
    } else {
      evictIds.push(entry.fileId);
      freedBytes += entry.sizeBytes;
    }
  }

  return { keepIds, evictIds, freedBytes };
}

export function buildFolderPathMap(folders: VirtualFolder[]): Map<string, string> {
  const byId = new Map(folders.filter((f) => !f.deletedAt).map((f) => [f.id, f]));
  const result = new Map<string, string>();
  result.set('root', '/');

  for (const folder of byId.values()) {
    const parts: string[] = [];
    const visited = new Set<string>();
    let cursor: string | null = folder.id;
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const node = byId.get(cursor);
      if (!node) break;
      parts.unshift(node.name);
      cursor = node.parentId;
    }
    result.set(folder.id, parts.length > 0 ? `${parts.join('/')}/` : '/');
  }
  return result;
}

export function getObjectPrefixPath(
  file: Pick<CloudFileRecord, 'folderId'>,
  folderPathMap: Map<string, string>
): string {
  if (!file.folderId || file.folderId === 'root') return '/';
  return folderPathMap.get(file.folderId) ?? '/';
}

export function filterAndSortFiles(
  files: CloudFileRecord[],
  options: {
    folderId?: string | null;
    query?: string;
    category?: FileCategory;
    sortField?: SortField;
    sortDirection?: SortDirection;
    includeDeleted?: boolean;
    onlyDeleted?: boolean;
    prefixFilter?: string;
    suffixFilter?: string;
    holdOnly?: boolean;
    folderPathMap?: Map<string, string>;
  }
): CloudFileRecord[] {
  const query = (options.query ?? '').trim().toLowerCase();
  const prefix = (options.prefixFilter ?? '').trim().toLowerCase();
  const suffix = (options.suffixFilter ?? '').trim().toLowerCase();
  const category = options.category ?? 'all';
  const sortField = options.sortField ?? 'date';
  const sortDirection = options.sortDirection ?? 'desc';

  const filtered = files.filter((file) => {
    const isDeleted = Boolean(file.deletedAt);
    if (options.onlyDeleted) {
      if (!isDeleted) return false;
    } else if (!options.includeDeleted && isDeleted) {
      return false;
    }

    if (options.folderId !== undefined && options.folderId !== null && file.folderId !== options.folderId) {
      return false;
    }
    if (options.holdOnly && !file.temporaryHold) {
      return false;
    }
    if (category !== 'all' && classifyMimeType(file.mimeType, file.fileName) !== category) {
      return false;
    }
    if (prefix) {
      const pathStr = options.folderPathMap
        ? `${getObjectPrefixPath(file, options.folderPathMap)}${file.fileName}`.toLowerCase()
        : file.fileName.toLowerCase();
      const folderOnly = options.folderPathMap
        ? getObjectPrefixPath(file, options.folderPathMap).toLowerCase()
        : '';
      if (!file.fileName.toLowerCase().startsWith(prefix) && !folderOnly.includes(prefix) && !pathStr.startsWith(prefix)) {
        return false;
      }
    }
    if (suffix && !file.fileName.toLowerCase().endsWith(suffix)) {
      return false;
    }
    if (query) {
      const metaValues = file.customMetadata
        ? Object.entries(file.customMetadata)
            .map(([k, v]) => `${k}:${v}`)
            .join(' ')
            .toLowerCase()
        : '';
      if (
        !file.fileName.toLowerCase().includes(query) &&
        !file.mimeType.toLowerCase().includes(query) &&
        !metaValues.includes(query)
      ) {
        return false;
      }
    }
    return true;
  });

  const multiplier = sortDirection === 'asc' ? 1 : -1;
  return filtered.sort((a, b) => {
    if (sortField === 'name') {
      return a.fileName.localeCompare(b.fileName) * multiplier;
    }
    if (sortField === 'size') {
      return (a.fileSize - b.fileSize) * multiplier;
    }
    if (sortField === 'type') {
      return a.mimeType.localeCompare(b.mimeType) * multiplier;
    }
    if (sortField === 'generation') {
      return (a.telegramMessageId - b.telegramMessageId) * multiplier;
    }
    if (sortField === 'hold') {
      return ((a.temporaryHold ? 1 : 0) - (b.temporaryHold ? 1 : 0)) * multiplier;
    }
    return (new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime()) * multiplier;
  });
}

export function buildFolderBreadcrumbs(
  folders: VirtualFolder[],
  currentFolderId: string | null
): VirtualFolder[] {
  if (!currentFolderId) return [];
  const byId = new Map(folders.filter((f) => !f.deletedAt).map((f) => [f.id, f]));
  const chain: VirtualFolder[] = [];
  const visited = new Set<string>();
  let cursor: string | null = currentFolderId;

  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const node = byId.get(cursor);
    if (!node) break;
    chain.unshift(node);
    cursor = node.parentId;
  }
  return chain;
}

export function evaluateLifecycleRules(
  files: CloudFileRecord[],
  rules: LifecycleRule[],
  nowMs = Date.now()
): { eligibleFileIds: string[]; skippedHeldIds: string[] } {
  const activeRules = rules.filter((r) => r.enabled && r.expireAfterDays > 0);
  if (activeRules.length === 0) {
    return { eligibleFileIds: [], skippedHeldIds: [] };
  }

  const eligibleFileIds: string[] = [];
  const skippedHeldIds: string[] = [];

  for (const file of files) {
    if (file.deletedAt) continue;
    const uploadedMs = new Date(file.uploadedAt).getTime();
    if (!Number.isFinite(uploadedMs)) continue;
    const ageDays = (nowMs - uploadedMs) / (1000 * 60 * 60 * 24);

    const matchingRule = activeRules.find(
      (rule) =>
        (rule.folderId === 'all' || rule.folderId === file.folderId) &&
        ageDays >= rule.expireAfterDays
    );
    if (!matchingRule) continue;

    if (file.temporaryHold) {
      skippedHeldIds.push(file.id);
    } else {
      eligibleFileIds.push(file.id);
    }
  }

  return { eligibleFileIds, skippedHeldIds };
}

export const DEFAULT_LOCAL_METADATA_LIMIT = 50;
export const MIN_LOCAL_METADATA_LIMIT = 5;
export const MAX_LOCAL_METADATA_LIMIT = 5000;

export function sanitizeLocalMetadataLimit(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_LOCAL_METADATA_LIMIT;
  const rounded = Math.floor(raw);
  return Math.max(MIN_LOCAL_METADATA_LIMIT, Math.min(MAX_LOCAL_METADATA_LIMIT, rounded));
}

export function pruneLocalFileMetadata(
  files: CloudFileRecord[],
  limit: number
): {
  keptFiles: CloudFileRecord[];
  prunedIds: string[];
  prunedCount: number;
  oldestKeptMessageId: number | null;
} {
  const safeLimit = sanitizeLocalMetadataLimit(limit);
  const active = files.filter((f) => !f.deletedAt);
  const deleted = files.filter((f) => Boolean(f.deletedAt));

  if (active.length <= safeLimit) {
    const minMsgId = active.reduce<number | null>(
      (min, f) => (min === null || f.telegramMessageId < min ? f.telegramMessageId : min),
      null
    );
    return {
      keptFiles: files,
      prunedIds: [],
      prunedCount: 0,
      oldestKeptMessageId: minMsgId,
    };
  }

  const sortedNewestFirst = [...active].sort((a, b) => {
    const timeDiff = new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return b.telegramMessageId - a.telegramMessageId;
  });

  const keptActive = sortedNewestFirst.slice(0, safeLimit);
  const prunedActive = sortedNewestFirst.slice(safeLimit);

  const oldestKeptMessageId = keptActive.reduce<number | null>(
    (min, f) => (min === null || f.telegramMessageId < min ? f.telegramMessageId : min),
    null
  );

  return {
    keptFiles: [...keptActive, ...deleted],
    prunedIds: prunedActive.map((f) => f.id),
    prunedCount: prunedActive.length,
    oldestKeptMessageId,
  };
}
