export type ThemeMode = 'system' | 'light' | 'dark';

export type MediaCategory = 'all' | 'image' | 'video' | 'document' | 'audio';

export type FileCategoryFilter = MediaCategory | 'pdf';

export interface FolderTypeFilters {
  photos: boolean;
  videos: boolean;
  pdfs: boolean;
  docs: boolean;
  audio: boolean;
  other: boolean;
}

export type AuthStatus =
  | 'booting'
  | 'unauthenticated'
  | 'otp_pending'
  | '2fa_required'
  | 'authenticated';

export interface TelegramUser {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  phone: string;
  isPremium: boolean;
}

export interface StorageChannel {
  channelId: string;
  accessHash: string;
  title: string;
  isPrivate: boolean;
}

export type CustomMetadataMap = Record<string, string>;

export interface VaultFolder {
  id: string;
  name: string;
  parent_id: string | null;
  telegram_message_id: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  sync_status: string;
}

export interface FolderUpsertInput {
  id: string;
  name: string;
  parentId: string | null;
  telegramMessageId?: number | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  syncStatus?: string;
}

export type DateGroupingSource = 'photo_date' | 'upload_date';

export type ChannelConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'missing_or_deleted'
  | 'permission_denied'
  | 'offline_unverified';

export interface ChannelVerificationResult {
  accessible: boolean;
  canPost: boolean;
  canDelete: boolean;
  title: string;
  pts: number;
  status: ChannelConnectionStatus;
  reasonCode?: string;
  message?: string;
}

export type BackupErrorCode =
  | 'PERMISSION_REVOKED'
  | 'FILE_MISSING'
  | 'WAITING_FOR_CHANNEL'
  | 'EMPTY_FILE'
  | 'NETWORK_ERROR'
  | 'TELEGRAM_ERROR'
  | 'UNKNOWN';

export interface VaultFile {
  id: string;
  folder_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  telegram_message_id: number;
  telegram_channel_id: string;
  checksum: string;
  thumbnail_path: string | null;
  uploaded_at: string;
  updated_at: string;
  captured_at?: string | null;
  deleted_at: string | null;
  sync_status: string;
  cacheControl: string;
  customMetadata: CustomMetadataMap;
  temporaryHold: boolean;
  sourceType: 'app' | 'telegram_direct';
  mediaKind: 'photo' | 'document';
}

export interface FileUpsertInput {
  id: string;
  folderId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  telegramMessageId: number;
  telegramChannelId: string;
  checksum: string;
  thumbnailPath?: string | null;
  uploadedAt: string;
  updatedAt: string;
  capturedAt?: string | null;
  sourceModifiedAt?: string | null;
  deletedAt?: string | null;
  syncStatus?: string;
  cacheControl?: string;
  customMetadata?: CustomMetadataMap;
  temporaryHold?: boolean;
  sourceType?: 'app' | 'telegram_direct';
  mediaKind?: 'photo' | 'document';
}

export type TransferStatus =
  | 'queued'
  | 'active'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface TransferCheckpoint {
  telegramFileId?: string;
  partCompleted: number;
  totalParts: number;
  uploadedBytes: number;
}

export interface TransferJob {
  id: string;
  fileId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  folderId: string;
  localUri: string;
  progress: number;
  speedBytesPerSec: number;
  status: TransferStatus;
  errorMessage: string | null;
  checkpoint: TransferCheckpoint | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccountUploadLimits {
  isPremium: boolean;
  maxFileParts: number;
  partSizeBytes: number;
  maxUploadBytes: number;
}

export interface LifecycleRule {
  id: string;
  folder_id: string;
  folder_name: string;
  action: 'soft_delete';
  expire_after_days: number;
  enabled: number;
  created_at: string;
}

export interface CacheStats {
  itemCount: number;
  totalBytes: number;
  maxBytes: number;
}

export interface PickedCollectionAsset {
  uri: string;
  fileName: string;
  mimeType: string;
  size: number;
  stagedUri?: string | null;
}

export interface BackupFolderSource {
  id: string;
  name: string;
  kind:
    | 'media_album'
    | 'saf_directory'
    | 'ios_files_dir'
    | 'ios_picked_dir'
    | 'picked_collection'
    | 'app_backup_dir';
  assetCount?: number;
  permissionMissing?: boolean;
  lastError?: string | null;
  filters?: FolderTypeFilters;
  pickedAssets?: PickedCollectionAsset[];
}

export interface FolderBackupStats {
  folderId: string;
  folderName: string;
  kind: BackupFolderSource['kind'];
  scannedCount: number;
  uploadedCount: number;
  updatedCount?: number;
  skippedCount: number;
  failedCount: number;
  permissionMissing?: boolean;
  lastError?: string | null;
}

export type UploadBatchKind = 'single' | 'multiple' | 'folder';

export type UploadBatchItemStatus =
  | 'pending'
  | 'uploading'
  | 'completed'
  | 'updated'
  | 'failed';

export interface UploadBatchItem {
  key: string;
  fileName: string;
  folderName: string;
  size: number;
  progress: number;
  status: UploadBatchItemStatus;
  error?: string | null;
}

export interface UploadBatchSummary {
  batchId: string;
  kind: UploadBatchKind;
  folderName: string;
  totalCount: number;
  completedCount: number;
  updatedCount: number;
  uploadingCount: number;
  pendingCount: number;
  failedCount: number;
  overallProgress: number;
  currentFileName: string | null;
  paceLabel: string | null;
  pausedReason: string | null;
  isActive: boolean;
  items: UploadBatchItem[];
}

export interface FailedBackupItem {
  dedupKey: string;
  folderId: string;
  folderName: string;
  folderKind: BackupFolderSource['kind'];
  sourceUri: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  mediaTypeHint: 'photo' | 'video' | 'audio' | 'document';
  errorReason: string;
  errorCode?: BackupErrorCode | null;
  retryable: boolean;
  failedAt: string;
}

export interface AutoBackupConfig {
  enabled: boolean;
  selectedAlbums: string[];
  selectedFolders: BackupFolderSource[];
  includePhotos: boolean;
  includeVideos: boolean;
  includeDocuments: boolean;
  includeAudio: boolean;
  wifiOnly: boolean;
  pauseOnLowBattery?: boolean;
  syncIntervalHours?: number;
  lastBackedUpAt: string | null;
  totalBackedUpCount: number;
  lastBackgroundOutcome?: string | null;
  lastFolderStats?: FolderBackupStats[];
}

export interface NormalizedTelegramError {
  code: string;
  waitSeconds?: number;
  message: string;
}
