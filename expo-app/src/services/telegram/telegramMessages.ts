import { Api } from 'telegram';
import bigInt from 'big-integer';
import type { CustomMetadataMap, StorageChannel } from '../../types/domain';
import {
  decodeCaptionMetadata,
  encodeCaptionMetadata,
  type TelegramMetadataPayload,
} from '../../validators/metadataSchema';
import { withTelegramRetry } from './telegramClient';
import { cacheTelegramMessages } from './messageCache';

export interface ExtractedRemoteMessage {
  messageId: number;
  channelId: string;
  caption: string;
  payload: TelegramMetadataPayload | null;
  hasDocument: boolean;
  hasPhoto: boolean;
  mediaKind?: 'photo' | 'document';
  documentFileName?: string;
  documentSize?: number;
  photoSizeBytes?: number;
  documentMimeType?: string;
  date: string;
}

export async function publishFolderMetadata(
  channel: StorageChannel,
  folder: {
    id: string;
    name: string;
    parentId: string | null;
    createdAt: string;
    updatedAt: string;
  }
): Promise<number> {
  return withTelegramRetry(async (client) => {
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });
    const caption = encodeCaptionMetadata({
      schemaVersion: 1,
      type: 'folder',
      folderId: folder.id,
      name: folder.name,
      parentId: folder.parentId || null,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
    });
    const sent = await client.sendMessage(inputChannel, { message: caption });
    return sent.id;
  });
}

export async function publishTombstone(
  channel: StorageChannel,
  targetType: 'file' | 'folder',
  targetId: string
): Promise<{ messageId: number; deletedAt: string }> {
  return withTelegramRetry(async (client) => {
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });
    const deletedAt = new Date().toISOString();
    const caption = encodeCaptionMetadata({
      schemaVersion: 1,
      type: 'tombstone',
      targetType,
      targetId,
      deletedAt,
    });
    const sent = await client.sendMessage(inputChannel, { message: caption });
    return { messageId: sent.id, deletedAt };
  });
}

export async function publishRestoreMetadata(
  channel: StorageChannel,
  targetType: 'file' | 'folder',
  targetId: string
): Promise<{ messageId: number; restoredAt: string }> {
  return withTelegramRetry(async (client) => {
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });
    const restoredAt = new Date().toISOString();
    const caption = encodeCaptionMetadata({
      schemaVersion: 1,
      type: 'restore',
      targetType,
      targetId,
      restoredAt,
    });
    const sent = await client.sendMessage(inputChannel, { message: caption });
    return { messageId: sent.id, restoredAt };
  });
}

export async function publishObjectMetadataUpdate(
  channel: StorageChannel,
  fileId: string,
  updates: {
    mimeType?: string;
    cacheControl?: string;
    customMetadata?: CustomMetadataMap;
    temporaryHold?: boolean;
  }
): Promise<{ messageId: number; updatedAt: string }> {
  return withTelegramRetry(async (client) => {
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });
    const updatedAt = new Date().toISOString();
    const caption = encodeCaptionMetadata({
      schemaVersion: 1,
      type: 'object_meta',
      fileId,
      mimeType: updates.mimeType,
      cacheControl: updates.cacheControl,
      customMetadata: updates.customMetadata,
      temporaryHold: updates.temporaryHold,
      updatedAt,
    });
    const sent = await client.sendMessage(inputChannel, { message: caption });
    return { messageId: sent.id, updatedAt };
  });
}

export async function publishFileMoveMetadata(
  channel: StorageChannel,
  file: {
    id: string;
    file_name: string;
    mime_type: string;
    file_size: number;
    checksum: string;
    uploaded_at: string;
    cacheControl?: string;
    customMetadata?: CustomMetadataMap;
    temporaryHold?: boolean;
  },
  targetFolderId: string
): Promise<{ messageId: number; updatedAt: string }> {
  return withTelegramRetry(async (client) => {
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });
    const updatedAt = new Date().toISOString();
    const caption = encodeCaptionMetadata({
      schemaVersion: 1,
      type: 'file',
      fileId: file.id,
      fileName: file.file_name,
      folderId: targetFolderId,
      mimeType: file.mime_type,
      fileSize: file.file_size,
      checksum: file.checksum,
      uploadedAt: file.uploaded_at,
      updatedAt,
      cacheControl: file.cacheControl || undefined,
      customMetadata:
        file.customMetadata && Object.keys(file.customMetadata).length > 0
          ? file.customMetadata
          : undefined,
      temporaryHold: Boolean(file.temporaryHold),
    });
    const sent = await client.sendMessage(inputChannel, { message: caption });
    return { messageId: sent.id, updatedAt };
  });
}

function getLargestPhotoSizeBytes(photo: Api.Photo): number {
  let maxBytes = 0;
  for (const s of photo?.sizes || []) {
    const sized = s as { size?: number; sizes?: number[]; bytes?: Uint8Array };
    if (typeof sized.size === 'number') {
      maxBytes = Math.max(maxBytes, sized.size);
    } else if (Array.isArray(sized.sizes) && sized.sizes.length > 0) {
      maxBytes = Math.max(maxBytes, ...sized.sizes);
    } else if (sized.bytes) {
      maxBytes = Math.max(maxBytes, sized.bytes.length);
    }
  }
  return maxBytes;
}

export function extractRemoteMessage(
  rawMsg: unknown,
  channelId: string
): ExtractedRemoteMessage | null {
  const msg = rawMsg as Api.Message | Api.MessageEmpty | Api.MessageService | null | undefined;
  if (!msg || msg.className === 'MessageEmpty' || msg.className === 'MessageService') {
    return null;
  }

  const message = msg as Api.Message;
  const media = message.media as
    | (Api.MessageMediaDocument & { document?: Api.Document; photo?: Api.Photo })
    | (Api.MessageMediaPhoto & { photo?: Api.Photo; document?: Api.Document })
    | undefined;
  const doc = media?.document || null;
  const photo = media?.photo || null;
  const hasDocument = Boolean(doc);
  const hasPhoto = Boolean(photo);
  const caption = message.message || '';
  const payload = decodeCaptionMetadata(caption);

  if (!payload && !hasDocument && !hasPhoto) {
    return null;
  }

  let documentFileName: string | undefined;
  if (doc && Array.isArray(doc.attributes)) {
    for (const attr of doc.attributes) {
      if (attr.className === 'DocumentAttributeFilename' && attr.fileName) {
        documentFileName = attr.fileName;
        break;
      }
      if (attr.className === 'DocumentAttributeAudio') {
        if (attr.voice) {
          documentFileName = `voice_${message.id}.ogg`;
        } else if (attr.title) {
          documentFileName = `${attr.title}.mp3`;
        }
      }
    }
  }

  if (!documentFileName && caption && !caption.trim().startsWith('{')) {
    const trimmed = caption.trim();
    if (trimmed.length <= 120 && !trimmed.includes('\n')) {
      documentFileName = trimmed;
    }
  }

  return {
    messageId: message.id,
    channelId,
    caption,
    payload: payload || null,
    hasDocument,
    hasPhoto,
    mediaKind: hasPhoto ? 'photo' : hasDocument ? 'document' : undefined,
    documentFileName,
    documentSize: doc ? Number(doc.size || 0) : undefined,
    photoSizeBytes: photo ? getLargestPhotoSizeBytes(photo) : undefined,
    documentMimeType: doc?.mimeType,
    date: new Date((message.date || 0) * 1000).toISOString(),
  };
}

export async function fetchChannelMessagesPage(
  channel: StorageChannel,
  options: { minMessageId?: number; offsetId?: number; maxMessages?: number } = {}
): Promise<{
  messages: ExtractedRemoteMessage[];
  hasMoreOlder: boolean;
  oldestMessageId: number | null;
}> {
  return withTelegramRetry(async (client) => {
    const { minMessageId = 0, offsetId = 0, maxMessages = 60 } = options;
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });

    const collected: ExtractedRemoteMessage[] = [];
    let cursorOffset = offsetId;
    let oldestMessageId: number | null = null;
    let hasMoreOlder = false;

    while (collected.length < maxMessages) {
      const batchLimit = Math.min(100, maxMessages - collected.length + 20);
      const batch = await client.getMessages(inputChannel, {
        limit: batchLimit,
        offsetId: cursorOffset,
        minId: minMessageId,
      });
      if (!batch || batch.length === 0) {
        hasMoreOlder = false;
        break;
      }

      cacheTelegramMessages(channel.channelId, batch);

      for (const msg of batch) {
        if (oldestMessageId === null || msg.id < oldestMessageId) {
          oldestMessageId = msg.id;
        }
        if (minMessageId > 0 && msg.id <= minMessageId) continue;
        const extracted = extractRemoteMessage(msg, channel.channelId);
        if (extracted) {
          collected.push(extracted);
        }
      }

      if (batch.length < batchLimit) {
        hasMoreOlder = false;
        break;
      }

      const last = batch[batch.length - 1];
      if (!last) break;
      cursorOffset = last.id;
      hasMoreOlder = true;
      if (minMessageId === 0 && collected.length >= maxMessages) break;
    }

    return {
      messages: collected,
      hasMoreOlder,
      oldestMessageId,
    };
  });
}

export async function searchChannelMessagesRemote(
  channel: StorageChannel,
  query: string,
  limit = 50
): Promise<ExtractedRemoteMessage[]> {
  return withTelegramRetry(async (client) => {
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });

    const res = (await client.invoke(
      new Api.messages.Search({
        peer: inputChannel,
        q: String(query || '').trim(),
        filter: new Api.InputMessagesFilterEmpty(),
        minDate: 0,
        maxDate: 0,
        offsetId: 0,
        addOffset: 0,
        limit: Math.max(1, Math.min(100, limit)),
        maxId: 0,
        minId: 0,
        hash: bigInt(0),
      })
    )) as { messages?: unknown[] };

    const out: ExtractedRemoteMessage[] = [];
    const rawMsgs = res?.messages || [];
    cacheTelegramMessages(channel.channelId, rawMsgs);
    for (const msg of rawMsgs) {
      const extracted = extractRemoteMessage(msg, channel.channelId);
      if (extracted) out.push(extracted);
    }
    return out;
  });
}

export async function fetchChannelRecoveryMetadata(
  channel: StorageChannel
): Promise<ExtractedRemoteMessage[]> {
  const queries = [
    '"type":"folder"',
    '"type":"tombstone"',
    '"type":"restore"',
    '"type":"object_meta"',
  ];
  const dedup = new Map<number, ExtractedRemoteMessage>();

  for (const q of queries) {
    try {
      const found = await searchChannelMessagesRemote(channel, q, 100);
      for (const item of found) {
        dedup.set(item.messageId, item);
      }
    } catch {
      // Continue remaining recovery queries
    }
  }
  return Array.from(dedup.values()).sort((a, b) => a.messageId - b.messageId);
}

export async function fetchChannelStateAndDiff(
  channel: StorageChannel,
  lastPts: number,
  activeMessageIds: number[]
): Promise<{
  currentPts: number;
  newMessages: ExtractedRemoteMessage[];
  deletedMessageIds: number[];
}> {
  return withTelegramRetry(async (client) => {
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });

    const full = await client.invoke(new Api.channels.GetFullChannel({ channel: inputChannel }));
    const fullChat = full?.fullChat as { pts?: number } | undefined;
    const currentPts = Number(fullChat?.pts ?? 0);

    const newMsgMap = new Map<number, ExtractedRemoteMessage>();
    const deletedSet = new Set<number>();

    if (lastPts > 0 && currentPts > lastPts) {
      let cursorPts = lastPts;
      let pages = 0;
      while (pages < 5) {
        pages++;
        const diff = await client.invoke(
          new Api.updates.GetChannelDifference({
            channel: inputChannel,
            filter: new Api.ChannelMessagesFilterEmpty(),
            pts: cursorPts,
            limit: 100,
            force: true,
          })
        );

        if (diff instanceof Api.updates.ChannelDifference) {
          cacheTelegramMessages(channel.channelId, diff.newMessages || []);
          for (const msg of diff.newMessages || []) {
            const extracted = extractRemoteMessage(msg, channel.channelId);
            if (extracted) newMsgMap.set(extracted.messageId, extracted);
          }
          for (const upd of diff.otherUpdates || []) {
            if (upd instanceof Api.UpdateDeleteChannelMessages) {
              for (const delId of upd.messages || []) {
                deletedSet.add(Number(delId));
              }
            }
          }
          cursorPts = diff.pts;
          if (diff.final || cursorPts >= currentPts) break;
        } else if (diff instanceof Api.updates.ChannelDifferenceTooLong) {
          cacheTelegramMessages(channel.channelId, diff.messages || []);
          for (const msg of diff.messages || []) {
            const extracted = extractRemoteMessage(msg, channel.channelId);
            if (extracted) newMsgMap.set(extracted.messageId, extracted);
          }
          break;
        } else {
          break;
        }
      }
    }

    const uniqueIds = Array.from(
      new Set((activeMessageIds || []).filter((id) => Number.isFinite(id) && id > 0))
    );
    for (let i = 0; i < uniqueIds.length; i += 100) {
      const chunk = uniqueIds.slice(i, i + 100);
      const msgs = await client.getMessages(inputChannel, { ids: chunk });
      if (!Array.isArray(msgs)) continue;
      for (let idx = 0; idx < chunk.length; idx++) {
        const m = msgs[idx] as { className?: string } | Api.MessageEmpty | undefined;
        const msgId = chunk[idx];
        const isEmpty =
          !m ||
          m instanceof Api.MessageEmpty ||
          m.className === 'MessageEmpty';
        if (msgId !== undefined && isEmpty) {
          deletedSet.add(msgId);
        }
      }
    }

    return {
      currentPts,
      newMessages: Array.from(newMsgMap.values()),
      deletedMessageIds: Array.from(deletedSet),
    };
  });
}

export async function deleteChannelMessagesRemote(
  channel: StorageChannel,
  messageIds: number[]
): Promise<number> {
  const validIds = Array.from(
    new Set((messageIds || []).filter((id) => Number.isFinite(id) && id > 0))
  );
  if (validIds.length === 0) return 0;

  return withTelegramRetry(async (client) => {
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });
    const res = (await client.invoke(
      new Api.channels.DeleteMessages({
        channel: inputChannel,
        id: validIds,
      })
    )) as { ptsCount?: number };
    return Number(res?.ptsCount ?? validIds.length);
  });
}
