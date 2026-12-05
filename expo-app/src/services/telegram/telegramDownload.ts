import { Buffer } from 'buffer';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as MediaLibrary from 'expo-media-library/legacy';
import { Api } from 'telegram';
import bigInt from 'big-integer';
import type { StorageChannel } from '../../types/domain';
import {
  getTelegramClient,
  isTransientTelegramError,
  toTelegramError,
  withTelegramRetry,
} from './telegramClient';
import {
  cacheTelegramMessage,
  getCachedTelegramMessage,
  invalidateCachedTelegramMessage,
} from './messageCache';
import { toTelegramBuffer } from './telegramBuffer';

type ProgressInfo = {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
};

type DownloadSubscriber = {
  onProgress?: (progress: ProgressInfo) => void;
  abortSignal?: AbortSignal;
};

type ActiveDownloadEntry = {
  promise: Promise<string>;
  subscribers: Set<DownloadSubscriber>;
};

const activeDownloads = new Map<string, ActiveDownloadEntry>();

function throwIfAllAborted(subscribers: Set<DownloadSubscriber>): void {
  if (subscribers.size === 0) return;
  const allAborted = Array.from(subscribers).every((s) => Boolean(s.abortSignal?.aborted));
  if (allAborted) {
    throw new Error('DOWNLOAD_CANCELLED');
  }
}

function sleepWithSubscribers(ms: number, subscribers: Set<DownloadSubscriber>): Promise<void> {
  throwIfAllAborted(subscribers);
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        throwIfAllAborted(subscribers);
        resolve();
      } catch (e) {
        reject(e);
      }
    }, ms);
    void timer;
  });
}

type ResolvedMediaTarget = {
  location: Api.TypeInputFileLocation;
  dcId?: number;
  totalBytes: number;
};

function resolveMediaTargetFromMessage(msg: Api.Message): ResolvedMediaTarget | null {
  const media = msg.media as
    | { document?: Api.Document; photo?: Api.Photo }
    | undefined;
  if (!media) return null;

  if (media.document) {
    const doc = media.document;
    const totalBytes = Number(doc.size || 0);
    return {
      location: new Api.InputDocumentFileLocation({
        id: doc.id,
        accessHash: doc.accessHash,
        fileReference: toTelegramBuffer(doc.fileReference),
        thumbSize: '',
      }),
      dcId: doc.dcId,
      totalBytes,
    };
  }

  if (media.photo) {
    const photo = media.photo;
    const sizes = (photo.sizes || []) as Array<{
      className?: string;
      type?: string;
      size?: number;
      sizes?: number[];
      bytes?: Uint8Array;
    }>;

    // Pick largest actual remote photo size (prefer original/large progressive/regular tiers)
    let bestType: string | undefined;
    let bestBytes = 0;
    const priority = ['w', 'y', 'x', 'm', 's'];

    for (const s of sizes) {
      if (!s.type || s.className === 'PhotoStrippedSize' || s.className === 'PhotoPathSize') {
        continue;
      }
      let bytesLen = 0;
      if (typeof s.size === 'number') {
        bytesLen = s.size;
      } else if (Array.isArray(s.sizes) && s.sizes.length > 0) {
        bytesLen = Math.max(...s.sizes);
      }
      if (bytesLen > bestBytes || (!bestType && bytesLen >= 0)) {
        bestBytes = bytesLen;
        bestType = s.type;
      }
    }

    if (!bestType) {
      for (const p of priority) {
        if (sizes.some((s) => s.type === p)) {
          bestType = p;
          break;
        }
      }
    }

    if (bestType && bestBytes > 0) {
      return {
        location: new Api.InputPhotoFileLocation({
          id: photo.id,
          accessHash: photo.accessHash,
          fileReference: toTelegramBuffer(photo.fileReference),
          thumbSize: bestType,
        }),
        dcId: photo.dcId,
        totalBytes: bestBytes,
      };
    }
  }

  return null;
}

async function fetchFreshMessage(
  client: Awaited<ReturnType<typeof getTelegramClient>>,
  channel: StorageChannel,
  telegramMessageId: number,
  forceRefresh = false
): Promise<Api.Message> {
  if (!forceRefresh) {
    const cached = getCachedTelegramMessage(channel.channelId, telegramMessageId);
    if (cached) return cached;
  } else {
    invalidateCachedTelegramMessage(channel.channelId, telegramMessageId);
  }

  const inputChannel = new Api.InputChannel({
    channelId: bigInt(channel.channelId),
    accessHash: bigInt(channel.accessHash),
  });
  const messages = await client.getMessages(inputChannel, { ids: [telegramMessageId] });
  const msg = messages?.[0] as Api.Message | undefined;
  const media = msg?.media as { document?: unknown; photo?: unknown } | undefined;
  if (!msg || (!media?.document && !media?.photo)) {
    throw new Error('File message not found or expired in Telegram storage channel.');
  }
  cacheTelegramMessage(channel.channelId, msg);
  return msg;
}

async function writeBytesToDestination(destinationUri: string, bytes: Uint8Array): Promise<void> {
  const outFile = new FileSystem.File(destinationUri);
  outFile.create({ overwrite: true });
  const handle = outFile.open();
  try {
    handle.offset = 0;
    await handle.writeBytes(bytes);
  } finally {
    handle.close();
  }
}

async function downloadParallelChunks(params: {
  client: Awaited<ReturnType<typeof getTelegramClient>>;
  channel: StorageChannel;
  telegramMessageId: number;
  initialMsg: Api.Message;
  target: ResolvedMediaTarget;
  subscribers: Set<DownloadSubscriber>;
}): Promise<Uint8Array> {
  const { client, channel, telegramMessageId, target, subscribers } = params;
  const totalBytes = target.totalBytes;

  // Use 256 KiB chunks for <= 2 MiB (so 1 MB finishes in 1 parallel RTT across 4 workers),
  // and 512 KiB chunks for larger files across up to 6 concurrent workers.
  const chunkSize = totalBytes <= 2 * 1024 * 1024 ? 256 * 1024 : 512 * 1024;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSize));
  const workerCount = Math.min(totalChunks, totalBytes <= 2 * 1024 * 1024 ? 4 : 6);

  const chunks: Array<Buffer | undefined> = new Array(totalChunks);
  let activeLocation = target.location;
  let activeDcId = target.dcId;
  let sender = await client.getSender(activeDcId as number);
  let refRefreshPromise: Promise<void> | null = null;
  let refUpgraded = false;
  let nextChunkIdx = 0;
  let downloadedBytes = 0;

  const notifyProgress = () => {
    const clamped = Math.min(downloadedBytes, totalBytes);
    const pct = Math.min(100, (clamped / Math.max(1, totalBytes)) * 100);
    for (const sub of subscribers) {
      if (!sub.abortSignal?.aborted) {
        sub.onProgress?.({
          downloadedBytes: clamped,
          totalBytes,
          percent: pct,
        });
      }
    }
  };

  async function refreshFileReferenceOnce(): Promise<void> {
    if (refRefreshPromise) return refRefreshPromise;
    refRefreshPromise = (async () => {
      if (refUpgraded) return;
      refUpgraded = true;
      const freshMsg = await fetchFreshMessage(client, channel, telegramMessageId, true);
      const freshTarget = resolveMediaTargetFromMessage(freshMsg);
      if (freshTarget) {
        activeLocation = freshTarget.location;
        if (freshTarget.dcId) {
          activeDcId = freshTarget.dcId;
          sender = await client.getSender(activeDcId);
        }
      }
    })().finally(() => {
      refRefreshPromise = null;
    });
    return refRefreshPromise;
  }

  async function worker(): Promise<void> {
    while (true) {
      throwIfAllAborted(subscribers);
      const idx = nextChunkIdx++;
      if (idx >= totalChunks) break;

      const offset = idx * chunkSize;
      const expectedLen = Math.min(chunkSize, totalBytes - offset);
      if (expectedLen <= 0) break;

      let partBytes: Buffer | null = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        throwIfAllAborted(subscribers);
        try {
          const result = (await client.invokeWithSender(
            new Api.upload.GetFile({
              location: activeLocation,
              offset: bigInt(offset),
              limit: chunkSize,
              precise: true,
              cdnSupported: false,
            }),
            sender
          )) as { bytes?: Buffer | Uint8Array; className?: string };

          if (result?.className === 'upload.FileCdnRedirect') {
            throw new Error('CDN_REDIRECT_UNSUPPORTED');
          }

          const raw = result?.bytes;
          partBytes = raw
            ? Buffer.isBuffer(raw)
              ? raw
              : Buffer.from(raw)
            : Buffer.alloc(0);
          break;
        } catch (err) {
          throwIfAllAborted(subscribers);
          const errObj = err as { errorMessage?: string; message?: string; newDc?: number } | undefined;
          const rawCode = String(errObj?.errorMessage || errObj?.message || '');

          if (typeof errObj?.newDc === 'number') {
            activeDcId = errObj.newDc;
            sender = await client.getSender(activeDcId);
            continue;
          }
          if (rawCode.includes('FILEREF_UPGRADE_NEEDED') && !refUpgraded) {
            await refreshFileReferenceOnce();
            continue;
          }
          if (isTransientTelegramError(err)) {
            if (
              rawCode.includes('Not connected') ||
              rawCode.includes('Connection closed') ||
              rawCode.includes('WebSocket was closed') ||
              attempt >= 2
            ) {
              throw err;
            }
            await sleepWithSubscribers(400 * (attempt + 1), subscribers);
            continue;
          }
          const floodMatch = rawCode.match(/FLOOD_WAIT_(\d+)/);
          if (floodMatch?.[1]) {
            const waitSec = Number.parseInt(floodMatch[1], 10);
            await sleepWithSubscribers((waitSec + 1) * 1000, subscribers);
            continue;
          }
          if (attempt >= 3) throw err;
          await sleepWithSubscribers(500 * (attempt + 1), subscribers);
        }
      }

      if (!partBytes) {
        throw new Error('Incomplete media chunk received from Telegram.');
      }

      const trimmed = Buffer.from(
        partBytes.length > expectedLen ? partBytes.subarray(0, expectedLen) : partBytes
      );
      chunks[idx] = trimmed;
      downloadedBytes += trimmed.length;
      notifyProgress();
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  throwIfAllAborted(subscribers);

  const ordered = chunks.filter((c): c is Buffer => Boolean(c));
  const merged = Buffer.concat(ordered);
  return new Uint8Array(merged);
}

async function executeDownload(
  channel: StorageChannel,
  telegramMessageId: number,
  destinationUri: string,
  subscribers: Set<DownloadSubscriber>
): Promise<string> {
  try {
    return await withTelegramRetry(
      async (client) => {
        throwIfAllAborted(subscribers);
        const msg = await fetchFreshMessage(client, channel, telegramMessageId, false);
        const target = resolveMediaTargetFromMessage(msg);
    let bytes: Uint8Array;
    if (target && target.totalBytes > 0) {
      try {
        bytes = await downloadParallelChunks({
          client,
          channel,
          telegramMessageId,
          initialMsg: msg,
          target,
          subscribers,
        });
      } catch (parallelErr) {
        const rawMsg = String((parallelErr as { message?: string })?.message || '');
        if (rawMsg === 'DOWNLOAD_CANCELLED') throw parallelErr;
        if (!rawMsg.includes('CDN_REDIRECT_UNSUPPORTED') && !rawMsg.includes('OFFSET_INVALID')) {
          throw parallelErr;
        }
        // Safe fallback to GramJS sequential downloader for CDN or unusual chunk alignment
        const downloaded = await client.downloadMedia(msg, {
          progressCallback: (cur: bigInt.BigInteger, tot: bigInt.BigInteger) => {
            throwIfAllAborted(subscribers);
            const total = tot ? Number(tot) : 1;
            const current = cur ? Number(cur) : 0;
            for (const sub of subscribers) {
              if (!sub.abortSignal?.aborted) {
                sub.onProgress?.({
                  downloadedBytes: current,
                  totalBytes: total,
                  percent: Math.min(100, (current / Math.max(1, total)) * 100),
                });
              }
            }
          },
        });
        if (!downloaded) {
          throw new Error('Unable to download media from Telegram.');
        }
        bytes =
          typeof downloaded === 'string'
            ? new Uint8Array(Buffer.from(downloaded))
            : new Uint8Array(downloaded);
      }
    } else {
      const downloaded = await client.downloadMedia(msg, {
        progressCallback: (cur: bigInt.BigInteger, tot: bigInt.BigInteger) => {
          throwIfAllAborted(subscribers);
          const total = tot ? Number(tot) : 1;
          const current = cur ? Number(cur) : 0;
          for (const sub of subscribers) {
            if (!sub.abortSignal?.aborted) {
              sub.onProgress?.({
                downloadedBytes: current,
                totalBytes: total,
                percent: Math.min(100, (current / Math.max(1, total)) * 100),
              });
            }
          }
        },
      });
      if (!downloaded) {
        throw new Error('Unable to download media from Telegram.');
      }
      bytes =
        typeof downloaded === 'string'
          ? new Uint8Array(Buffer.from(downloaded))
          : new Uint8Array(downloaded);
    }

    throwIfAllAborted(subscribers);
    await writeBytesToDestination(destinationUri, bytes);

    for (const sub of subscribers) {
      if (!sub.abortSignal?.aborted) {
        sub.onProgress?.({
          downloadedBytes: bytes.length,
          totalBytes: bytes.length,
          percent: 100,
        });
      }
    }
    return destinationUri;
      },
      { maxAttempts: 3 }
    );
  } catch (downloadErr) {
    const anyAborted =
      Array.from(subscribers).every((s) => Boolean(s.abortSignal?.aborted)) ||
      (downloadErr instanceof Error && downloadErr.message === 'DOWNLOAD_CANCELLED');
    if (anyAborted) {
      throw new Error('DOWNLOAD_CANCELLED');
    }
    throw toTelegramError(downloadErr);
  }
}

export async function downloadFileFromChannel(params: {
  channel: StorageChannel;
  telegramMessageId: number;
  destinationUri: string;
  onProgress?: (progress: ProgressInfo) => void;
  abortSignal?: AbortSignal;
}): Promise<string> {
  const { channel, telegramMessageId, destinationUri, onProgress, abortSignal } = params;
  if (abortSignal?.aborted) {
    throw new Error('DOWNLOAD_CANCELLED');
  }

  const dedupKey = `${channel.channelId}:${telegramMessageId}:${destinationUri}`;
  const subscriber: DownloadSubscriber = { onProgress, abortSignal };
  const existing = activeDownloads.get(dedupKey);

  if (existing) {
    existing.subscribers.add(subscriber);
    try {
      return await existing.promise;
    } finally {
      existing.subscribers.delete(subscriber);
    }
  }

  const subscribers = new Set<DownloadSubscriber>([subscriber]);
  const promise = executeDownload(channel, telegramMessageId, destinationUri, subscribers).finally(
    () => {
      activeDownloads.delete(dedupKey);
    }
  );

  activeDownloads.set(dedupKey, { promise, subscribers });
  try {
    return await promise;
  } finally {
    subscribers.delete(subscriber);
  }
}

export async function shareLocalFile(localUri: string, mimeType?: string): Promise<void> {
  const available = await Sharing.isAvailableAsync();
  if (!available) {
    throw new Error('Native sharing is not available on this device.');
  }
  await Sharing.shareAsync(localUri, { mimeType });
}

export async function saveLocalMediaToGallery(localUri: string): Promise<void> {
  const { status } = await MediaLibrary.requestPermissionsAsync(true);
  if (status !== 'granted') {
    throw new Error('Gallery save permission was denied.');
  }
  await MediaLibrary.saveToLibraryAsync(localUri);
}
