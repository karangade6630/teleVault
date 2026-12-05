import type {
  UploadBatchItem,
  UploadBatchKind,
  UploadBatchSummary,
} from '../../types/domain';

export type BackupChangeDisposition = 'new' | 'update' | 'skip';

export interface ExistingAssetState {
  fileId: string;
  fingerprint: string | null;
}

/** Builds a stable local modification fingerprint for change detection across scans. */
export function buildLocalAssetFingerprint(params: {
  modificationTime?: number | null;
  fileSize?: number | null;
}): string {
  const mtime = Math.max(0, Math.round(Number(params.modificationTime || 0)));
  const size = Math.max(0, Math.round(Number(params.fileSize || 0)));
  return `${mtime}:${size}`;
}

/** Determines whether a scanned device item is brand-new, locally modified (needs Updated upload), or unchanged. */
export function detectBackupAssetDisposition(
  existing: ExistingAssetState | undefined,
  currentFingerprint: string,
  legacyMatched = false
): BackupChangeDisposition {
  if (!existing) {
    return legacyMatched ? 'skip' : 'new';
  }
  if (!existing.fingerprint) {
    // Legacy row created before fingerprints existed; avoid re-uploading unless explicitly re-fingerprinted.
    return 'skip';
  }
  return existing.fingerprint === currentFingerprint ? 'skip' : 'update';
}

export function buildUploadBatchSummary(params: {
  batchId: string;
  kind: UploadBatchKind;
  folderName: string;
  items: UploadBatchItem[];
  paceLabel?: string | null;
  pausedReason?: string | null;
}): UploadBatchSummary {
  const { batchId, kind, folderName, items, paceLabel = null, pausedReason = null } = params;
  const totalCount = items.length;
  let completedCount = 0;
  let updatedCount = 0;
  let uploadingCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let weightedProgress = 0;
  let currentFileName: string | null = null;

  for (const item of items) {
    if (item.status === 'completed') {
      completedCount += 1;
      weightedProgress += 100;
    } else if (item.status === 'updated') {
      updatedCount += 1;
      weightedProgress += 100;
    } else if (item.status === 'failed') {
      failedCount += 1;
    } else if (item.status === 'uploading') {
      uploadingCount += 1;
      if (!currentFileName) currentFileName = item.fileName;
      weightedProgress += Math.max(0, Math.min(99, item.progress));
    } else {
      pendingCount += 1;
    }
  }

  const overallProgress =
    totalCount > 0 ? Math.max(0, Math.min(100, Math.round(weightedProgress / totalCount))) : 0;
  const isActive = !pausedReason && (uploadingCount > 0 || pendingCount > 0);

  return {
    batchId,
    kind,
    folderName,
    totalCount,
    completedCount,
    updatedCount,
    uploadingCount,
    pendingCount,
    failedCount,
    overallProgress,
    currentFileName,
    paceLabel,
    pausedReason,
    isActive,
    items,
  };
}

function formatStatusBadge(item: UploadBatchItem): string {
  switch (item.status) {
    case 'uploading':
      return `Uploading ${Math.max(0, Math.min(99, Math.round(item.progress)))}%`;
    case 'completed':
      return 'Completed';
    case 'updated':
      return 'Updated';
    case 'failed':
      return item.error ? `Failed (${item.error})` : 'Failed';
    default:
      return 'Pending';
  }
}

export function formatConsolidatedNotificationContent(summary: UploadBatchSummary): {
  title: string;
  body: string;
  ongoing: boolean;
} {
  const doneTotal = summary.completedCount + summary.updatedCount;

  if (summary.pausedReason) {
    return {
      title: `Upload Paused · ${summary.folderName}`,
      body: `${summary.pausedReason}\n${doneTotal}/${summary.totalCount} finished · ${summary.pendingCount + summary.uploadingCount} pending`,
      ongoing: false,
    };
  }

  // Single-file notification formatting
  if (summary.kind === 'single' && summary.items.length === 1) {
    const single = summary.items[0]!;
    if (single.status === 'uploading' || single.status === 'pending') {
      const pct = Math.max(0, Math.min(100, Math.round(single.progress)));
      return {
        title: `Uploading ${single.fileName}`,
        body:
          single.status === 'uploading'
            ? `${pct}% uploaded to TeleVault Cloud`
            : 'Queued for upload to TeleVault Cloud',
        ongoing: true,
      };
    }
    if (single.status === 'updated') {
      return {
        title: 'File Updated · TeleVault Cloud',
        body: `${single.fileName} · New version uploaded`,
        ongoing: false,
      };
    }
    if (single.status === 'failed') {
      return {
        title: `Upload Failed · ${single.fileName}`,
        body: single.error || 'Upload interrupted. Tap Retry Failed to resume.',
        ongoing: false,
      };
    }
    return {
      title: 'Upload Complete · TeleVault Cloud',
      body: `${single.fileName} · Uploaded successfully`,
      ongoing: false,
    };
  }

  // Consolidated multi-file or folder notification
  const labelPrefix = summary.kind === 'folder' ? `Backup · ${summary.folderName}` : 'Multi-File Upload';
  let title: string;
  if (summary.isActive) {
    title = `${labelPrefix} · ${summary.overallProgress}% (${doneTotal}/${summary.totalCount})`;
  } else if (summary.failedCount > 0 && doneTotal === 0) {
    title = `${labelPrefix} · ${summary.failedCount} failed`;
  } else if (summary.failedCount > 0) {
    title = `${labelPrefix} · ${doneTotal} done, ${summary.failedCount} failed`;
  } else {
    title = `${labelPrefix} Complete · ${doneTotal}/${summary.totalCount}`;
  }

  const countParts = [
    `Total ${summary.totalCount}`,
    `Done ${summary.completedCount}`,
    summary.updatedCount > 0 ? `Updated ${summary.updatedCount}` : null,
    summary.uploadingCount > 0 ? `Uploading ${summary.uploadingCount}` : null,
    summary.pendingCount > 0 ? `Pending ${summary.pendingCount}` : null,
    summary.failedCount > 0 ? `Failed ${summary.failedCount}` : null,
  ].filter(Boolean);

  const lines: string[] = [countParts.join(' · ')];
  if (summary.currentFileName && summary.isActive) {
    lines.push(`Current: ${summary.currentFileName}`);
  }

  // Expandable detail lines: prioritize active, failed, pending, then recently done/updated
  const rank: Record<UploadBatchItem['status'], number> = {
    uploading: 0,
    failed: 1,
    pending: 2,
    updated: 3,
    completed: 4,
  };
  const ordered = [...summary.items].sort((a, b) => rank[a.status] - rank[b.status]);
  const previewLimit = 5;
  for (const item of ordered.slice(0, previewLimit)) {
    lines.push(`• ${item.fileName} — ${formatStatusBadge(item)}`);
  }
  if (ordered.length > previewLimit) {
    lines.push(`+${ordered.length - previewLimit} more file(s)`);
  }

  return {
    title,
    body: lines.join('\n'),
    ongoing: summary.isActive,
  };
}
