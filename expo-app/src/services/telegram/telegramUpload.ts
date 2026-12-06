import * as FileSystem from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import { Api } from 'telegram';
import { Buffer } from 'buffer';
import bigInt from 'big-integer';
import {
  BIG_FILE_THRESHOLD_BYTES,
  DEFAULT_UPLOAD_CONCURRENCY,
  TELEGRAM_PART_SIZE_BYTES,
} from '../../constants/telegram';
import type {
  AccountUploadLimits,
  StorageChannel,
  TransferCheckpoint,
} from '../../types/domain';
import { encodeCaptionMetadata } from '../../validators/metadataSchema';
import {
  getTelegramClient,
  isAuthInvalidTelegramError,
  isTransientTelegramError,
  normalizeTelegramError,
  resetTelegramClient,
  TelegramServiceError,
  toTelegramError,
  withTelegramRetry,
} from './telegramClient';
import { cacheTelegramMessage } from './messageCache';
import { toTelegramBuffer } from './telegramBuffer';

function throwIfAborted(signal?: AbortSignal): void {
  if (signal && signal.aborted) {
    throw new Error('UPLOAD_CANCELLED');
  }
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(new Error('UPLOAD_CANCELLED'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (!settled) {
        settled = true;
        reject(new Error('UPLOAD_CANCELLED'));
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        if (!settled) {
          settled = true;
          resolve(val);
        }
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    );
  });
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal && signal.aborted) {
    return Promise.reject(new Error('UPLOAD_CANCELLED'));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('UPLOAD_CANCELLED'));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchAccountUploadLimits(isPremium = false): Promise<AccountUploadLimits> {
  return withTelegramRetry(async (client) => {
    const cfg = (await client.invoke(new Api.help.GetConfig())) as unknown as {
      premiumUploadMaxFileparts?: number;
      defaultUploadMaxFileparts?: number;
    };
    const maxParts = isPremium
      ? cfg.premiumUploadMaxFileparts || 8000
      : cfg.defaultUploadMaxFileparts || 4000;

    return {
      isPremium,
      maxFileParts: maxParts,
      partSizeBytes: TELEGRAM_PART_SIZE_BYTES,
      maxUploadBytes: maxParts * TELEGRAM_PART_SIZE_BYTES,
    };
  });
}

export interface UploadProgressEvent {
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBytesPerSec: number;
  partCompleted: number;
  totalParts: number;
  telegramFileId: string;
}

export async function uploadFileToChannel(params: {
  fileUri: string;
  fileId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  folderId: string;
  channel: StorageChannel;
  thumbBuffer?: Buffer | null;
  mediaWidth?: number;
  mediaHeight?: number;
  onProgress?: (event: UploadProgressEvent) => void;
  onCheckpoint?: (checkpoint: TransferCheckpoint) => void;
  abortSignal?: AbortSignal;
  resumeFromPart?: number;
  existingTelegramFileId?: string;
  capturedAt?: string | null;
  sourceModifiedAt?: string | null;
  /** Parallel part streams for this file (adaptive: higher when charging, lower on low battery). */
  partConcurrency?: number;
}): Promise<{
  telegramMessageId: number;
  checksum: string;
  uploadedAt: string;
}> {
  const {
    fileUri,
    fileId,
    fileName,
    mimeType,
    fileSize,
    folderId,
    channel,
    thumbBuffer,
    mediaWidth,
    mediaHeight,
    onProgress,
    onCheckpoint,
    abortSignal,
    resumeFromPart = 0,
    existingTelegramFileId,
    capturedAt,
    sourceModifiedAt,
    partConcurrency = DEFAULT_UPLOAD_CONCURRENCY,
  } = params;

  throwIfAborted(abortSignal);
  await raceWithAbort(getTelegramClient(), abortSignal);
  throwIfAborted(abortSignal);

  let tempFallbackUri: string | null = null;
  let effectiveUri = fileUri;
  let sourceFile = new FileSystem.File(effectiveUri);

  if (!effectiveUri.startsWith('file://') || !sourceFile.exists) {
    const cacheBase = LegacyFileSystem.cacheDirectory;
    if (cacheBase) {
      const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      tempFallbackUri = `${cacheBase}tg_up_${fileId}_${safeName}`;
      try {
        await LegacyFileSystem.copyAsync({ from: fileUri, to: tempFallbackUri });
        effectiveUri = tempFallbackUri;
        sourceFile = new FileSystem.File(effectiveUri);
      } catch {
        tempFallbackUri = null;
      }
    }
  }

  try {
    if (!sourceFile.exists) {
      throw new TelegramServiceError('FILE_NOT_FOUND', 'Selected local file could not be read or permission was lost.');
    }
    const actualSize = Number(sourceFile.size ?? fileSize ?? 0);
    if (!Number.isFinite(actualSize) || actualSize <= 0) {
      throw new TelegramServiceError('EMPTY_FILE', 'Cannot upload an empty (0-byte) file.');
    }

    const safeFileSize = Math.max(1, actualSize);
    const isBigFile = safeFileSize > BIG_FILE_THRESHOLD_BYTES;
    const totalParts = Math.max(1, Math.ceil(safeFileSize / TELEGRAM_PART_SIZE_BYTES));
  const telegramFileId = existingTelegramFileId
    ? bigInt(existingTelegramFileId)
    : bigInt.randBetween('100000000000', '999999999999999');

  const safeStartPart = Math.min(Math.max(0, resumeFromPart), totalParts);
  let uploadedBytes = Math.min(safeFileSize, safeStartPart * TELEGRAM_PART_SIZE_BYTES);
  const startedAt = Date.now();
  let nextPart = safeStartPart;
  // With several parts in flight they can finish out of order. A checkpoint must only ever claim the
  // contiguous prefix of finished parts, otherwise a resume would skip a part that never completed.
  const donePartSet = new Set<number>();
  let contiguousDone = safeStartPart;
  let lastCheckpointPart = -1;

  async function uploadWorker(): Promise<void> {
    const workerHandle = sourceFile.open(FileSystem.FileMode.ReadOnly);
    try {
      while (nextPart < totalParts) {
        throwIfAborted(abortSignal);
        const currentPart = nextPart++;
        const offset = currentPart * TELEGRAM_PART_SIZE_BYTES;
        const length = Math.min(TELEGRAM_PART_SIZE_BYTES, safeFileSize - offset);
        if (length <= 0) break;

        workerHandle.offset = offset;
        const chunkBytes = await workerHandle.readBytes(length);
        throwIfAborted(abortSignal);
        const buffer = toTelegramBuffer(chunkBytes);

        let attempts = 0;
        while (attempts < 4) {
          throwIfAborted(abortSignal);
          try {
            const activeClient = await raceWithAbort(getTelegramClient(), abortSignal);
            if (isBigFile) {
              await raceWithAbort(
                activeClient.invoke(
                  new Api.upload.SaveBigFilePart({
                    fileId: telegramFileId,
                    filePart: currentPart,
                    fileTotalParts: totalParts,
                    bytes: buffer,
                  })
                ),
                abortSignal
              );
            } else {
              await raceWithAbort(
                activeClient.invoke(
                  new Api.upload.SaveFilePart({
                    fileId: telegramFileId,
                    filePart: currentPart,
                    bytes: buffer,
                  })
                ),
                abortSignal
              );
            }
            break;
          } catch (err) {
            if (
              (abortSignal && abortSignal.aborted) ||
              (err instanceof Error && err.message === 'UPLOAD_CANCELLED')
            ) {
              throw new Error('UPLOAD_CANCELLED');
            }
            if (isAuthInvalidTelegramError(err)) {
              await resetTelegramClient();
              throw toTelegramError(err);
            }
            const normalized = normalizeTelegramError(err);
            if (normalized.code === 'FLOOD_WAIT') {
              await sleepWithAbort(((normalized.waitSeconds ?? 5) + 1) * 1000, abortSignal);
              attempts++;
              continue;
            }
            attempts++;
            if (isTransientTelegramError(err)) {
              await resetTelegramClient();
            }
            if (attempts >= 4) throw toTelegramError(err);
            await sleepWithAbort(1000 * attempts, abortSignal);
          }
        }

        throwIfAborted(abortSignal);
        uploadedBytes += length;
        const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
        const speedBytesPerSec = Math.max(
          0,
          (uploadedBytes - safeStartPart * TELEGRAM_PART_SIZE_BYTES) / elapsedSec
        );
        donePartSet.add(currentPart);
        while (donePartSet.has(contiguousDone)) {
          donePartSet.delete(contiguousDone);
          contiguousDone += 1;
        }
        const partCompleted = Math.min(totalParts, contiguousDone);

        if (!abortSignal || !abortSignal.aborted) {
          onProgress?.({
            uploadedBytes,
            totalBytes: safeFileSize,
            percent: Math.min(100, (uploadedBytes / safeFileSize) * 100),
            speedBytesPerSec,
            partCompleted,
            totalParts,
            telegramFileId: telegramFileId.toString(),
          });

          if (
            partCompleted !== lastCheckpointPart &&
            (partCompleted % 4 === 0 || partCompleted === totalParts)
          ) {
            lastCheckpointPart = partCompleted;
            onCheckpoint?.({
              telegramFileId: telegramFileId.toString(),
              partCompleted,
              totalParts,
              uploadedBytes,
            });
          }
        }
      }
    } finally {
      workerHandle.close();
    }
  }

  const workerCount = Math.max(1, Math.min(6, Math.floor(partConcurrency), totalParts - safeStartPart || 1));
  const workers = Array.from({ length: workerCount }, () => uploadWorker());
  await raceWithAbort(Promise.all(workers), abortSignal);

  throwIfAborted(abortSignal);
  const checksum = await raceWithAbort(
    Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      `${fileId}:${fileName}:${safeFileSize}`
    ),
    abortSignal
  );
  throwIfAborted(abortSignal);

  const uploadedAt = new Date().toISOString();
  const caption = encodeCaptionMetadata({
    schemaVersion: 1,
    type: 'file',
    fileId,
    fileName,
    folderId,
    mimeType,
    fileSize: safeFileSize,
    checksum,
    uploadedAt,
    capturedAt: capturedAt || undefined,
    sourceModifiedAt: sourceModifiedAt || undefined,
    temporaryHold: false,
  });

  const inputFile = isBigFile
    ? new Api.InputFileBig({ id: telegramFileId, parts: totalParts, name: fileName })
    : new Api.InputFile({ id: telegramFileId, parts: totalParts, name: fileName, md5Checksum: '' });

  const inputChannel = new Api.InputChannel({
    channelId: bigInt(channel.channelId),
    accessHash: bigInt(channel.accessHash),
  });

  // GramJS `uploads.js` expects Buffer with `.name` for `thumb` (`CustomFile` fails Buffer.isBuffer)
  let thumbParam: (Buffer & { name?: string }) | undefined;
  if (thumbBuffer && thumbBuffer.length > 0) {
    const namedThumb = toTelegramBuffer(thumbBuffer) as Buffer & { name?: string };
    namedThumb.name = 'thumb.jpg';
    thumbParam = namedThumb;
  }

  const attributes: Api.TypeDocumentAttribute[] = [
    new Api.DocumentAttributeFilename({ fileName }),
  ];
  const w = Number(mediaWidth || 0);
  const h = Number(mediaHeight || 0);
  if (mimeType.startsWith('image/') && w > 0 && h > 0) {
    attributes.push(new Api.DocumentAttributeImageSize({ w, h }));
  } else if (mimeType.startsWith('video/') && w > 0 && h > 0) {
    attributes.push(
      new Api.DocumentAttributeVideo({
        duration: 0,
        w,
        h,
        supportsStreaming: true,
      })
    );
  }

  const sentMessage = await withTelegramRetry(
    (activeClient) =>
      raceWithAbort(
        activeClient.sendFile(inputChannel, {
          file: inputFile,
          caption,
          forceDocument: true,
          supportsStreaming: mimeType.startsWith('video/'),
          attributes,
          thumb: thumbParam,
        }),
        abortSignal
      ),
    { abortSignal }
  );

  cacheTelegramMessage(channel.channelId, sentMessage);

  return {
    telegramMessageId: sentMessage.id,
    checksum,
    uploadedAt,
  };
  } finally {
    if (tempFallbackUri) {
      await LegacyFileSystem.deleteAsync(tempFallbackUri, { idempotent: true }).catch(() => undefined);
    }
  }
}
