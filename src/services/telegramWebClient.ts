import { Buffer } from 'buffer';
import bigInt from 'big-integer';
import { Api, TelegramClient } from 'telegram';
import { Raw } from 'telegram/events';
import { Logger, LogLevel } from 'telegram/extensions/Logger';
import { computeCheck } from 'telegram/Password';
import { StringSession } from 'telegram/sessions';
import {
  parseCaptionMetadata,
  serializeCaptionMetadata,
  TELEGRAM_FILE_PART_SIZE_BYTES,
} from '../lib/metadata';
import { computeAccountUploadLimits, RemoteTelegramMessage, TelegramAccountLimits } from '../lib/syncEngine';
import { computeSha256Hex } from '../lib/vaultCrypto';

const BIG_FILE_THRESHOLD_BYTES = 10 * 1024 * 1024;
const UPLOAD_CONCURRENCY = 2;

export interface TelegramConfigStatus {
  apiId: number | null;
  apiHash: string | null;
  isConfigured: boolean;
}

export interface TelegramUserProfile {
  userId: string;
  phone: string;
  firstName: string;
  username: string;
  isPremium: boolean;
}

export interface TelegramStorageChannel {
  channelId: string;
  accessHash: string;
  title: string;
  isPrivate: boolean;
}

let activeClient: TelegramClient | null = null;
let activeSessionString = '';
let pendingConnectPromise: Promise<TelegramClient> | null = null;

function createQuietLogger(): Logger {
  return new Logger(LogLevel.NONE);
}

async function destroyActiveClient(): Promise<void> {
  const clientToDestroy = activeClient;
  activeClient = null;
  activeSessionString = '';
  if (clientToDestroy) {
    try {
      await clientToDestroy.destroy();
    } catch {
      // Ignore teardown errors when closing MTProto client
    }
  }
}

export function getTelegramConfig(): TelegramConfigStatus {
  const rawId =
    (import.meta.env?.VITE_TELEGRAM_API_ID as string | undefined) ||
    (typeof __TELEGRAM_API_ID__ !== 'undefined' ? __TELEGRAM_API_ID__ : '');
  const rawHash =
    (import.meta.env?.VITE_TELEGRAM_API_HASH as string | undefined) ||
    (typeof __TELEGRAM_API_HASH__ !== 'undefined' ? __TELEGRAM_API_HASH__ : '');

  const apiId = Number.parseInt(String(rawId || '').trim(), 10);
  const apiHash = String(rawHash || '').trim();

  return {
    apiId: Number.isFinite(apiId) && apiId > 0 ? apiId : null,
    apiHash: apiHash.length > 0 ? apiHash : null,
    isConfigured: Number.isFinite(apiId) && apiId > 0 && apiHash.length > 0,
  };
}

export class TelegramServiceError extends Error {
  readonly code: string;
  readonly waitSeconds?: number;
  readonly isAuthInvalid: boolean;

  constructor(
    code: string,
    message: string,
    options: { waitSeconds?: number; isAuthInvalid?: boolean } = {}
  ) {
    super(message);
    this.name = 'TelegramServiceError';
    this.code = code;
    this.waitSeconds = options.waitSeconds;
    this.isAuthInvalid = Boolean(options.isAuthInvalid);
  }
}

export function normalizeMtprotoError(err: unknown): {
  code: string;
  waitSeconds?: number;
  message: string;
  isAuthInvalid?: boolean;
} {
  if (err instanceof TelegramServiceError) {
    return {
      code: err.code,
      waitSeconds: err.waitSeconds,
      message: err.message,
      isAuthInvalid: err.isAuthInvalid,
    };
  }
  const e = err as { errorMessage?: string; message?: string; seconds?: number };
  const raw = String(e?.errorMessage || e?.message || 'Telegram connection failed');
  const flood = raw.match(/FLOOD_WAIT_(\d+)/);
  if (flood) {
    const secs = Number.parseInt(flood[1], 10);
    return {
      code: 'FLOOD_WAIT',
      waitSeconds: secs,
      message: `Telegram rate limit active (FLOOD_WAIT_${secs}). Wait ${secs} seconds before retrying.`,
    };
  }
  if (raw.includes('SESSION_PASSWORD_NEEDED')) {
    return { code: 'SESSION_PASSWORD_NEEDED', message: 'Two-step verification password required.' };
  }
  if (raw.includes('PHONE_NUMBER_INVALID')) {
    return { code: 'PHONE_NUMBER_INVALID', message: 'Telegram rejected this phone number format.' };
  }
  if (raw.includes('PHONE_CODE_INVALID')) {
    return { code: 'PHONE_CODE_INVALID', message: 'Invalid Telegram verification code.' };
  }
  if (raw.includes('PHONE_CODE_EXPIRED')) {
    return { code: 'PHONE_CODE_EXPIRED', message: 'Verification code expired. Request a new code.' };
  }
  if (raw.includes('PASSWORD_HASH_INVALID')) {
    return { code: 'PASSWORD_HASH_INVALID', message: 'Incorrect two-step verification password.' };
  }
  if (
    raw.includes('AUTH_KEY_UNREGISTERED') ||
    raw.includes('SESSION_REVOKED') ||
    raw.includes('SESSION_EXPIRED') ||
    raw.includes('USER_DEACTIVATED')
  ) {
    return {
      code: 'AUTH_INVALID',
      message: 'Telegram session expired or was revoked. Please sign in again.',
      isAuthInvalid: true,
    };
  }
  if (
    raw === 'TIMEOUT' ||
    raw.includes('TIMEOUT') ||
    raw.includes('Not connected') ||
    raw.includes('Connection closed') ||
    raw.includes('WebSocket was closed') ||
    raw.includes('ECONNRESET') ||
    raw.includes('Failed to fetch')
  ) {
    return {
      code: 'NETWORK_TIMEOUT',
      message: 'Connection to Telegram servers timed out. Please retry.',
    };
  }
  return { code: 'TELEGRAM_ERROR', message: raw };
}

function toTelegramError(err: unknown): TelegramServiceError {
  if (err instanceof TelegramServiceError) return err;
  const norm = normalizeMtprotoError(err);
  return new TelegramServiceError(norm.code, norm.message, {
    waitSeconds: norm.waitSeconds,
    isAuthInvalid: norm.isAuthInvalid,
  });
}

function isTransientTelegramError(err: unknown): boolean {
  const norm = normalizeMtprotoError(err);
  if (norm.code === 'NETWORK_TIMEOUT') return true;
  if (norm.code === 'FLOOD_WAIT' && (norm.waitSeconds ?? 0) <= 45) return true;
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTelegramRetry<T>(
  operation: () => Promise<T>,
  options: { maxAttempts?: number; resetOnDisconnect?: boolean } = {}
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const resetOnDisconnect = options.resetOnDisconnect ?? true;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      const norm = normalizeMtprotoError(err);
      if (norm.isAuthInvalid || norm.code === 'SESSION_PASSWORD_NEEDED' || attempt >= maxAttempts) {
        throw toTelegramError(err);
      }
      if (!isTransientTelegramError(err)) {
        throw toTelegramError(err);
      }
      if (norm.code === 'FLOOD_WAIT' && norm.waitSeconds) {
        await sleep((norm.waitSeconds + 1) * 1000);
      } else {
        if (resetOnDisconnect) {
          await destroyActiveClient();
        }
        await sleep(500 * attempt);
      }
    }
  }
  throw toTelegramError(lastErr);
}

export async function getOrCreateTelegramClient(savedSessionString?: string): Promise<TelegramClient> {
  const cfg = getTelegramConfig();
  if (!cfg.isConfigured || !cfg.apiId || !cfg.apiHash) {
    throw new Error(
      'Developer Telegram credentials (VITE_TELEGRAM_API_ID and VITE_TELEGRAM_API_HASH) are not configured in .env or AI Studio Secrets. Cannot send real Telegram verification codes without them.'
    );
  }

  const targetSession = savedSessionString ?? activeSessionString;

  if (
    activeClient &&
    savedSessionString !== undefined &&
    savedSessionString !== '' &&
    savedSessionString !== activeSessionString
  ) {
    await destroyActiveClient();
  }

  if (activeClient && !(activeClient as unknown as { _destroyed?: boolean })._destroyed) {
    if (activeClient.connected) {
      return activeClient;
    }
    try {
      await activeClient.connect();
      return activeClient;
    } catch {
      await destroyActiveClient();
    }
  }

  if (pendingConnectPromise) {
    return pendingConnectPromise;
  }

  const apiId = cfg.apiId;
  const apiHash = cfg.apiHash;

  pendingConnectPromise = (async () => {
    const session = new StringSession(targetSession);
    const client = new TelegramClient(session, apiId, apiHash, {
      connectionRetries: 5,
      reconnectRetries: 5,
      retryDelay: 1500,
      timeout: 25,
      autoReconnect: true,
      useWSS: true,
      baseLogger: createQuietLogger(),
      deviceModel: 'TeleVault Web',
      systemVersion: 'Browser MTProto',
      appVersion: '1.0.0',
    });

    (client as unknown as { _errorHandler?: (err: unknown) => Promise<void> })._errorHandler = async () => {
      // Background _updateLoop / _recvLoop reconnect errors are handled internally by GramJS
    };

    try {
      await client.connect();
      activeClient = client;
      activeSessionString = targetSession;
      return client;
    } catch (err) {
      try {
        await client.destroy();
      } catch {
        // Ignore cleanup failure after unsuccessful connect
      }
      throw toTelegramError(err);
    } finally {
      pendingConnectPromise = null;
    }
  })();

  return pendingConnectPromise;
}

export async function disconnectRealTelegramClient(): Promise<void> {
  pendingConnectPromise = null;
  await destroyActiveClient();
}

export async function restoreRealSession(sessionString: string): Promise<TelegramUserProfile | null> {
  if (!sessionString) return null;
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient(sessionString);
    const authorized = await client.isUserAuthorized();
    if (!authorized) {
      await destroyActiveClient();
      return null;
    }
    const me = (await client.getMe()) as Api.User;
    return {
      userId: String(me.id),
      phone: me.phone ? `+${me.phone.replace(/^\+/, '')}` : '',
      firstName: [me.firstName, me.lastName].filter(Boolean).join(' ') || 'Telegram User',
      username: me.username || '',
      isPremium: Boolean(me.premium),
    };
  });
}

export async function sendRealPhoneCode(phoneNumber: string): Promise<{ phoneCodeHash: string }> {
  const cfg = getTelegramConfig();
  if (!cfg.isConfigured || !cfg.apiId || !cfg.apiHash) {
    throw new Error(
      'Developer Telegram credentials (VITE_TELEGRAM_API_ID and VITE_TELEGRAM_API_HASH) are not configured in .env or AI Studio Secrets.'
    );
  }
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient('');
    const res = await client.invoke(
      new Api.auth.SendCode({
        phoneNumber,
        apiId: cfg.apiId!,
        apiHash: cfg.apiHash!,
        settings: new Api.CodeSettings({}),
      })
    );
    if (!('phoneCodeHash' in res)) {
      throw new Error('Telegram did not return a phoneCodeHash.');
    }
    return { phoneCodeHash: res.phoneCodeHash };
  }, { maxAttempts: 2 });
}

export async function signInWithRealOtp(params: {
  phoneNumber: string;
  phoneCodeHash: string;
  code: string;
}): Promise<{ requiresPassword: boolean; sessionString?: string; user?: TelegramUserProfile }> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient('');
    try {
      const res = await client.invoke(
        new Api.auth.SignIn({
          phoneNumber: params.phoneNumber,
          phoneCodeHash: params.phoneCodeHash,
          phoneCode: params.code,
        })
      );
      const saved = client.session.save() as unknown as string | undefined;
      const sessionString = typeof saved === 'string' ? saved : '';
      activeSessionString = sessionString;
      const me = (('user' in res ? res.user : null) || (await client.getMe())) as Api.User;
      return {
        requiresPassword: false,
        sessionString,
        user: {
          userId: String(me.id),
          phone: me.phone ? `+${me.phone.replace(/^\+/, '')}` : params.phoneNumber,
          firstName: [me.firstName, me.lastName].filter(Boolean).join(' ') || 'Telegram User',
          username: me.username || '',
          isPremium: Boolean(me.premium),
        },
      };
    } catch (err) {
      const normalized = normalizeMtprotoError(err);
      if (normalized.code === 'SESSION_PASSWORD_NEEDED') {
        return { requiresPassword: true };
      }
      throw err;
    }
  }, { maxAttempts: 2 });
}

export async function verifyRealTwoFactorPassword(password: string): Promise<{
  sessionString: string;
  user: TelegramUserProfile;
}> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient('');
    const passwordSrp = await client.invoke(new Api.account.GetPassword());
    const check = await computeCheck(passwordSrp, password);
    const authRes = await client.invoke(new Api.auth.CheckPassword({ password: check }));
    const saved = client.session.save() as unknown as string | undefined;
    const sessionString = typeof saved === 'string' ? saved : '';
    activeSessionString = sessionString;
    const me = (('user' in authRes ? authRes.user : null) || (await client.getMe())) as Api.User;
    return {
      sessionString,
      user: {
        userId: String(me.id),
        phone: me.phone ? `+${me.phone.replace(/^\+/, '')}` : '',
        firstName: [me.firstName, me.lastName].filter(Boolean).join(' ') || 'Telegram User',
        username: me.username || '',
        isPremium: Boolean(me.premium),
      },
    };
  }, { maxAttempts: 2 });
}

export async function logoutRealTelegram(): Promise<void> {
  if (activeClient && activeClient.connected) {
    try {
      await activeClient.invoke(new Api.auth.LogOut());
    } catch {
      // Ignore network errors when clearing session locally
    }
  }
  await disconnectRealTelegramClient();
}

export async function fetchRealAccountLimits(isPremium: boolean): Promise<TelegramAccountLimits> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient();
    const cfg = await client.invoke(new Api.help.GetConfig());
    const maxParts = isPremium
      ? (cfg as unknown as { premiumUploadMaxFileparts?: number }).premiumUploadMaxFileparts
      : (cfg as unknown as { defaultUploadMaxFileparts?: number }).defaultUploadMaxFileparts;
    return computeAccountUploadLimits({
      isPremium,
      configUploadMaxFileparts: maxParts,
    });
  });
}

export async function discoverRealStorageChannel(
  savedChannel: TelegramStorageChannel | null,
  preferredTitle = 'My Cloud Storage'
): Promise<TelegramStorageChannel | null> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient();
    const dialogs = await client.getDialogs({ limit: 100 });

    for (const dialog of dialogs) {
      const entity = dialog.entity;
      if (!entity || !(entity instanceof Api.Channel) || !entity.broadcast) continue;

      const idMatches = savedChannel && String(entity.id) === String(savedChannel.channelId);
      const titleMatches = entity.title === (savedChannel?.title || preferredTitle);
      if (!idMatches && !titleMatches) continue;

      const recent = await client.getMessages(entity, { limit: 15 });
      const hasManifest = recent.some((m) => {
        const parsed = parseCaptionMetadata(m.message);
        return parsed?.type === 'channel_manifest';
      });

      if (idMatches || hasManifest || titleMatches) {
        return {
          channelId: String(entity.id),
          accessHash: String(entity.accessHash ?? ''),
          title: entity.title,
          isPrivate: !entity.username,
        };
      }
    }
    return null;
  });
}

export async function verifyRealChannelAccessible(channel: TelegramStorageChannel): Promise<boolean> {
  try {
    return await withTelegramRetry(async () => {
      const client = await getOrCreateTelegramClient();
      const input = new Api.InputChannel({
        channelId: bigInt(channel.channelId),
        accessHash: bigInt(channel.accessHash),
      });
      const full = await client.invoke(new Api.channels.GetFullChannel({ channel: input }));
      return Boolean(full?.fullChat);
    }, { maxAttempts: 2 });
  } catch {
    return false;
  }
}

export async function createRealStorageChannel(title: string): Promise<TelegramStorageChannel> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient();
    const updates = await client.invoke(
      new Api.channels.CreateChannel({
        title,
        about: 'Private personal cloud storage managed by TeleVault Cloud.',
        broadcast: true,
        megagroup: false,
      })
    );
    const chats = (updates as { chats?: Api.TypeChat[] }).chats ?? [];
    const created = chats.find((c): c is Api.Channel => c instanceof Api.Channel);
    if (!created) {
      throw new Error('Telegram did not return the created private channel.');
    }

    const inputChannel = new Api.InputChannel({
      channelId: created.id,
      accessHash: created.accessHash ?? bigInt(0),
    });

    const { caption } = serializeCaptionMetadata({
      schemaVersion: 1,
      type: 'channel_manifest',
      appIdentifier: 'televault-cloud',
      channelTitle: created.title,
      createdAt: new Date().toISOString(),
    });
    await client.sendMessage(inputChannel, { message: caption });

    return {
      channelId: String(created.id),
      accessHash: String(created.accessHash ?? ''),
      title: created.title,
      isPrivate: true,
    };
  }, { maxAttempts: 1 });
}

export async function publishRealChannelCaption(
  channel: TelegramStorageChannel,
  caption: string
): Promise<number> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient();
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });
    const sent = await client.sendMessage(inputChannel, { message: caption });
    return sent.id;
  });
}

export interface ChannelMessagesPage {
  messages: RemoteTelegramMessage[];
  hasMoreOlder: boolean;
  oldestMessageId: number | null;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('UPLOAD_CANCELLED');
  }
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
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

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new Error('UPLOAD_CANCELLED'));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('UPLOAD_CANCELLED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function getLargestPhotoSizeBytes(photo: Api.Photo): number {
  let maxBytes = 0;
  for (const s of photo.sizes ?? []) {
    if (s instanceof Api.PhotoSize && typeof s.size === 'number') {
      maxBytes = Math.max(maxBytes, s.size);
    } else if (s instanceof Api.PhotoSizeProgressive && Array.isArray(s.sizes) && s.sizes.length > 0) {
      maxBytes = Math.max(maxBytes, ...s.sizes);
    } else if (s instanceof Api.PhotoCachedSize && s.bytes) {
      maxBytes = Math.max(maxBytes, s.bytes.length);
    }
  }
  return maxBytes;
}

export function extractRemoteTelegramMessage(
  msg: Api.TypeMessage,
  channelId: string
): RemoteTelegramMessage | null {
  if (!(msg instanceof Api.Message)) return null;

  const doc =
    msg.media instanceof Api.MessageMediaDocument && msg.media.document instanceof Api.Document
      ? msg.media.document
      : null;
  const photo =
    msg.media instanceof Api.MessageMediaPhoto && msg.media.photo instanceof Api.Photo
      ? msg.media.photo
      : null;

  const hasDocument = Boolean(doc);
  const hasPhoto = Boolean(photo);
  const caption = msg.message || '';

  if (!caption && !hasDocument && !hasPhoto) {
    return null;
  }

  let documentFileName: string | undefined;
  if (doc) {
    for (const attr of doc.attributes ?? []) {
      if (attr instanceof Api.DocumentAttributeFilename && attr.fileName) {
        documentFileName = attr.fileName;
        break;
      }
      if (attr instanceof Api.DocumentAttributeAudio) {
        if (attr.voice) {
          documentFileName = `voice_${msg.id}.ogg`;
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
    messageId: msg.id,
    channelId,
    caption,
    date: new Date((msg.date || 0) * 1000).toISOString(),
    hasDocument,
    hasPhoto,
    mediaKind: hasPhoto ? 'photo' : hasDocument ? 'document' : undefined,
    documentFileName,
    documentSize: doc ? Number(doc.size || 0) : undefined,
    photoSizeBytes: photo ? getLargestPhotoSizeBytes(photo) : undefined,
    documentMimeType: doc?.mimeType,
  };
}

export async function fetchRealChannelMessagesPage(
  channel: TelegramStorageChannel,
  options: {
    minMessageId?: number;
    offsetId?: number;
    maxMessages?: number;
  } = {}
): Promise<ChannelMessagesPage> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient();
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });

    const minMessageId = options.minMessageId ?? 0;
    const maxMessages = Math.max(10, options.maxMessages ?? 100);
    const collected: RemoteTelegramMessage[] = [];
    let offsetId = options.offsetId ?? 0;
    let oldestMessageId: number | null = null;
    let hasMoreOlder = false;

    while (collected.length < maxMessages) {
      const batchLimit = Math.min(100, maxMessages - collected.length + 20);
      const batch = await client.getMessages(inputChannel, {
        limit: batchLimit,
        offsetId,
        minId: minMessageId,
      });
      if (!batch || batch.length === 0) {
        hasMoreOlder = false;
        break;
      }

      for (const msg of batch) {
        if (oldestMessageId === null || msg.id < oldestMessageId) {
          oldestMessageId = msg.id;
        }
        if (minMessageId > 0 && msg.id <= minMessageId) continue;
        const extracted = extractRemoteTelegramMessage(msg, channel.channelId);
        if (extracted) {
          collected.push(extracted);
        }
      }

      if (batch.length < batchLimit) {
        hasMoreOlder = false;
        break;
      }

      offsetId = batch[batch.length - 1].id;
      hasMoreOlder = true;
      if (minMessageId === 0 && collected.length >= maxMessages) {
        break;
      }
    }

    return {
      messages: collected,
      hasMoreOlder,
      oldestMessageId,
    };
  });
}

export async function fetchRealChannelMessages(
  channel: TelegramStorageChannel,
  minMessageId = 0,
  maxMessages = 100
): Promise<RemoteTelegramMessage[]> {
  const page = await fetchRealChannelMessagesPage(channel, { minMessageId, maxMessages });
  return page.messages;
}

export async function searchRealChannelMessages(
  channel: TelegramStorageChannel,
  query: string,
  limit = 50
): Promise<RemoteTelegramMessage[]> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient();
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });

    const res = await client.invoke(
      new Api.messages.Search({
        peer: inputChannel,
        q: query.trim(),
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
    );

    const rawMessages = ('messages' in res ? res.messages : []) as Api.TypeMessage[];
    const out: RemoteTelegramMessage[] = [];
    for (const msg of rawMessages) {
      const extracted = extractRemoteTelegramMessage(msg, channel.channelId);
      if (extracted) out.push(extracted);
    }
    return out;
  });
}

export async function fetchChannelRecoveryMetadata(
  channel: TelegramStorageChannel
): Promise<RemoteTelegramMessage[]> {
  const queries = ['"type":"folder"', '"type":"tombstone"', '"type":"restore"', '"type":"object_meta"'];
  const dedup = new Map<number, RemoteTelegramMessage>();

  for (const q of queries) {
    try {
      const found = await searchRealChannelMessages(channel, q, 100);
      for (const item of found) {
        dedup.set(item.messageId, item);
      }
    } catch {
      // Continue remaining recovery queries if a single search encounters transient issue
    }
  }
  return Array.from(dedup.values()).sort((a, b) => a.messageId - b.messageId);
}

export async function fetchRealChannelStateAndDiff(
  channel: TelegramStorageChannel,
  lastPts: number,
  activeMessageIds: number[]
): Promise<{
  currentPts: number;
  newMessages: RemoteTelegramMessage[];
  deletedMessageIds: number[];
  tooLong: boolean;
}> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient();
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });

    const full = await client.invoke(new Api.channels.GetFullChannel({ channel: inputChannel }));
    const currentPts = Number((full.fullChat as { pts?: number })?.pts ?? 0);

    const newMsgMap = new Map<number, RemoteTelegramMessage>();
    const deletedSet = new Set<number>();
    let tooLong = false;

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
          for (const msg of diff.newMessages ?? []) {
            const extracted = extractRemoteTelegramMessage(msg, channel.channelId);
            if (extracted) newMsgMap.set(extracted.messageId, extracted);
          }
          for (const upd of diff.otherUpdates ?? []) {
            if (upd instanceof Api.UpdateDeleteChannelMessages) {
              for (const delId of upd.messages ?? []) {
                deletedSet.add(Number(delId));
              }
            }
          }
          cursorPts = diff.pts;
          if (diff.final || cursorPts >= currentPts) break;
        } else if (diff instanceof Api.updates.ChannelDifferenceTooLong) {
          tooLong = true;
          for (const msg of diff.messages ?? []) {
            const extracted = extractRemoteTelegramMessage(msg, channel.channelId);
            if (extracted) newMsgMap.set(extracted.messageId, extracted);
          }
          break;
        } else {
          break;
        }
      }
    }

    // Batched active message existence verification guarantees zero ghost files
    const uniqueIds = Array.from(
      new Set(activeMessageIds.filter((id) => Number.isFinite(id) && id > 0))
    );
    for (let i = 0; i < uniqueIds.length; i += 100) {
      const chunk = uniqueIds.slice(i, i + 100);
      const msgs = await client.getMessages(inputChannel, { ids: chunk });
      for (let idx = 0; idx < chunk.length; idx++) {
        const m = msgs?.[idx];
        if (!m || m instanceof Api.MessageEmpty) {
          deletedSet.add(chunk[idx]);
        }
      }
    }

    return {
      currentPts,
      newMessages: Array.from(newMsgMap.values()),
      deletedMessageIds: Array.from(deletedSet),
      tooLong,
    };
  });
}

export async function deleteRealChannelMessages(
  channel: TelegramStorageChannel,
  messageIds: number[]
): Promise<number> {
  const validIds = Array.from(new Set(messageIds.filter((id) => Number.isFinite(id) && id > 0)));
  if (validIds.length === 0) return 0;

  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient();
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(channel.channelId),
      accessHash: bigInt(channel.accessHash),
    });

    const res = await client.invoke(
      new Api.channels.DeleteMessages({
        channel: inputChannel,
        id: validIds,
      })
    );
    return Number(res?.ptsCount ?? validIds.length);
  });
}

export function subscribeToChannelUpdates(
  channelId: string,
  handlers: {
    onNewMessage?: (msg: RemoteTelegramMessage) => void;
    onDeletedMessages?: (messageIds: number[]) => void;
  }
): () => void {
  const client = activeClient;
  if (!client) return () => {};

  const eventFilter = new Raw({});
  const callback = (update: Api.TypeUpdate) => {
    if (update instanceof Api.UpdateNewChannelMessage) {
      const msg = update.message;
      if (msg instanceof Api.Message && msg.peerId instanceof Api.PeerChannel) {
        if (String(msg.peerId.channelId) === String(channelId)) {
          const extracted = extractRemoteTelegramMessage(msg, channelId);
          if (extracted) {
            handlers.onNewMessage?.(extracted);
          }
        }
      }
    } else if (update instanceof Api.UpdateDeleteChannelMessages) {
      if (String(update.channelId) === String(channelId) && Array.isArray(update.messages)) {
        handlers.onDeletedMessages?.(update.messages.map((id) => Number(id)));
      }
    }
  };

  client.addEventHandler(callback, eventFilter);
  return () => {
    try {
      client.removeEventHandler(callback, eventFilter);
    } catch {
      // Ignore cleanup if client already destroyed
    }
  };
}

export async function uploadRealFileToChannel(params: {
  file: File;
  fileId: string;
  folderId: string;
  channel: TelegramStorageChannel;
  abortSignal: AbortSignal;
  onProgress: (info: {
    percent: number;
    uploadedBytes: number;
    speedBytesPerSec: number;
    partsUploaded: number;
  }) => void;
}): Promise<{ telegramMessageId: number; checksum: string; uploadedAt: string }> {
  const { file, fileId, folderId, channel, abortSignal, onProgress } = params;
  throwIfAborted(abortSignal);
  await raceWithAbort(getOrCreateTelegramClient(), abortSignal);
  throwIfAborted(abortSignal);

  const isBigFile = file.size > BIG_FILE_THRESHOLD_BYTES;
  const totalParts = Math.max(1, Math.ceil(file.size / TELEGRAM_FILE_PART_SIZE_BYTES));
  const telegramFileId = bigInt.randBetween('100000000000', '999999999999999');

  let nextPart = 0;
  let uploadedBytes = 0;
  const startedAt = Date.now();

  async function worker() {
    while (nextPart < totalParts) {
      throwIfAborted(abortSignal);
      const partIdx = nextPart++;
      const start = partIdx * TELEGRAM_FILE_PART_SIZE_BYTES;
      const end = Math.min(file.size, start + TELEGRAM_FILE_PART_SIZE_BYTES);
      const sliceBuffer = await raceWithAbort(file.slice(start, end).arrayBuffer(), abortSignal);
      throwIfAborted(abortSignal);
      const buf = Buffer.from(sliceBuffer);

      let attempts = 0;
      while (attempts < 4) {
        throwIfAborted(abortSignal);
        try {
          const active = await raceWithAbort(getOrCreateTelegramClient(), abortSignal);
          if (isBigFile) {
            await raceWithAbort(
              active.invoke(
                new Api.upload.SaveBigFilePart({
                  fileId: telegramFileId,
                  filePart: partIdx,
                  fileTotalParts: totalParts,
                  bytes: buf,
                })
              ),
              abortSignal
            );
          } else {
            await raceWithAbort(
              active.invoke(
                new Api.upload.SaveFilePart({
                  fileId: telegramFileId,
                  filePart: partIdx,
                  bytes: buf,
                })
              ),
              abortSignal
            );
          }
          break;
        } catch (err) {
          if (abortSignal.aborted || (err instanceof Error && err.message === 'UPLOAD_CANCELLED')) {
            throw new Error('UPLOAD_CANCELLED');
          }
          const norm = normalizeMtprotoError(err);
          if (norm.isAuthInvalid) {
            throw toTelegramError(err);
          }
          if (norm.code === 'FLOOD_WAIT' && norm.waitSeconds) {
            await sleepWithAbort((norm.waitSeconds + 1) * 1000, abortSignal);
            attempts++;
            continue;
          }
          if (norm.code === 'NETWORK_TIMEOUT') {
            await destroyActiveClient();
          }
          attempts++;
          if (attempts >= 4) throw toTelegramError(err);
          await sleepWithAbort(800 * attempts, abortSignal);
        }
      }

      if (abortSignal.aborted) {
        throw new Error('UPLOAD_CANCELLED');
      }

      uploadedBytes += end - start;
      const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
      if (!abortSignal.aborted) {
        onProgress({
          uploadedBytes,
          percent: file.size === 0 ? 100 : Math.min(100, (uploadedBytes / file.size) * 100),
          speedBytesPerSec: uploadedBytes / elapsedSec,
          partsUploaded: partIdx + 1,
        });
      }
    }
  }

  await raceWithAbort(
    Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, () => worker())),
    abortSignal
  );

  throwIfAborted(abortSignal);
  const headSlice = await raceWithAbort(
    file.slice(0, Math.min(file.size, TELEGRAM_FILE_PART_SIZE_BYTES)).arrayBuffer(),
    abortSignal
  );
  throwIfAborted(abortSignal);
  const checksum = await raceWithAbort(computeSha256Hex(headSlice), abortSignal);
  throwIfAborted(abortSignal);
  const uploadedAt = new Date().toISOString();

  const { caption } = serializeCaptionMetadata({
    schemaVersion: 1,
    type: 'file',
    fileId,
    fileName: file.name,
    folderId,
    mimeType: file.type || 'application/octet-stream',
    fileSize: file.size,
    checksum,
    uploadedAt,
  });

  const inputFile = isBigFile
    ? new Api.InputFileBig({ id: telegramFileId, parts: totalParts, name: file.name })
    : new Api.InputFile({ id: telegramFileId, parts: totalParts, name: file.name, md5Checksum: '' });

  const inputChannel = new Api.InputChannel({
    channelId: bigInt(channel.channelId),
    accessHash: bigInt(channel.accessHash),
  });

  const sent = await raceWithAbort(
    withTelegramRetry(async () => {
      throwIfAborted(abortSignal);
      const active = await getOrCreateTelegramClient();
      return active.sendFile(inputChannel, {
        file: inputFile,
        caption,
        forceDocument: true,
      });
    }),
    abortSignal
  );

  return {
    telegramMessageId: sent.id,
    checksum,
    uploadedAt,
  };
}

export async function downloadRealFileFromChannel(params: {
  channel: TelegramStorageChannel;
  telegramMessageId: number;
  mimeType: string;
}): Promise<Blob> {
  return withTelegramRetry(async () => {
    const client = await getOrCreateTelegramClient();
    const inputChannel = new Api.InputChannel({
      channelId: bigInt(params.channel.channelId),
      accessHash: bigInt(params.channel.accessHash),
    });

    const msgs = await client.getMessages(inputChannel, { ids: [params.telegramMessageId] });
    const msg = msgs?.[0];
    if (!msg || !msg.media) {
      throw new Error('File message not found in your Telegram storage channel.');
    }

    const downloaded = await client.downloadMedia(msg, {});
    if (!downloaded) {
      throw new Error('Unable to download file from Telegram storage channel.');
    }

    if (typeof downloaded === 'string') {
      return new Blob([downloaded], { type: params.mimeType || 'application/octet-stream' });
    }

    const bytes = new Uint8Array(downloaded);
    return new Blob(
      [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)],
      { type: params.mimeType || 'application/octet-stream' }
    );
  });
}
