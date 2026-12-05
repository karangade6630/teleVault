import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalAssetFingerprint,
  buildUploadBatchSummary,
  detectBackupAssetDisposition,
  formatConsolidatedNotificationContent,
} from '../../services/fileSystem/uploadBatchFormatter';

test('detectBackupAssetDisposition identifies new, unchanged, and locally modified Updated files', () => {
  const fp1 = buildLocalAssetFingerprint({ modificationTime: 1700000000, fileSize: 2048 });
  const fp2 = buildLocalAssetFingerprint({ modificationTime: 1700005000, fileSize: 2150 });

  assert.equal(detectBackupAssetDisposition(undefined, fp1, false), 'new');
  assert.equal(detectBackupAssetDisposition(undefined, fp1, true), 'skip');
  assert.equal(
    detectBackupAssetDisposition({ fileId: 'f1', fingerprint: null }, fp1),
    'skip'
  );
  assert.equal(
    detectBackupAssetDisposition({ fileId: 'f1', fingerprint: fp1 }, fp1),
    'skip'
  );
  assert.equal(
    detectBackupAssetDisposition({ fileId: 'f1', fingerprint: fp1 }, fp2),
    'update'
  );
});

test('formatConsolidatedNotificationContent renders single-file live progress and final states', () => {
  const active = buildUploadBatchSummary({
    batchId: 'b1',
    kind: 'single',
    folderName: 'My Cloud',
    items: [
      { key: '1', fileName: 'contract.pdf', folderName: 'My Cloud', size: 1024, progress: 65, status: 'uploading' },
    ],
  });
  const activeNotif = formatConsolidatedNotificationContent(active);
  assert.equal(activeNotif.ongoing, true);
  assert.match(activeNotif.title, /contract\.pdf/);
  assert.match(activeNotif.body, /65%/);

  const done = buildUploadBatchSummary({
    batchId: 'b1',
    kind: 'single',
    folderName: 'My Cloud',
    items: [
      { key: '1', fileName: 'contract.pdf', folderName: 'My Cloud', size: 1024, progress: 100, status: 'completed' },
    ],
  });
  const doneNotif = formatConsolidatedNotificationContent(done);
  assert.equal(doneNotif.ongoing, false);
  assert.match(doneNotif.title, /Complete/);

  const updated = buildUploadBatchSummary({
    batchId: 'b1',
    kind: 'single',
    folderName: 'Camera',
    items: [
      { key: '1', fileName: 'IMG_1.jpg', folderName: 'Camera', size: 1024, progress: 100, status: 'updated' },
    ],
  });
  const updatedNotif = formatConsolidatedNotificationContent(updated);
  assert.equal(updatedNotif.ongoing, false);
  assert.match(updatedNotif.title, /Updated/);
});

test('formatConsolidatedNotificationContent consolidates multiple files and folders with per-file expandable lines', () => {
  const summary = buildUploadBatchSummary({
    batchId: 'b_multi',
    kind: 'folder',
    folderName: 'Camera',
    items: [
      { key: '1', fileName: 'IMG_01.jpg', folderName: 'Camera', size: 1000, progress: 100, status: 'completed' },
      { key: '2', fileName: 'IMG_02.jpg', folderName: 'Camera', size: 1000, progress: 100, status: 'updated' },
      { key: '3', fileName: 'IMG_03.jpg', folderName: 'Camera', size: 1000, progress: 50, status: 'uploading' },
      { key: '4', fileName: 'IMG_04.jpg', folderName: 'Camera', size: 1000, progress: 0, status: 'pending' },
      { key: '5', fileName: 'IMG_05.jpg', folderName: 'Camera', size: 1000, progress: 0, status: 'failed', error: 'Timeout' },
    ],
  });

  assert.equal(summary.totalCount, 5);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.updatedCount, 1);
  assert.equal(summary.uploadingCount, 1);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.failedCount, 1);
  assert.equal(summary.overallProgress, 50);
  assert.equal(summary.currentFileName, 'IMG_03.jpg');
  assert.equal(summary.isActive, true);

  const notif = formatConsolidatedNotificationContent(summary);
  assert.equal(notif.ongoing, true);
  assert.match(notif.title, /Backup · Camera · 50% \(2\/5\)/);
  assert.match(notif.body, /Total 5 · Done 1 · Updated 1 · Uploading 1 · Pending 1 · Failed 1/);
  assert.match(notif.body, /Current: IMG_03\.jpg/);
  assert.match(notif.body, /IMG_03\.jpg — Uploading 50%/);
  assert.match(notif.body, /IMG_05\.jpg — Failed \(Timeout\)/);
  assert.match(notif.body, /IMG_04\.jpg — Pending/);
});
