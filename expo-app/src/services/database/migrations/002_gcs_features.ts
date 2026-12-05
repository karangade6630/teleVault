export const MIGRATION_002_STATEMENTS: readonly string[] = [
  'ALTER TABLE files ADD COLUMN cache_control TEXT',
  'ALTER TABLE files ADD COLUMN custom_metadata_json TEXT',
  'ALTER TABLE files ADD COLUMN temporary_hold INTEGER NOT NULL DEFAULT 0',
  `CREATE TABLE IF NOT EXISTS lifecycle_rules (
    id TEXT PRIMARY KEY NOT NULL,
    folder_id TEXT NOT NULL,
    folder_name TEXT NOT NULL,
    action TEXT NOT NULL DEFAULT 'soft_delete',
    expire_after_days INTEGER NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
];
