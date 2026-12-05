import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMimeType,
  formatBytes,
  parseCaptionMetadata,
  serializeCaptionMetadata,
  TELEGRAM_CAPTION_LIMIT,
} from './metadata';
import {
  computeSha256Hex,
  decryptAtRest,
  encryptAtRest,
  generateVaultKeyBase64,
} from './vaultCrypto';
import {
  buildFolderBreadcrumbs,
  computeAccountUploadLimits,
  filterAndSortFiles,
  planLruCacheEviction,
  reconcileChannelSync,
} from './syncEngine';

test('serializeCaptionMetadata validates and parses round-trip within 1024-char Telegram limit', () => {
  const { caption, requiresSidecarManifest } = serializeCaptionMetadata({
    schemaVersion: 1,
    type: 'file',
    fileId: 'file-1',
    fileName: 'vacation_2026.mp4',
    folderId: 'folder-videos',
    mimeType: 'video/mp4',
    fileSize: 104857600,
    checksum: 'abcdef1234567890',
    uploadedAt: '2026-11-28T10:00:00.000Z',
  });

  assert.equal(requiresSidecarManifest, false);
  assert.ok(caption.length <= TELEGRAM_CAPTION_LIMIT);

  const parsed = parseCaptionMetadata(caption);
  assert.ok(parsed);
  assert.equal(parsed.type, 'file');
  if (parsed.type === 'file') {
    assert.equal(parsed.fileName, 'vacation_2026.mp4');
    assert.equal(parsed.fileSize, 104857600);
  }
});

test('parseCaptionMetadata rejects non-schema captions safely', () => {
  assert.equal(parseCaptionMetadata('Just a regular Telegram message'), null);
  assert.equal(parseCaptionMetadata('{"schemaVersion": 99, "type": "file"}'), null);
});

test('AES-256-GCM at-rest encryption and SHA-256 checksum round-trip cleanly', async () => {
  const key = await generateVaultKeyBase64();
  const secretPayload = JSON.stringify({ fileName: 'passport_scan.pdf', folderId: 'docs-personal' });

  const encrypted = await encryptAtRest(secretPayload, key);
  assert.equal(encrypted.alg, 'AES-GCM-256');
  assert.ok(!encrypted.ct.includes('passport_scan'));

  const decrypted = await decryptAtRest(encrypted, key);
  assert.equal(decrypted, secretPayload);

  const hash = await computeSha256Hex(new TextEncoder().encode('hello-televault'));
  assert.equal(hash.length, 64);
});

test('reconcileChannelSync prevents deleted files from reappearing using tombstones', () => {
  const result = reconcileChannelSync({
    localFolders: [],
    localFiles: [
      {
        id: 'file-old',
        folderId: 'root',
        fileName: 'draft.pdf',
        mimeType: 'application/pdf',
        fileSize: 2048,
        telegramMessageId: 10,
        telegramChannelId: '-100123456789',
        checksum: '12345678',
        thumbnailDataUrl: null,
        localCacheKey: null,
        uploadedAt: '2026-11-28T09:00:00.000Z',
        updatedAt: '2026-11-28T09:00:00.000Z',
        deletedAt: null,
        syncStatus: 'synced',
      },
    ],
    localTombstones: [],
    remoteMessages: [
      {
        messageId: 11,
        channelId: '-100123456789',
        date: '2026-11-28T10:00:00.000Z',
        hasDocument: false,
        caption: JSON.stringify({
          schemaVersion: 1,
          type: 'tombstone',
          targetType: 'file',
          targetId: 'file-old',
          deletedAt: '2026-11-28T10:00:00.000Z',
        }),
      },
      {
        messageId: 12,
        channelId: '-100123456789',
        date: '2026-11-28T10:05:00.000Z',
        hasDocument: true,
        caption: JSON.stringify({
          schemaVersion: 1,
          type: 'file',
          fileId: 'file-new',
          fileName: 'contract.pdf',
          folderId: 'root',
          mimeType: 'application/pdf',
          fileSize: 4096,
          checksum: 'deadbeef1234',
          uploadedAt: '2026-11-28T10:05:00.000Z',
        }),
      },
    ],
    lastSyncedMessageId: 10,
  });

  assert.equal(result.highestMessageId, 12);
  assert.equal(result.addedFilesCount, 1);
  assert.equal(result.appliedTombstonesCount, 1);

  const visible = filterAndSortFiles(result.files, { sortField: 'name', sortDirection: 'asc' });
  assert.equal(visible.length, 1);
  assert.equal(visible[0].id, 'file-new');
});

test('planLruCacheEviction evicts oldest entries beyond budget', () => {
  const plan = planLruCacheEviction(
    [
      { fileId: 'f1', sizeBytes: 600, lastAccessedAt: 100 },
      { fileId: 'f2', sizeBytes: 500, lastAccessedAt: 300 },
      { fileId: 'f3', sizeBytes: 400, lastAccessedAt: 200 },
    ],
    1000
  );

  assert.deepEqual(plan.keepIds, ['f2', 'f3']);
  assert.deepEqual(plan.evictIds, ['f1']);
  assert.equal(plan.freedBytes, 600);
});

test('computeAccountUploadLimits derives dynamic limits from Telegram config', () => {
  const standard = computeAccountUploadLimits({ isPremium: false });
  const premium = computeAccountUploadLimits({ isPremium: true });
  assert.equal(standard.maxUploadBytes, 4000 * 512 * 1024);
  assert.equal(premium.maxUploadBytes, 8000 * 512 * 1024);
});

test('buildFolderBreadcrumbs and classifyMimeType return accurate hierarchy and categories', () => {
  const crumbs = buildFolderBreadcrumbs(
    [
      {
        id: 'photos',
        name: 'Photos',
        parentId: null,
        telegramMessageId: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        deletedAt: null,
        syncStatus: 'synced',
      },
      {
        id: 'travel',
        name: 'Travel',
        parentId: 'photos',
        telegramMessageId: 2,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        deletedAt: null,
        syncStatus: 'synced',
      },
    ],
    'travel'
  );
  assert.deepEqual(
    crumbs.map((c) => c.name),
    ['Photos', 'Travel']
  );
  assert.equal(classifyMimeType('image/jpeg', 'pic.jpg'), 'images');
  assert.equal(classifyMimeType('application/pdf', 'doc.pdf'), 'documents');
  assert.equal(formatBytes(1048576), '1.0 MB');
});

test('pruneLocalFileMetadata keeps latest N active files and clamps limit bounds', async () => {
  const { pruneLocalFileMetadata, sanitizeLocalMetadataLimit } = await import('./syncEngine');
  assert.equal(sanitizeLocalMetadataLimit(1), 5);
  assert.equal(sanitizeLocalMetadataLimit(99999), 5000);
  assert.equal(sanitizeLocalMetadataLimit(NaN), 50);

  const sampleFiles = Array.from({ length: 8 }, (_, idx) => ({
    id: `f_${idx + 1}`,
    folderId: 'root',
    fileName: `file_${idx + 1}.bin`,
    mimeType: 'application/octet-stream',
    fileSize: 1024,
    telegramMessageId: idx + 100,
    telegramChannelId: '-1001',
    checksum: 'abcd',
    thumbnailDataUrl: null,
    localCacheKey: null,
    uploadedAt: new Date(2026, 10, 1, 0, idx).toISOString(),
    updatedAt: new Date(2026, 10, 1, 0, idx).toISOString(),
    deletedAt: null,
    syncStatus: 'synced' as const,
  }));

  const pruned = pruneLocalFileMetadata(sampleFiles, 5);
  assert.equal(pruned.prunedCount, 3);
  assert.equal(pruned.keptFiles.length, 5);
  assert.deepEqual(
    pruned.keptFiles.map((f) => f.id),
    ['f_8', 'f_7', 'f_6', 'f_5', 'f_4']
  );
  assert.equal(pruned.oldestKeptMessageId, 103);
});

test('reconcileChannelSync applies object_meta, restore events, prefix/suffix filter, and hold-safe lifecycle rules', async () => {
  const { evaluateLifecycleRules } = await import('./syncEngine');
  const res = reconcileChannelSync({
    localFolders: [
      {
        id: 'fld-docs',
        name: 'Docs',
        parentId: null,
        telegramMessageId: 1,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        deletedAt: null,
        syncStatus: 'synced',
      },
    ],
    localFiles: [
      {
        id: 'obj-1',
        folderId: 'fld-docs',
        fileName: 'report_q4.pdf',
        mimeType: 'application/pdf',
        fileSize: 2048,
        telegramMessageId: 10,
        telegramChannelId: '-1001',
        checksum: 'abcdef01',
        thumbnailDataUrl: null,
        localCacheKey: null,
        uploadedAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        deletedAt: '2026-10-02T00:00:00.000Z',
        syncStatus: 'synced',
      },
    ],
    localTombstones: [
      {
        targetType: 'file',
        targetId: 'obj-1',
        deletedAt: '2026-10-02T00:00:00.000Z',
      },
    ],
    remoteMessages: [
      {
        messageId: 12,
        channelId: '-1001',
        date: '2026-10-03T00:00:00.000Z',
        hasDocument: false,
        caption: JSON.stringify({
          schemaVersion: 1,
          type: 'restore',
          targetType: 'file',
          targetId: 'obj-1',
          restoredAt: '2026-10-03T00:00:00.000Z',
        }),
      },
      {
        messageId: 13,
        channelId: '-1001',
        date: '2026-10-04T00:00:00.000Z',
        hasDocument: false,
        caption: JSON.stringify({
          schemaVersion: 1,
          type: 'object_meta',
          fileId: 'obj-1',
          cacheControl: 'private, max-age=3600',
          customMetadata: { team: 'finance' },
          temporaryHold: true,
          updatedAt: '2026-10-04T00:00:00.000Z',
        }),
      },
    ],
    lastSyncedMessageId: 10,
  });

  assert.equal(res.tombstones.length, 0);
  const restored = res.files.find((f) => f.id === 'obj-1');
  assert.ok(restored);
  assert.equal(restored.deletedAt, null);
  assert.equal(restored.temporaryHold, true);
  assert.equal(restored.cacheControl, 'private, max-age=3600');
  assert.deepEqual(restored.customMetadata, { team: 'finance' });
  assert.equal(restored.telegramMessageId, 10);

  const byPrefix = filterAndSortFiles(res.files, {
    prefixFilter: 'report_',
    suffixFilter: '.pdf',
    holdOnly: true,
  });
  assert.equal(byPrefix.length, 1);

  const lifecycle = evaluateLifecycleRules(
    res.files,
    [
      {
        id: 'rule-1',
        folderId: 'fld-docs',
        folderName: 'Docs/',
        action: 'soft_delete',
        expireAfterDays: 10,
        enabled: true,
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    ],
    new Date('2026-11-29T00:00:00.000Z').getTime()
  );
  assert.deepEqual(lifecycle.eligibleFileIds, []);
  assert.deepEqual(lifecycle.skippedHeldIds, ['obj-1']);
});

test('reconcileChannelSync ingests direct Telegram photos and documents into root with deterministic IDs and supports two-way deletion', async () => {
  const { applyDeletedTelegramMessageIds, buildDirectTelegramFileId } = await import('./syncEngine');

  const res = reconcileChannelSync({
    localFolders: [],
    localFiles: [],
    localTombstones: [],
    remoteMessages: [
      {
        messageId: 401,
        channelId: '-100999',
        caption: '',
        date: '2026-11-29T08:00:00.000Z',
        hasDocument: false,
        hasPhoto: true,
        mediaKind: 'photo',
        photoSizeBytes: 84512,
      },
      {
        messageId: 402,
        channelId: '-100999',
        caption: 'Quarterly deck from Telegram desktop',
        date: '2026-11-29T08:05:00.000Z',
        hasDocument: true,
        hasPhoto: false,
        mediaKind: 'document',
        documentFileName: 'Q4_Deck.pdf',
        documentMimeType: 'application/pdf',
        documentSize: 512000,
      },
      {
        messageId: 403,
        channelId: '-100999',
        caption: JSON.stringify({
          schemaVersion: 1,
          type: 'object_meta',
          fileId: buildDirectTelegramFileId('-100999', 402),
          temporaryHold: true,
          updatedAt: '2026-11-29T08:06:00.000Z',
        }),
        date: '2026-11-29T08:06:00.000Z',
        hasDocument: false,
      },
    ],
    lastSyncedMessageId: 0,
  });

  assert.equal(res.addedFilesCount, 2);
  const photo = res.files.find((f) => f.id === 'tg_-100999_401');
  const deck = res.files.find((f) => f.id === 'tg_-100999_402');

  assert.ok(photo);
  assert.equal(photo.folderId, 'root');
  assert.equal(photo.fileName, 'photo_401.jpg');
  assert.equal(photo.mimeType, 'image/jpeg');
  assert.equal(photo.sourceType, 'telegram_direct');
  assert.equal(photo.mediaKind, 'photo');
  assert.equal(classifyMimeType(photo.mimeType, photo.fileName), 'images');

  assert.ok(deck);
  assert.equal(deck.folderId, 'root');
  assert.equal(deck.fileName, 'Q4_Deck.pdf');
  assert.equal(deck.sourceType, 'telegram_direct');
  assert.equal(deck.temporaryHold, true);
  assert.equal(deck.customMetadata?.telegramCaption, 'Quarterly deck from Telegram desktop');

  const afterTelegramDelete = applyDeletedTelegramMessageIds({
    files: res.files,
    tombstones: res.tombstones,
    deletedMessageIds: [401],
  });
  assert.equal(afterTelegramDelete.removedCount, 1);
  assert.deepEqual(afterTelegramDelete.removedFileIds, ['tg_-100999_401']);
  assert.equal(afterTelegramDelete.files.length, 1);
  assert.equal(afterTelegramDelete.files[0].id, 'tg_-100999_402');
});



