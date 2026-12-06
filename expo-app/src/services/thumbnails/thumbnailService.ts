import { Buffer } from 'buffer';
import * as ImageManipulator from 'expo-image-manipulator';
import * as VideoThumbnails from 'expo-video-thumbnails';
import * as FileSystem from 'expo-file-system/legacy';
import { Api } from 'telegram';
import bigInt from 'big-integer';
import type { StorageChannel } from '../../types/domain';
import { getTelegramClient, withTelegramRetry } from '../telegram/telegramClient';
import { cacheTelegramMessages, getCachedTelegramMessage } from '../telegram/messageCache';
import { hasValidStrippedPhotoHeader, strippedPhotoToJpg } from '../../utils/strippedPhoto';
import {
  decodeBase64ToTelegramBuffer,
  toTelegramBuffer,
} from '../telegram/telegramBuffer';

const THUMB_DIR = `${FileSystem.cacheDirectory ?? ''}televault_thumbs/`;
const MAX_UPLOAD_THUMB_BYTES = 20 * 1024;
const BATCH_COALESCE_MS = 60;
const BATCH_GET_MESSAGES_LIMIT = 50;
const THUMB_DOWNLOAD_CONCURRENCY = 4;

type ThumbPhotoSizeLike = {
  className?: string;
  type?: string;
  w?: number;
  h?: number;
  size?: number;
  bytes?: Uint8Array;
};

type QueuedThumbRequest = {
  channel: StorageChannel;
  telegramMessageId: number;
  fileId: string;
  targetPath: string;
  resolve: (uri: string | null) => void;
};

const inFlightThumbFetches = new Map<string, Promise<string | null>>();
let pendingQueue: QueuedThumbRequest[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export async function ensureThumbDir(): Promise<void> {
  try {
    const dirInfo = await FileSystem.getInfoAsync(THUMB_DIR);
    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(THUMB_DIR, { intermediates: true });
    }
  } catch {
    // Safe fallback if cache dir already exists
  }
}

export async function getExistingThumbnailUri(fileId: string): Promise<string | null> {
  try {
    const target = `${THUMB_DIR}${fileId}.jpg`;
    const info = await FileSystem.getInfoAsync(target);
    if (info.exists && Number((info as { size?: number }).size || 0) > 0) {
      return target;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getExistingInlineThumbnailUri(fileId: string): Promise<string | null> {
  try {
    const crisp = `${THUMB_DIR}${fileId}.jpg`;
    const crispInfo = await FileSystem.getInfoAsync(crisp);
    if (crispInfo.exists && Number((crispInfo as { size?: number }).size || 0) > 0) {
      return crisp;
    }
    const inline = `${THUMB_DIR}${fileId}_inline.jpg`;
    const inlineInfo = await FileSystem.getInfoAsync(inline);
    if (inlineInfo.exists && Number((inlineInfo as { size?: number }).size || 0) > 0) {
      return inline;
    }
    return null;
  } catch {
    return null;
  }
}

export async function generateImageThumbnail(
  sourceUri: string,
  fileId: string
): Promise<string | null> {
  const generated = await generateUploadThumbnail(sourceUri, fileId, 'image/jpeg');
  return generated.localThumbUri;
}

export async function generateVideoThumbnail(
  sourceUri: string,
  fileId: string
): Promise<string | null> {
  const generated = await generateUploadThumbnail(sourceUri, fileId, 'video/mp4');
  return generated.localThumbUri;
}

/**
 * Generates a lightweight <= 320px (< 20 KB) JPEG thumbnail for both instant local preview
 * and server-side attachment on Telegram document uploads.
 */
export async function generateUploadThumbnail(
  sourceUri: string,
  fileId: string,
  mimeType: string
): Promise<{
  localThumbUri: string | null;
  thumbBuffer: Buffer | null;
  width?: number;
  height?: number;
}> {
  const isImage = mimeType.startsWith('image/');
  const isVideo = mimeType.startsWith('video/');
  if (!isImage && !isVideo) {
    return { localThumbUri: null, thumbBuffer: null };
  }

  try {
    await ensureThumbDir();
    let frameUri = sourceUri;
    if (isVideo) {
      const videoThumb = await VideoThumbnails.getThumbnailAsync(sourceUri, {
        time: 800,
        quality: 0.72,
      });
      frameUri = videoThumb.uri;
    }

    let manipulated = await ImageManipulator.manipulateAsync(
      frameUri,
      [{ resize: { width: 320 } }],
      { compress: 0.68, format: ImageManipulator.SaveFormat.JPEG, base64: true }
    );

    let buf = manipulated.base64
      ? decodeBase64ToTelegramBuffer(manipulated.base64)
      : null;
    if (buf && buf.length > MAX_UPLOAD_THUMB_BYTES) {
      manipulated = await ImageManipulator.manipulateAsync(
        frameUri,
        [{ resize: { width: 256 } }],
        { compress: 0.5, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );
      buf = manipulated.base64
        ? decodeBase64ToTelegramBuffer(manipulated.base64)
        : null;
    }

    const target = `${THUMB_DIR}${fileId}.jpg`;
    await FileSystem.copyAsync({ from: manipulated.uri, to: target });

    if (!buf || buf.length === 0) {
      const base64Fallback = await FileSystem.readAsStringAsync(target, {
        encoding: FileSystem.EncodingType.Base64,
      });
      buf = decodeBase64ToTelegramBuffer(base64Fallback);
    }

    return {
      localThumbUri: target,
      thumbBuffer: buf && buf.length > 0 ? toTelegramBuffer(buf) : null,
      width: manipulated.width,
      height: manipulated.height,
    };
  } catch {
    return { localThumbUri: null, thumbBuffer: null };
  }
}

function getInlinePreviewBytesFromMessage(rawMsg: unknown): Buffer | null {
  const msg = rawMsg as Api.Message | null | undefined;
  const media = msg?.media as
    | { photo?: Api.Photo; document?: Api.Document }
    | undefined;
  if (!media) return null;

  const sizes: ThumbPhotoSizeLike[] = [
    ...((media.photo?.sizes as unknown as ThumbPhotoSizeLike[]) || []),
    ...((media.document?.thumbs as unknown as ThumbPhotoSizeLike[]) || []),
  ];

  // Prefer full cached mini-JPEG if present
  for (const s of sizes) {
    if (s.className === 'PhotoCachedSize' && s.bytes && s.bytes.length > 0) {
      return Buffer.from(s.bytes);
    }
  }

  // Fallback to Telegram PhotoStrippedSize (reconstructed into a valid JPEG in <1ms)
  for (const s of sizes) {
    if (
      (s.className === 'PhotoStrippedSize' || s.type === 'i') &&
      s.bytes &&
      hasValidStrippedPhotoHeader(s.bytes)
    ) {
      return strippedPhotoToJpg(s.bytes);
    }
  }

  return null;
}

/**
 * Extracts and persists any inline `PhotoCachedSize` / `PhotoStrippedSize` payload bundled inside
 * a cached `Api.Message` without making any MTProto network round-trip.
 */
export async function extractInstantInlineThumbnail(
  rawMsg: unknown,
  fileId: string,
  persistAsPrimaryIfMissing = false
): Promise<string | null> {
  try {
    const inlineBytes = getInlinePreviewBytesFromMessage(rawMsg);
    if (!inlineBytes || inlineBytes.length === 0) return null;

    await ensureThumbDir();
    const inlineTarget = `${THUMB_DIR}${fileId}_inline.jpg`;
    await FileSystem.writeAsStringAsync(inlineTarget, inlineBytes.toString('base64'), {
      encoding: FileSystem.EncodingType.Base64,
    });

    if (persistAsPrimaryIfMissing) {
      const primary = `${THUMB_DIR}${fileId}.jpg`;
      const primaryInfo = await FileSystem.getInfoAsync(primary);
      if (!primaryInfo.exists) {
        await FileSystem.copyAsync({ from: inlineTarget, to: primary });
        return primary;
      }
    }
    return inlineTarget;
  } catch {
    return null;
  }
}

function selectPreferredRemoteThumbSize(
  sizes: ThumbPhotoSizeLike[] | undefined
): ThumbPhotoSizeLike | null {
  if (!sizes || sizes.length === 0) return null;
  const preference = ['m', 'x', 's', 'y'];
  for (const preferredType of preference) {
    const match = sizes.find(
      (s) =>
        s.type === preferredType &&
        s.className !== 'PhotoStrippedSize' &&
        s.className !== 'PhotoPathSize'
    );
    if (match) return match;
  }
  return (
    sizes.find(
      (s) =>
        Boolean(s.type) &&
        s.type !== 'i' &&
        s.type !== 'j' &&
        s.className !== 'PhotoStrippedSize' &&
        s.className !== 'PhotoPathSize'
    ) || null
  );
}

async function downloadRemoteThumbBytes(
  client: Awaited<ReturnType<typeof getTelegramClient>>,
  msg: Api.Message
): Promise<Buffer | null> {
  const media = msg.media as
    | { photo?: Api.Photo; document?: Api.Document }
    | undefined;
  if (!media) return null;

  let location: Api.TypeInputFileLocation | null = null;
  let dcId: number | undefined;

  if (media.document) {
    const doc = media.document;
    const chosen = selectPreferredRemoteThumbSize(
      doc.thumbs as unknown as ThumbPhotoSizeLike[]
    );
    if (chosen?.type) {
      location = new Api.InputDocumentFileLocation({
        id: doc.id,
        accessHash: doc.accessHash,
        fileReference: toTelegramBuffer(doc.fileReference),
        thumbSize: chosen.type,
      });
      dcId = doc.dcId;
    }
  } else if (media.photo) {
    const photo = media.photo;
    const chosen = selectPreferredRemoteThumbSize(
      photo.sizes as unknown as ThumbPhotoSizeLike[]
    );
    if (chosen?.type) {
      location = new Api.InputPhotoFileLocation({
        id: photo.id,
        accessHash: photo.accessHash,
        fileReference: toTelegramBuffer(photo.fileReference),
        thumbSize: chosen.type,
      });
      dcId = photo.dcId;
    }
  }

  if (location) {
    let targetDc = dcId;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const sender = await client.getSender(targetDc as number);
        const res = (await client.invokeWithSender(
          new Api.upload.GetFile({
            location,
            offset: bigInt.zero,
            limit: 512 * 1024,
            precise: true,
            cdnSupported: false,
          }),
          sender
        )) as { bytes?: Buffer | Uint8Array };

        if (res?.bytes && res.bytes.length > 0) {
          return Buffer.isBuffer(res.bytes) ? res.bytes : Buffer.from(res.bytes);
        }
        break;
      } catch (err) {
        const errObj = err as { errorMessage?: string; newDc?: number } | undefined;
        if (typeof errObj?.newDc === 'number') {
          targetDc = errObj.newDc;
          continue;
        }
        break;
      }
    }
  }

  // Fallback ONLY to inline PhotoCachedSize / PhotoStrippedSize — never download full original!
  return getInlinePreviewBytesFromMessage(msg);
}

async function resolveThumbForSingleItem(
  client: Awaited<ReturnType<typeof getTelegramClient>>,
  msg: Api.Message | null,
  req: QueuedThumbRequest
): Promise<string | null> {
  if (!msg || !msg.media) return null;

  // Persist inline preview right away if present so detail screens can use it immediately
  await extractInstantInlineThumbnail(msg, req.fileId, false);

  const bytes = await downloadRemoteThumbBytes(client, msg);
  if (!bytes || bytes.length === 0) return null;

  await FileSystem.writeAsStringAsync(req.targetPath, bytes.toString('base64'), {
    encoding: FileSystem.EncodingType.Base64,
  });
  return req.targetPath;
}

async function flushThumbnailQueue(): Promise<void> {
  const batch = pendingQueue;
  pendingQueue = [];
  flushTimer = null;
  if (batch.length === 0) return;

  await ensureThumbDir();

  let client: Awaited<ReturnType<typeof getTelegramClient>>;
  try {
    client = await withTelegramRetry(async (c) => c, { maxAttempts: 2 });
  } catch {
    for (const req of batch) req.resolve(null);
    return;
  }

  // Group requests by channel
  const byChannel = new Map<string, QueuedThumbRequest[]>();
  for (const req of batch) {
    const existing = byChannel.get(req.channel.channelId) || [];
    existing.push(req);
    byChannel.set(req.channel.channelId, existing);
  }

  for (const [, channelReqs] of byChannel) {
    const channel = channelReqs[0]?.channel;
    if (!channel) continue;

    const resolvedMessages = new Map<number, Api.Message>();
    const missingMsgIds: number[] = [];

    for (const req of channelReqs) {
      const cached = getCachedTelegramMessage(channel.channelId, req.telegramMessageId);
      if (cached) {
        resolvedMessages.set(req.telegramMessageId, cached);
      } else if (!missingMsgIds.includes(req.telegramMessageId)) {
        missingMsgIds.push(req.telegramMessageId);
      }
    }

    // Batch-fetch missing Api.Messages together instead of 1-by-1 RPCs
    if (missingMsgIds.length > 0) {
      const inputChannel = new Api.InputChannel({
        channelId: bigInt(channel.channelId),
        accessHash: bigInt(channel.accessHash),
      });
      for (let i = 0; i < missingMsgIds.length; i += BATCH_GET_MESSAGES_LIMIT) {
        const chunkIds = missingMsgIds.slice(i, i + BATCH_GET_MESSAGES_LIMIT);
        try {
          const fetched = await withTelegramRetry(
            (activeClient) => activeClient.getMessages(inputChannel, { ids: chunkIds }),
            { maxAttempts: 2 }
          );
          if (fetched && fetched.length > 0) {
            cacheTelegramMessages(channel.channelId, fetched);
            for (const m of fetched) {
              const msg = m as Api.Message | undefined;
              if (msg && typeof msg.id === 'number' && msg.className === 'Message') {
                resolvedMessages.set(msg.id, msg);
              }
            }
          }
        } catch {
          // Continue remaining chunks if a batch lookup hits transient failure
        }
      }
    }

    // Concurrent worker semaphore for lightweight thumbnail downloads
    let cursor = 0;
    const workerCount = Math.min(THUMB_DOWNLOAD_CONCURRENCY, channelReqs.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < channelReqs.length) {
        const req = channelReqs[cursor++];
        if (!req) break;
        try {
          const msg = resolvedMessages.get(req.telegramMessageId) ?? null;
          const uri = await resolveThumbForSingleItem(client, msg, req);
          req.resolve(uri);
        } catch {
          req.resolve(null);
        }
      }
    });
    await Promise.all(workers);
  }
}

/**
 * Coalesces missing thumbnail requests over a 60ms window into batched `messages.getMessages`
 * calls + bounded concurrent `upload.GetFile` thumb fetches. Never downloads full originals.
 */
export async function queueThumbnailFetch(params: {
  channel: StorageChannel;
  telegramMessageId: number;
  fileId: string;
}): Promise<string | null> {
  const { channel, telegramMessageId, fileId } = params;
  if (!telegramMessageId || telegramMessageId <= 0) return null;

  const existing = await getExistingThumbnailUri(fileId);
  if (existing) return existing;

  const dedupKey = `${channel.channelId}:${telegramMessageId}:${fileId}`;
  const inFlight = inFlightThumbFetches.get(dedupKey);
  if (inFlight) return inFlight;

  const targetPath = `${THUMB_DIR}${fileId}.jpg`;
  const promise = new Promise<string | null>((resolve) => {
    pendingQueue.push({
      channel,
      telegramMessageId,
      fileId,
      targetPath,
      resolve,
    });
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        void flushThumbnailQueue();
      }, BATCH_COALESCE_MS);
    }
  }).finally(() => {
    inFlightThumbFetches.delete(dedupKey);
  });

  inFlightThumbFetches.set(dedupKey, promise);
  return promise;
}

export async function preloadThumbnailsBatch(
  channel: StorageChannel,
  items: Array<{ fileId: string; telegramMessageId: number }>
): Promise<Record<string, string>> {
  const sliced = items.slice(0, BATCH_GET_MESSAGES_LIMIT);
  const results = await Promise.all(
    sliced.map(async (item) => {
      const uri = await queueThumbnailFetch({
        channel,
        telegramMessageId: item.telegramMessageId,
        fileId: item.fileId,
      });
      return [item.fileId, uri] as const;
    })
  );

  const out: Record<string, string> = {};
  for (const [id, uri] of results) {
    if (uri) out[id] = uri;
  }
  return out;
}

export async function fetchCloudThumbnail(params: {
  channel: StorageChannel;
  telegramMessageId: number;
  fileId: string;
}): Promise<string | null> {
  return queueThumbnailFetch(params);
}

export async function deleteLocalThumbnails(fileIds: string[]): Promise<void> {
  for (const fileId of fileIds) {
    if (!fileId) continue;
    await FileSystem.deleteAsync(`${THUMB_DIR}${fileId}.jpg`, { idempotent: true }).catch(() => undefined);
    await FileSystem.deleteAsync(`${THUMB_DIR}${fileId}_inline.jpg`, { idempotent: true }).catch(
      () => undefined
    );
  }
}

export async function clearAllLocalThumbnails(): Promise<void> {
  await FileSystem.deleteAsync(THUMB_DIR, { idempotent: true }).catch(() => undefined);
}
