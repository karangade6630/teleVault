import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytes,
  formatSpeed,
  formatDurationSeconds,
  classifyMimeType,
  isTextPreviewable,
  buildFolderBreadcrumbs,
  buildFolderPathMap,
} from '../formatters';
import {
  encodeCaptionMetadata,
  decodeCaptionMetadata,
  METADATA_SCHEMA_VERSION,
} from '../../validators/metadataSchema';
import { hasValidStrippedPhotoHeader, strippedPhotoToJpg } from '../strippedPhoto';
import {
  decodeBase64ToTelegramBuffer,
  toTelegramBuffer,
} from '../../services/telegram/telegramBuffer';
import type { VaultFolder } from '../../types/domain';

test('formatBytes formats byte sizes cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1024 * 1024 * 2.5), '2.5 MB');
  assert.equal(formatBytes(null), '0 B');
});

test('formatSpeed and formatDurationSeconds format values', () => {
  assert.equal(formatSpeed(0), '0 KB/s');
  assert.equal(formatSpeed(2048), '2.0 KB/s');
  assert.equal(formatDurationSeconds(0), '0:00');
  assert.equal(formatDurationSeconds(125), '2:05');
});

test('classifyMimeType maps mime types and filenames', () => {
  assert.equal(classifyMimeType('image/jpeg', 'photo.jpg'), 'image');
  assert.equal(classifyMimeType('application/octet-stream', 'clip.mp4'), 'video');
  assert.equal(classifyMimeType('audio/mpeg', 'track.mp3'), 'audio');
  assert.equal(classifyMimeType('application/pdf', 'report.pdf'), 'document');
  assert.equal(isTextPreviewable('application/json', 'config.json'), true);
  assert.equal(isTextPreviewable('application/pdf', 'doc.pdf'), false);
});

test('buildFolderBreadcrumbs and buildFolderPathMap resolve nested hierarchy', () => {
  const folders: VaultFolder[] = [
    {
      id: 'root',
      name: 'My Cloud',
      parent_id: null,
      telegram_message_id: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
      sync_status: 'synced',
    },
    {
      id: 'work',
      name: 'Work',
      parent_id: 'root',
      telegram_message_id: 10,
      created_at: '2026-01-02T00:00:00.000Z',
      updated_at: '2026-01-02T00:00:00.000Z',
      deleted_at: null,
      sync_status: 'synced',
    },
    {
      id: 'q4',
      name: 'Q4 Reports',
      parent_id: 'work',
      telegram_message_id: 11,
      created_at: '2026-01-03T00:00:00.000Z',
      updated_at: '2026-01-03T00:00:00.000Z',
      deleted_at: null,
      sync_status: 'synced',
    },
  ];

  const trail = buildFolderBreadcrumbs(folders, 'q4');
  assert.deepEqual(
    trail.map((f) => f.name),
    ['My Cloud', 'Work', 'Q4 Reports']
  );

  const pathMap = buildFolderPathMap(folders);
  assert.equal(pathMap.get('q4'), 'My Cloud / Work / Q4 Reports');
});

test('encodeCaptionMetadata and decodeCaptionMetadata round-trip and compact long file names', () => {
  const iso = '2026-01-01T00:00:00.000Z';
  const payload = {
    schemaVersion: METADATA_SCHEMA_VERSION,
    type: 'file' as const,
    fileId: 'file_123',
    fileName: `${'a'.repeat(250)}.pdf`,
    folderId: 'root',
    mimeType: 'application/pdf',
    fileSize: 4096,
    checksum: 'abcd1234efgh5678',
    uploadedAt: iso,
    temporaryHold: true,
    customMetadata: {
      department: 'engineering',
      veryLongField: 'x'.repeat(110),
    },
  };

  const encoded = encodeCaptionMetadata(payload);
  assert.ok(encoded.length <= 1024);

  const decoded = decodeCaptionMetadata(encoded);
  assert.ok(decoded !== null);
  assert.equal(decoded?.type, 'file');
  if (decoded?.type === 'file') {
    assert.equal(decoded.fileId, 'file_123');
    assert.equal(decoded.temporaryHold, true);
  }
});

test('strippedPhotoToJpg wraps Telegram stripped bytes with valid JPEG header, dimensions, and EOI', () => {
  const raw = new Uint8Array([1, 24, 40, 0xaa, 0xbb, 0xcc]);
  assert.equal(hasValidStrippedPhotoHeader(raw), true);

  const jpg = strippedPhotoToJpg(raw);
  assert.equal(jpg[0], 0xff);
  assert.equal(jpg[1], 0xd8);
  assert.equal(jpg[164], 24);
  assert.equal(jpg[166], 40);
  assert.equal(jpg[jpg.length - 2], 0xff);
  assert.equal(jpg[jpg.length - 1], 0xd9);
  assert.equal(jpg.length, 622 + 3 + 2);

  const invalid = new Uint8Array([2, 10, 10, 0x01]);
  assert.equal(hasValidStrippedPhotoHeader(invalid), false);
  assert.deepEqual(Array.from(strippedPhotoToJpg(invalid)), [2, 10, 10, 0x01]);
});

test('toTelegramBuffer normalizes Uint8Array, ArrayBuffer, and foreign Buffer into active global Buffer', () => {
  const u8 = new Uint8Array([1, 2, 3, 4]);
  const b1 = toTelegramBuffer(u8);
  assert.equal(b1 instanceof globalThis.Buffer, true);
  assert.deepEqual(Array.from(b1), [1, 2, 3, 4]);

  const b2 = toTelegramBuffer(u8.buffer);
  assert.equal(b2 instanceof globalThis.Buffer, true);
  assert.deepEqual(Array.from(b2), [1, 2, 3, 4]);

  const b3 = decodeBase64ToTelegramBuffer('AQID');
  assert.equal(b3 instanceof globalThis.Buffer, true);
  assert.deepEqual(Array.from(b3), [1, 2, 3]);
});

import {
  formatDriveDate,
  classifyDetailedMediaKind,
  matchesFileCategory,
  getEffectiveCaptureTimestamp,
  groupFilesByMonthYear,
} from '../formatters';
import type { VaultFile } from '../../types/domain';

test('formatDriveDate gives Drive-style labels', () => {
  const now = new Date(2026, 11, 1, 10, 0, 0);
  assert.equal(formatDriveDate(new Date(2026, 11, 1, 1, 0).toISOString(), now), 'Today');
  assert.equal(formatDriveDate(new Date(2026, 10, 30, 23, 0).toISOString(), now), 'Yesterday');
  assert.equal(formatDriveDate(new Date(2026, 10, 3).toISOString(), now), 'Nov 3');
  assert.equal(formatDriveDate(new Date(2025, 5, 9).toISOString(), now), 'Jun 9, 2025');
  assert.equal(formatDriveDate('not-a-date', now), '');
  assert.equal(formatDriveDate(null, now), '');
});

function makeTestFile(overrides: Partial<VaultFile>): VaultFile {
  return {
    id: 'f1',
    folder_id: 'root',
    file_name: 'photo.jpg',
    mime_type: 'image/jpeg',
    file_size: 100,
    telegram_message_id: 10,
    telegram_channel_id: 'ch1',
    checksum: 'chk',
    thumbnail_path: null,
    uploaded_at: '2026-11-15T10:00:00.000Z',
    updated_at: '2026-11-15T10:00:00.000Z',
    deleted_at: null,
    sync_status: 'synced',
    cacheControl: '',
    customMetadata: {},
    temporaryHold: false,
    sourceType: 'app',
    mediaKind: 'photo',
    ...overrides,
  };
}

test('classifyDetailedMediaKind and matchesFileCategory separate PDFs, Docs, and Other', () => {
  assert.equal(classifyDetailedMediaKind('application/pdf', 'invoice.pdf'), 'pdf');
  assert.equal(classifyDetailedMediaKind('text/plain', 'notes.txt'), 'document');
  assert.equal(classifyDetailedMediaKind('application/zip', 'archive.zip'), 'other');
  assert.equal(matchesFileCategory(makeTestFile({ file_name: 'invoice.pdf', mime_type: 'application/pdf' }), 'pdf'), true);
  assert.equal(matchesFileCategory(makeTestFile({ file_name: 'invoice.pdf', mime_type: 'application/pdf' }), 'document'), false);
  assert.equal(matchesFileCategory(makeTestFile({ file_name: 'notes.txt', mime_type: 'text/plain' }), 'document'), true);
});

test('groupFilesByMonthYear groups by capture metadata falling back to uploaded_at', () => {
  const f1 = makeTestFile({
    id: 'f1',
    uploaded_at: '2026-12-02T12:00:00.000Z',
    customMetadata: { capture_date: '2026-10-05T08:00:00.000Z' },
  });
  const f2 = makeTestFile({
    id: 'f2',
    uploaded_at: '2026-12-03T12:00:00.000Z',
    customMetadata: { capture_date: '2026-12-03T12:00:00.000Z' },
  });
  const f3 = makeTestFile({
    id: 'f3',
    uploaded_at: '2026-10-20T12:00:00.000Z',
    customMetadata: { capture_date: '2026-10-20T12:00:00.000Z' },
  });

  assert.equal(getEffectiveCaptureTimestamp(f1), Date.parse('2026-10-05T08:00:00.000Z'));

  const descGroups = groupFilesByMonthYear([f1, f2, f3], 'desc');
  assert.equal(descGroups.length, 2);
  assert.equal(descGroups[0]?.label, 'December 2026');
  assert.deepEqual(descGroups[0]?.files.map((f) => f.id), ['f2']);
  assert.equal(descGroups[1]?.label, 'October 2026');
  assert.deepEqual(descGroups[1]?.files.map((f) => f.id), ['f1', 'f3']);

  const ascGroups = groupFilesByMonthYear([f1, f2, f3], 'asc');
  assert.equal(ascGroups[0]?.label, 'October 2026');
  assert.equal(ascGroups[1]?.label, 'December 2026');

  // Test toggle to upload_date source
  const uploadGroups = groupFilesByMonthYear([f1, f2, f3], 'desc', 'upload_date');
  assert.equal(uploadGroups[0]?.label, 'December 2026');
  assert.deepEqual(uploadGroups[0]?.files.map((f) => f.id), ['f1', 'f2']);
  assert.equal(uploadGroups[1]?.label, 'October 2026');
  assert.deepEqual(uploadGroups[1]?.files.map((f) => f.id), ['f3']);
});


