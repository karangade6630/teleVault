export const SECURE_KEYS = {
  TELEGRAM_SESSION: 'televault.telegram.session',
  TELEGRAM_API_ID: 'televault.telegram.api_id',
  LOCAL_VAULT_KEY: 'televault.local.vault.aes256',
  STORAGE_CHANNEL: 'televault.storage.channel',
  USER_CACHE: 'televault.telegram.user_cache',
  KEYCHAIN_MIGRATED: 'televault.securestore.migrated.v1',
} as const;

export const TELEGRAM_CAPTION_LIMIT = 1024;
export const TELEGRAM_PART_SIZE_BYTES = 512 * 1024; // 512 KiB
export const BIG_FILE_THRESHOLD_BYTES = 10 * 1024 * 1024; // 10 MiB
export const DEFAULT_UPLOAD_CONCURRENCY = 3;
export const DEFAULT_LRU_CACHE_LIMIT_BYTES = 512 * 1024 * 1024; // 512 MiB
export const CAMERA_BACKUP_FOLDER_ID = 'fld_camera_backup';
export const CAMERA_BACKUP_FOLDER_NAME = 'Camera Backup';
