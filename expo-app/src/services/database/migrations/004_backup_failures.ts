export const MIGRATION_004_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS failed_backup_items (
    dedup_key TEXT PRIMARY KEY NOT NULL,
    folder_id TEXT NOT NULL,
    folder_name TEXT NOT NULL,
    folder_kind TEXT NOT NULL,
    source_uri TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    media_type_hint TEXT NOT NULL,
    error_reason TEXT NOT NULL,
    retryable INTEGER NOT NULL DEFAULT 1,
    failed_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_failed_backup_time ON failed_backup_items(failed_at DESC)',
];
