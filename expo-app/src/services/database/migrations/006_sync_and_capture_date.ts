export const MIGRATION_006_STATEMENTS: readonly string[] = [
  'ALTER TABLE files ADD COLUMN captured_at TEXT',
  'ALTER TABLE failed_backup_items ADD COLUMN error_code TEXT',
  `CREATE TABLE IF NOT EXISTS tombstones (
    target_id TEXT PRIMARY KEY,
    target_type TEXT NOT NULL,
    telegram_message_id INTEGER,
    channel_id TEXT,
    deleted_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_files_channel_deleted ON files(telegram_channel_id, deleted_at)',
];
