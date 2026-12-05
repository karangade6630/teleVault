import { getDatabase } from '../database';
import { encryptLocalPayload, decryptLocalPayload } from '../../crypto/localVaultCrypto';
import type { CustomMetadataMap, FileUpsertInput, VaultFile } from '../../../types/domain';

interface FileRow {
  id: string;
  folder_id: string;
  file_name: string;
  encrypted_payload: string;
  mime_type: string;
  file_size: number;
  telegram_message_id: number;
  telegram_channel_id: string;
  checksum: string;
  thumbnail_path: string | null;
  uploaded_at: string;
  updated_at: string;
  deleted_at: string | null;
  sync_status: string;
  cache_control: string | null;
  custom_metadata_json: string | null;
  temporary_hold: number;
}

interface DecryptedFilePayload {
  cacheControl?: string;
  customMetadata?: CustomMetadataMap;
  temporaryHold?: boolean;
  sourceType?: 'app' | 'telegram_direct';
  mediaKind?: 'photo' | 'document';
}

function mapFileRow(row: FileRow, decryptedObj: DecryptedFilePayload | null): VaultFile {
  let customMetadata: CustomMetadataMap = {};
  if (row.custom_metadata_json) {
    try {
      customMetadata = JSON.parse(row.custom_metadata_json) as CustomMetadataMap;
    } catch {
      customMetadata = {};
    }
  } else if (decryptedObj?.customMetadata) {
    customMetadata = decryptedObj.customMetadata;
  }

  return {
    id: row.id,
    folder_id: row.folder_id,
    file_name: row.file_name,
    mime_type: row.mime_type,
    file_size: row.file_size,
    telegram_message_id: row.telegram_message_id,
    telegram_channel_id: row.telegram_channel_id,
    checksum: row.checksum,
    thumbnail_path: row.thumbnail_path,
    uploaded_at: row.uploaded_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
    sync_status: row.sync_status,
    cacheControl: row.cache_control || decryptedObj?.cacheControl || '',
    customMetadata,
    temporaryHold: Boolean(row.temporary_hold || decryptedObj?.temporaryHold),
    sourceType:
      decryptedObj?.sourceType ||
      (String(row.id || '').startsWith('tg_') ? 'telegram_direct' : 'app'),
    mediaKind: decryptedObj?.mediaKind || 'document',
  };
}

export async function listActiveFiles(): Promise<VaultFile[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<FileRow>(
    'SELECT * FROM files WHERE deleted_at IS NULL ORDER BY uploaded_at DESC, telegram_message_id DESC'
  );
  const results: VaultFile[] = [];
  for (const row of rows) {
    const decrypted = await decryptLocalPayload(row.encrypted_payload);
    let parsed: DecryptedFilePayload | null = null;
    if (decrypted) {
      try {
        parsed = JSON.parse(decrypted) as DecryptedFilePayload;
      } catch {
        parsed = null;
      }
    }
    results.push(mapFileRow(row, parsed));
  }
  return results;
}

export async function getFileById(fileId: string): Promise<VaultFile | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<FileRow>('SELECT * FROM files WHERE id = ?', [fileId]);
  if (!row) return null;
  const decrypted = await decryptLocalPayload(row.encrypted_payload);
  let parsed: DecryptedFilePayload | null = null;
  if (decrypted) {
    try {
      parsed = JSON.parse(decrypted) as DecryptedFilePayload;
    } catch {
      parsed = null;
    }
  }
  return mapFileRow(row, parsed);
}

export async function listDeletedFiles(): Promise<VaultFile[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<FileRow>(
    'SELECT * FROM files WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'
  );
  const results: VaultFile[] = [];
  for (const row of rows) {
    const decrypted = await decryptLocalPayload(row.encrypted_payload);
    let parsed: DecryptedFilePayload | null = null;
    if (decrypted) {
      try {
        parsed = JSON.parse(decrypted) as DecryptedFilePayload;
      } catch {
        parsed = null;
      }
    }
    results.push(mapFileRow(row, parsed));
  }
  return results;
}

export async function upsertFile(file: FileUpsertInput): Promise<void> {
  const db = await getDatabase();
  const encrypted = await encryptLocalPayload(JSON.stringify(file));
  await db.runAsync(
    `INSERT INTO files (
      id, folder_id, file_name, encrypted_payload, mime_type, file_size,
      telegram_message_id, telegram_channel_id, checksum, thumbnail_path,
      uploaded_at, updated_at, deleted_at, sync_status,
      cache_control, custom_metadata_json, temporary_hold
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      folder_id = excluded.folder_id,
      file_name = excluded.file_name,
      encrypted_payload = excluded.encrypted_payload,
      mime_type = excluded.mime_type,
      file_size = excluded.file_size,
      telegram_message_id = excluded.telegram_message_id,
      thumbnail_path = COALESCE(excluded.thumbnail_path, files.thumbnail_path),
      updated_at = excluded.updated_at,
      deleted_at = excluded.deleted_at,
      sync_status = excluded.sync_status,
      cache_control = excluded.cache_control,
      custom_metadata_json = excluded.custom_metadata_json,
      temporary_hold = excluded.temporary_hold`,
    [
      file.id,
      file.folderId,
      file.fileName,
      encrypted,
      file.mimeType,
      file.fileSize,
      file.telegramMessageId,
      file.telegramChannelId,
      file.checksum,
      file.thumbnailPath ?? null,
      file.uploadedAt,
      file.updatedAt,
      file.deletedAt ?? null,
      file.syncStatus ?? 'synced',
      file.cacheControl ?? null,
      file.customMetadata ? JSON.stringify(file.customMetadata) : null,
      file.temporaryHold ? 1 : 0,
    ]
  );
}

export async function updateFileGcsMeta(
  fileId: string,
  updates: {
    mimeType?: string;
    cacheControl?: string;
    customMetadata?: CustomMetadataMap;
    temporaryHold?: boolean;
    updatedAt?: string;
  }
): Promise<void> {
  const db = await getDatabase();
  const existing = await db.getFirstAsync<FileRow>('SELECT * FROM files WHERE id = ?', [fileId]);
  if (!existing) return;

  const decryptedRaw = await decryptLocalPayload(existing.encrypted_payload);
  let parsed: Record<string, unknown> = {};
  if (decryptedRaw) {
    try {
      parsed = JSON.parse(decryptedRaw) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }

  let existingCustomMeta: CustomMetadataMap = {};
  if (existing.custom_metadata_json) {
    try {
      existingCustomMeta = JSON.parse(existing.custom_metadata_json) as CustomMetadataMap;
    } catch {
      existingCustomMeta = {};
    }
  }

  const nextObj = {
    ...parsed,
    mimeType: updates.mimeType ?? existing.mime_type,
    cacheControl:
      updates.cacheControl !== undefined ? updates.cacheControl : existing.cache_control || '',
    customMetadata:
      updates.customMetadata !== undefined ? updates.customMetadata : existingCustomMeta,
    temporaryHold:
      updates.temporaryHold !== undefined
        ? Boolean(updates.temporaryHold)
        : Boolean(existing.temporary_hold),
    updatedAt: updates.updatedAt || new Date().toISOString(),
  };

  const encrypted = await encryptLocalPayload(JSON.stringify(nextObj));
  await db.runAsync(
    `UPDATE files SET
      mime_type = ?,
      cache_control = ?,
      custom_metadata_json = ?,
      temporary_hold = ?,
      updated_at = ?,
      encrypted_payload = ?
     WHERE id = ?`,
    [
      nextObj.mimeType,
      nextObj.cacheControl || null,
      JSON.stringify(nextObj.customMetadata || {}),
      nextObj.temporaryHold ? 1 : 0,
      nextObj.updatedAt,
      encrypted,
      fileId,
    ]
  );
}

export async function markFileDeleted(fileId: string, deletedAt: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE files SET deleted_at = ?, updated_at = ?, sync_status = 'synced' WHERE id = ?`,
    [deletedAt, deletedAt, fileId]
  );
}

export async function restoreFileRecord(fileId: string, restoredAt: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE files SET deleted_at = NULL, updated_at = ?, sync_status = 'synced' WHERE id = ?`,
    [restoredAt, fileId]
  );
}

export async function updateFileThumbnailPath(fileId: string, thumbnailPath: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('UPDATE files SET thumbnail_path = ? WHERE id = ?', [thumbnailPath, fileId]);
}

export async function purgeFileRecord(fileId: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM files WHERE id = ?', [fileId]);
}

export async function removeFilesByTelegramMessageIds(messageIds: number[]): Promise<number> {
  const valid = (messageIds || []).filter((id) => Number.isFinite(id) && id > 0);
  if (valid.length === 0) return 0;
  const db = await getDatabase();
  let removed = 0;
  for (const msgId of valid) {
    const res = await db.runAsync('DELETE FROM files WHERE telegram_message_id = ?', [msgId]);
    removed += Number(res?.changes || 0);
  }
  return removed;
}

export async function pruneFilesToLimit(limit: number): Promise<{
  prunedCount: number;
  oldestKeptMessageId: number | null;
}> {
  const db = await getDatabase();
  const safeLimit = Math.max(5, Math.min(5000, Math.floor(Number(limit) || 50)));
  const active = await db.getAllAsync<{ id: string; telegram_message_id: number }>(
    'SELECT id, telegram_message_id FROM files WHERE deleted_at IS NULL ORDER BY uploaded_at DESC, telegram_message_id DESC'
  );
  if (active.length <= safeLimit) {
    const last = active[active.length - 1];
    return {
      prunedCount: 0,
      oldestKeptMessageId: last ? last.telegram_message_id : null,
    };
  }
  const toKeep = active.slice(0, safeLimit);
  const toDelete = active.slice(safeLimit);
  for (const row of toDelete) {
    await db.runAsync('DELETE FROM files WHERE id = ?', [row.id]);
  }
  const lastKept = toKeep[toKeep.length - 1];
  return {
    prunedCount: toDelete.length,
    oldestKeptMessageId: lastKept ? lastKept.telegram_message_id : null,
  };
}
