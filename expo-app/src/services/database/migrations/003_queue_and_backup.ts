export const MIGRATION_003_STATEMENTS: readonly string[] = [
  "ALTER TABLE transfers ADD COLUMN file_name TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE transfers ADD COLUMN file_size INTEGER NOT NULL DEFAULT 0',
  "ALTER TABLE transfers ADD COLUMN mime_type TEXT NOT NULL DEFAULT 'application/octet-stream'",
  "ALTER TABLE transfers ADD COLUMN folder_id TEXT NOT NULL DEFAULT 'root'",
  "ALTER TABLE transfers ADD COLUMN local_uri TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE transfers ADD COLUMN speed_bps REAL NOT NULL DEFAULT 0',
  `CREATE TABLE IF NOT EXISTS auto_backup_assets (
    asset_id TEXT PRIMARY KEY NOT NULL,
    file_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    backed_up_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_backup_time ON auto_backup_assets(backed_up_at)',
];
