import { getDatabase } from '../database';
import { encryptLocalPayload, decryptLocalPayload } from '../../crypto/localVaultCrypto';
import type { FolderUpsertInput, VaultFolder } from '../../../types/domain';

interface FolderRow {
  id: string;
  name: string;
  encrypted_payload: string;
  parent_id: string | null;
  telegram_message_id: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  sync_status: string;
}

export async function listActiveFolders(): Promise<VaultFolder[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<FolderRow>(
    'SELECT * FROM folders WHERE deleted_at IS NULL ORDER BY name ASC'
  );
  const results: VaultFolder[] = [];
  for (const row of rows) {
    const decryptedRaw = await decryptLocalPayload(row.encrypted_payload);
    let decryptedName = row.name;
    if (decryptedRaw) {
      try {
        const parsed = JSON.parse(decryptedRaw) as { name?: string };
        if (parsed.name) decryptedName = parsed.name;
      } catch {
        // Ignore malformed decrypted payload
      }
    }
    results.push({
      id: row.id,
      name: decryptedName,
      parent_id: row.parent_id,
      telegram_message_id: row.telegram_message_id,
      created_at: row.created_at,
      updated_at: row.updated_at,
      deleted_at: row.deleted_at,
      sync_status: row.sync_status,
    });
  }
  return results;
}

export async function upsertFolder(folder: FolderUpsertInput): Promise<void> {
  const db = await getDatabase();
  const encrypted = await encryptLocalPayload(JSON.stringify(folder));
  await db.runAsync(
    `INSERT INTO folders (id, name, encrypted_payload, parent_id, telegram_message_id, created_at, updated_at, deleted_at, sync_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       encrypted_payload = excluded.encrypted_payload,
       parent_id = excluded.parent_id,
       telegram_message_id = COALESCE(excluded.telegram_message_id, folders.telegram_message_id),
       updated_at = excluded.updated_at,
       deleted_at = excluded.deleted_at,
       sync_status = excluded.sync_status`,
    [
      folder.id,
      folder.name,
      encrypted,
      folder.parentId ?? null,
      folder.telegramMessageId ?? null,
      folder.createdAt,
      folder.updatedAt,
      folder.deletedAt ?? null,
      folder.syncStatus ?? 'synced',
    ]
  );
}

export async function markFolderDeleted(folderId: string, deletedAt: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE folders SET deleted_at = ?, updated_at = ?, sync_status = 'synced' WHERE id = ?`,
    [deletedAt, deletedAt, folderId]
  );
}

export async function restoreFolderRecord(folderId: string, restoredAt: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE folders SET deleted_at = NULL, updated_at = ?, sync_status = 'synced' WHERE id = ?`,
    [restoredAt, folderId]
  );
}

export async function purgeNonRootFolders(): Promise<void> {
  const db = await getDatabase();
  await db.runAsync("DELETE FROM folders WHERE id != 'root'");
}
