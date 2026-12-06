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
  captured_at: string | null;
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
  capturedAt?: string | null;
  sourceModifiedAt?: string | null;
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
    captured_at: row.captured_at ?? decryptedObj?.capturedAt ?? null,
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

async function mapRows(rows: FileRow[]): Promise<VaultFile[]> {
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

export async function listActiveFiles(channelId?: string | null): Promise<VaultFile[]> {
  if (channelId === null || channelId === '') {
    return [];
  }
  const db = await getDatabase();
  const rows = channelId
    ? await db.getAllAsync<FileRow>(
        'SELECT * FROM files WHERE deleted_at IS NULL AND telegram_channel_id = ? ORDER BY uploaded_at DESC, telegram_message_id DESC',
        [channelId]
      )
    : await db.getAllAsync<FileRow>(
        'SELECT * FROM files WHERE deleted_at IS NULL ORDER BY uploaded_at DESC, telegram_message_id DESC'
      );
  return mapRows(rows);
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

export async function listDeletedFiles(channelId?: string | null): Promise<VaultFile[]> {
  if (channelId === null || channelId === '') {
    return [];
  }
  const db = await getDatabase();
  const rows = channelId
    ? await db.getAllAsync<FileRow>(
        'SELECT * FROM files WHERE deleted_at IS NOT NULL AND telegram_channel_id = ? ORDER BY deleted_at DESC',
        [channelId]
      )
    : await db.getAllAsync<FileRow>(
        'SELECT * FROM files WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'
      );
  return mapRows(rows);
}

export async function upsertFile(file: FileUpsertInput): Promise<void> {
  const db = await getDatabase();
  const encrypted = await encryptLocalPayload(JSON.stringify(file));
  await db.runAsync(
    `INSERT INTO files (
      id, folder_id, file_name, encrypted_payload, mime_type, file_size,
      telegram_message_id, telegram_channel_id, checksum, thumbnail_path,
      uploaded_at, updated_at, captured_at, deleted_at, sync_status,
      cache_control, custom_metadata_json, temporary_hold
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      folder_id = excluded.folder_id,
      file_name = excluded.file_name,
      encrypted_payload = excluded.encrypted_payload,
      mime_type = excluded.mime_type,
      file_size = excluded.file_size,
      telegram_message_id = excluded.telegram_message_id,
      telegram_channel_id = excluded.telegram_channel_id,
      thumbnail_path = COALESCE(excluded.thumbnail_path, files.thumbnail_path),
      updated_at = excluded.updated_at,
      captured_at = COALESCE(excluded.captured_at, files.captured_at),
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
      file.capturedAt ?? null,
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

export async function recordTombstone(params: {
  targetId: string;
  targetType: 'file' | 'folder';
  telegramMessageId?: number | null;
  channelId?: string | null;
  deletedAt?: string;
}): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO tombstones (target_id, target_type, telegram_message_id, channel_id, deleted_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(target_id) DO UPDATE SET
       telegram_message_id = COALESCE(excluded.telegram_message_id, tombstones.telegram_message_id),
       channel_id = COALESCE(excluded.channel_id, tombstones.channel_id),
       deleted_at = excluded.deleted_at`,
    [
      params.targetId,
      params.targetType,
      params.telegramMessageId ?? null,
      params.channelId ?? null,
      params.deletedAt ?? new Date().toISOString(),
    ]
  );
}

export async function removeTombstone(targetId: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM tombstones WHERE target_id = ?', [targetId]);
}

export async function listTombstonedIds(
  targetType?: 'file' | 'folder'
): Promise<Set<string>> {
  const db = await getDatabase();
  const rows = targetType
    ? await db.getAllAsync<{ target_id: string }>(
        'SELECT target_id FROM tombstones WHERE target_type = ?',
        [targetType]
      )
    : await db.getAllAsync<{ target_id: string }>('SELECT target_id FROM tombstones');
  return new Set(rows.map((r) => r.target_id));
}

export async function removeFilesByTelegramMessageIds(
  messageIds: number[],
  channelId?: string
): Promise<string[]> {
  const valid = Array.from(
    new Set((messageIds || []).filter((id) => Number.isFinite(id) && id > 0))
  );
  if (valid.length === 0) return [];
  const db = await getDatabase();
  const removedFileIds: string[] = [];
  for (const msgId of valid) {
    const matches = channelId
      ? await db.getAllAsync<{ id: string }>(
          'SELECT id FROM files WHERE telegram_message_id = ? AND telegram_channel_id = ?',
          [msgId, channelId]
        )
      : await db.getAllAsync<{ id: string }>(
          'SELECT id FROM files WHERE telegram_message_id = ?',
          [msgId]
        );
    for (const m of matches) {
      removedFileIds.push(m.id);
      await recordTombstone({
        targetId: m.id,
        targetType: 'file',
        telegramMessageId: msgId,
        channelId: channelId ?? null,
      });
    }
    if (channelId) {
      await db.runAsync(
        'DELETE FROM files WHERE telegram_message_id = ? AND telegram_channel_id = ?',
        [msgId, channelId]
      );
    } else {
      await db.runAsync('DELETE FROM files WHERE telegram_message_id = ?', [msgId]);
    }
  }
  return removedFileIds;
}

export async function purgeChannelFileRecords(channelId: string): Promise<string[]> {
  if (!channelId) return [];
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ id: string }>(
    'SELECT id FROM files WHERE telegram_channel_id = ?',
    [channelId]
  );
  await db.runAsync('DELETE FROM files WHERE telegram_channel_id = ?', [channelId]);
  await db.runAsync('DELETE FROM tombstones WHERE channel_id = ?', [channelId]);
  return rows.map((r) => r.id);
}

export async function pruneFilesToLimit(
  limit: number,
  channelId?: string | null
): Promise<{
  prunedCount: number;
  oldestKeptMessageId: number | null;
}> {
  if (channelId === null || channelId === '') {
    return { prunedCount: 0, oldestKeptMessageId: null };
  }
  const db = await getDatabase();
  const safeLimit = Math.max(5, Math.min(5000, Math.floor(Number(limit) || 50)));
  const active = channelId
    ? await db.getAllAsync<{ id: string; telegram_message_id: number }>(
        'SELECT id, telegram_message_id FROM files WHERE deleted_at IS NULL AND telegram_channel_id = ? ORDER BY uploaded_at DESC, telegram_message_id DESC',
        [channelId]
      )
    : await db.getAllAsync<{ id: string; telegram_message_id: number }>(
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
