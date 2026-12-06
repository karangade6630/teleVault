import { getDatabase } from '../database';
import type {
  BackupErrorCode,
  BackupFolderSource,
  FailedBackupItem,
} from '../../../types/domain';

interface FailedBackupRow {
  dedup_key: string;
  folder_id: string;
  folder_name: string;
  folder_kind: string;
  source_uri: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  media_type_hint: string;
  error_reason: string;
  error_code: string | null;
  retryable: number;
  failed_at: string;
}

export interface BackedUpAssetRecord {
  assetId: string;
  fileId: string;
  fingerprint: string | null;
}

export async function isAssetBackedUp(assetId: string): Promise<boolean> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ asset_id: string }>(
    'SELECT asset_id FROM auto_backup_assets WHERE asset_id = ?',
    [assetId]
  );
  return Boolean(row);
}

export async function getBackedUpAssetKeysSet(): Promise<Set<string>> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ asset_id: string }>(
    'SELECT asset_id FROM auto_backup_assets'
  );
  return new Set(rows.map((r) => r.asset_id));
}

export async function getBackedUpAssetsMap(): Promise<Map<string, BackedUpAssetRecord>> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    asset_id: string;
    file_id: string;
    fingerprint: string | null;
  }>('SELECT asset_id, file_id, fingerprint FROM auto_backup_assets');
  const map = new Map<string, BackedUpAssetRecord>();
  for (const row of rows) {
    map.set(row.asset_id, {
      assetId: row.asset_id,
      fileId: row.file_id,
      fingerprint: row.fingerprint ?? null,
    });
  }
  return map;
}

export async function markAssetBackedUp(params: {
  assetId: string;
  fileId: string;
  fileName: string;
  mediaType: string;
  fingerprint?: string | null;
}): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO auto_backup_assets (asset_id, file_id, file_name, media_type, backed_up_at, fingerprint)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(asset_id) DO UPDATE SET
       file_id = excluded.file_id,
       file_name = excluded.file_name,
       backed_up_at = excluded.backed_up_at,
       fingerprint = COALESCE(excluded.fingerprint, auto_backup_assets.fingerprint)`,
    [
      params.assetId,
      params.fileId,
      params.fileName,
      params.mediaType,
      new Date().toISOString(),
      params.fingerprint ?? null,
    ]
  );
  await db.runAsync('DELETE FROM failed_backup_items WHERE dedup_key = ?', [params.assetId]);
}

export async function getBackedUpAssetCount(): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM auto_backup_assets'
  );
  return Number(row?.cnt || 0);
}

export async function recordFailedBackupItem(item: FailedBackupItem): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO failed_backup_items (
      dedup_key, folder_id, folder_name, folder_kind, source_uri,
      file_name, mime_type, file_size, media_type_hint, error_reason, error_code, retryable, failed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dedup_key) DO UPDATE SET
      folder_id = excluded.folder_id,
      folder_name = excluded.folder_name,
      folder_kind = excluded.folder_kind,
      source_uri = excluded.source_uri,
      file_name = excluded.file_name,
      mime_type = excluded.mime_type,
      file_size = excluded.file_size,
      media_type_hint = excluded.media_type_hint,
      error_reason = excluded.error_reason,
      error_code = excluded.error_code,
      retryable = excluded.retryable,
      failed_at = excluded.failed_at`,
    [
      item.dedupKey,
      item.folderId,
      item.folderName,
      item.folderKind,
      item.sourceUri,
      item.fileName,
      item.mimeType,
      Number(item.fileSize || 0),
      item.mediaTypeHint,
      item.errorReason,
      item.errorCode ?? null,
      item.retryable ? 1 : 0,
      item.failedAt,
    ]
  );
}

export async function listFailedBackupItems(): Promise<FailedBackupItem[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<FailedBackupRow>(
    'SELECT * FROM failed_backup_items ORDER BY failed_at DESC'
  );
  return rows.map((row) => ({
    dedupKey: row.dedup_key,
    folderId: row.folder_id,
    folderName: row.folder_name,
    folderKind: (row.folder_kind as BackupFolderSource['kind']) || 'media_album',
    sourceUri: row.source_uri,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size || 0),
    mediaTypeHint:
      (row.media_type_hint as FailedBackupItem['mediaTypeHint']) || 'document',
    errorReason: row.error_reason,
    errorCode: (row.error_code as BackupErrorCode | null) ?? null,
    retryable: Boolean(row.retryable),
    failedAt: row.failed_at,
  }));
}

export async function promotePermissionRevokedItems(folderId?: string): Promise<void> {
  const db = await getDatabase();
  if (folderId) {
    await db.runAsync(
      `UPDATE failed_backup_items
       SET retryable = 1,
           error_code = 'UNKNOWN',
           error_reason = 'Folder permission restored — ready to retry.'
       WHERE folder_id = ? AND (error_code = 'PERMISSION_REVOKED' OR lower(error_reason) LIKE '%permission%')`,
      [folderId]
    );
  } else {
    await db.runAsync(
      `UPDATE failed_backup_items
       SET retryable = 1,
           error_code = 'UNKNOWN',
           error_reason = 'Folder permission restored — ready to retry.'
       WHERE error_code = 'PERMISSION_REVOKED' OR lower(error_reason) LIKE '%permission%'`
    );
  }
}

export async function promoteWaitingChannelItems(): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE failed_backup_items
     SET retryable = 1,
         error_code = 'UNKNOWN',
         error_reason = 'Telegram channel connected — ready to retry.'
     WHERE error_code = 'WAITING_FOR_CHANNEL'`
  );
}

export async function removeFailedBackupItem(dedupKey: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM failed_backup_items WHERE dedup_key = ?', [dedupKey]);
}

export async function clearFailedBackupItems(folderId?: string): Promise<void> {
  const db = await getDatabase();
  if (folderId) {
    await db.runAsync('DELETE FROM failed_backup_items WHERE folder_id = ?', [folderId]);
  } else {
    await db.runAsync('DELETE FROM failed_backup_items');
  }
}
