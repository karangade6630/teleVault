import { getDatabase } from '../database';
import type { TransferCheckpoint, TransferJob, TransferStatus } from '../../../types/domain';

interface TransferRow {
  id: string;
  file_id: string;
  transfer_type: 'upload' | 'download';
  progress: number;
  status: TransferStatus;
  error_message: string | null;
  checkpoint_json: string | null;
  file_name: string;
  file_size: number;
  mime_type: string;
  folder_id: string;
  local_uri: string;
  speed_bps: number;
  created_at: string;
  updated_at: string;
}

function parseCheckpoint(raw: string | null): TransferCheckpoint | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as TransferCheckpoint;
  } catch {
    return null;
  }
}

export async function upsertTransfer(job: TransferJob): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO transfers (
      id, file_id, transfer_type, progress, status, error_message, checkpoint_json,
      file_name, file_size, mime_type, folder_id, local_uri, speed_bps, created_at, updated_at
    ) VALUES (?, ?, 'upload', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      progress = excluded.progress,
      status = excluded.status,
      error_message = excluded.error_message,
      checkpoint_json = excluded.checkpoint_json,
      speed_bps = excluded.speed_bps,
      updated_at = excluded.updated_at`,
    [
      job.id,
      job.fileId,
      job.progress,
      job.status,
      job.errorMessage ?? null,
      job.checkpoint ? JSON.stringify(job.checkpoint) : null,
      job.fileName,
      job.fileSize,
      job.mimeType,
      job.folderId,
      job.localUri,
      job.speedBytesPerSec,
      job.createdAt,
      job.updatedAt,
    ]
  );
}

export async function listPersistedTransfers(): Promise<TransferJob[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<TransferRow>(
    "SELECT * FROM transfers WHERE transfer_type = 'upload' ORDER BY created_at DESC"
  );
  return rows.map((row) => ({
    id: row.id,
    fileId: row.file_id,
    fileName: row.file_name || 'Queued file',
    fileSize: Number(row.file_size || 0),
    mimeType: row.mime_type || 'application/octet-stream',
    folderId: row.folder_id || 'root',
    localUri: row.local_uri || '',
    progress: Number(row.progress || 0),
    speedBytesPerSec: Number(row.speed_bps || 0),
    // Any transfer that was "active" before an app kill becomes "paused" so user can resume from checkpoint
    status: row.status === 'active' ? 'paused' : row.status,
    errorMessage: row.error_message,
    checkpoint: parseCheckpoint(row.checkpoint_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export async function deleteTransferRecord(transferId: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM transfers WHERE id = ?', [transferId]);
}

export async function clearFinishedTransfers(): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    "DELETE FROM transfers WHERE status IN ('completed', 'cancelled')"
  );
}
