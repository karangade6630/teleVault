import * as SQLite from 'expo-sqlite';
import { MIGRATION_001_SQL } from './migrations/001_initial';
import { MIGRATION_002_STATEMENTS } from './migrations/002_gcs_features';
import { MIGRATION_003_STATEMENTS } from './migrations/003_queue_and_backup';
import { MIGRATION_004_STATEMENTS } from './migrations/004_backup_failures';
import { MIGRATION_005_STATEMENTS } from './migrations/005_updated_tracking';
import { MIGRATION_006_STATEMENTS } from './migrations/006_sync_and_capture_date';

let dbInstance: SQLite.SQLiteDatabase | null = null;
let dbInitPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (dbInstance) return dbInstance;
  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('televault_cloud.db');
      await runMigrations(db);
      dbInstance = db;
      return db;
    })();
  }
  return dbInitPromise;
}

async function applyAlterStatements(
  db: SQLite.SQLiteDatabase,
  migrationName: string,
  statements: readonly string[]
): Promise<void> {
  const existing = await db.getFirstAsync<{ name: string }>(
    'SELECT name FROM migrations WHERE name = ?',
    [migrationName]
  );
  if (existing) return;

  for (const sql of statements) {
    try {
      await db.execAsync(sql);
    } catch {
      // Column or index may already exist on upgraded dev builds
    }
  }
  await db.runAsync('INSERT INTO migrations (name, applied_at) VALUES (?, ?)', [
    migrationName,
    new Date().toISOString(),
  ]);
}

async function runMigrations(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync(MIGRATION_001_SQL);
  const m1 = await db.getFirstAsync<{ name: string }>(
    'SELECT name FROM migrations WHERE name = ?',
    ['001_initial']
  );
  if (!m1) {
    await db.runAsync('INSERT INTO migrations (name, applied_at) VALUES (?, ?)', [
      '001_initial',
      new Date().toISOString(),
    ]);
  }

  await applyAlterStatements(db, '002_gcs_features', MIGRATION_002_STATEMENTS);
  await applyAlterStatements(db, '003_queue_and_backup', MIGRATION_003_STATEMENTS);
  await applyAlterStatements(db, '004_backup_failures', MIGRATION_004_STATEMENTS);
  await applyAlterStatements(db, '005_updated_tracking', MIGRATION_005_STATEMENTS);
  await applyAlterStatements(db, '006_sync_and_capture_date', MIGRATION_006_STATEMENTS);
}

export async function ensureRootFolder(
  db: SQLite.SQLiteDatabase,
  encryptedPayload: string
): Promise<void> {
  const existing = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM folders WHERE id = ?',
    ['root']
  );
  if (!existing) {
    const now = new Date().toISOString();
    await db.runAsync(
      `INSERT INTO folders (id, name, encrypted_payload, parent_id, telegram_message_id, created_at, updated_at, deleted_at, sync_status)
       VALUES (?, ?, ?, NULL, NULL, ?, ?, NULL, 'synced')`,
      ['root', 'My Cloud Storage', encryptedPayload, now, now]
    );
  }
}
