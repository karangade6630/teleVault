import './polyfills';
import { Buffer } from 'buffer';
import bigInt from 'big-integer';
import { Api, TelegramClient } from 'telegram';
import { Logger, LogLevel } from 'telegram/extensions/Logger';
import { StringSession } from 'telegram/sessions';
import { normalizeWebSocketSession } from './sessionNormalizer';

interface AndroidBridgeNative {
  postMessage(jsonPayload: string): void;
}

declare global {
  interface Window {
    AndroidBridge?: AndroidBridgeNative;
    TeleVaultBridge?: {
      call(requestId: string, method: string, argsJson: string): void;
    };
  }
}

interface PendingUploadSession {
  fileId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  caption: string;
  telegramFileId: bigInt.BigInteger;
  totalParts: number;
  isBigFile: boolean;
  cancelled: boolean;
}

const BIG_FILE_THRESHOLD_BYTES = 10 * 1024 * 1024;
const PART_SIZE_BYTES = 512 * 1024;

let configuredApiId = 0;
let activeClient: TelegramClient | null = null;
let activeSessionString = '';
let pendingConnectPromise: Promise<TelegramClient> | null = null;
const activeUploads = new Map<string, PendingUploadSession>();
const directAuthSessions = new Map<
  string,
  {
    client: TelegramClient;
    apiId: number;
    apiHash: string;
    phoneNumber: string;
    phoneCodeHash: string;
  }
>();

function emitToAndroid(payload: Record<string, unknown>): void {
  try {
    window.AndroidBridge?.postMessage(JSON.stringify(payload));
  } catch (err) {
    console.error('Failed emitting message to AndroidBridge', err);
  }
}

function rawErrorMessage(err: unknown): string {
  const e = err as { errorMessage?: string; message?: string } | null | undefined;
  return String(e?.errorMessage || e?.message || err || 'Telegram connection failed');
}

function isAuthInvalidMessage(raw: string): boolean {
  return (
    raw.includes('AUTH_KEY_UNREGISTERED') ||
    raw.includes('SESSION_REVOKED') ||
    raw.includes('SESSION_EXPIRED') ||
    raw.includes('AUTH_KEY_DUPLICATED') ||
    raw.includes('USER_DEACTIVATED')
  );
}

function isTransientNetworkMessage(raw: string): boolean {
  return (
    raw === 'TIMEOUT' ||
    raw === 'Not connected' ||
    raw.includes('TIMEOUT') ||
    raw.includes('Not connected') ||
    raw.includes('Connection closed') ||
    raw.includes('WebSocket was closed') ||
    raw.includes('ECONNRESET') ||
    raw.includes('ETIMEDOUT') ||
    raw.includes('EPIPE') ||
    raw.includes('Connection reset')
  );
}

function isChannelUnavailableMessage(raw: string): boolean {
  return (
    raw.includes('CHANNEL_INVALID') ||
    raw.includes('CHANNEL_PRIVATE') ||
    raw.includes('USER_BANNED_IN_CHANNEL') ||
    raw.includes('CHAT_ID_INVALID') ||
    raw.includes('CHANNEL_PUBLIC_GROUP_NA')
  );
}

function isChannelPermissionDeniedMessage(raw: string): boolean {
  return (
    raw.includes('CHAT_ADMIN_REQUIRED') ||
    raw.includes('CHAT_WRITE_FORBIDDEN') ||
    raw.includes('RIGHT_FORBIDDEN') ||
    raw.includes('MESSAGE_DELETE_FORBIDDEN')
  );
}

function normalizeError(err: unknown): { code: string; waitSeconds?: number; message: string } {
  const raw = rawErrorMessage(err);
  const flood = raw.match(/FLOOD_WAIT_(\d+)/);
  if (flood && flood[1]) {
    const secs = Number.parseInt(flood[1], 10);
    return {
      code: 'FLOOD_WAIT',
      waitSeconds: secs,
      message: `Telegram rate limit active. Please wait ${secs} seconds before retrying.`,
    };
  }
  if (isAuthInvalidMessage(raw)) {
    return {
      code: 'SESSION_EXPIRED',
      message: 'Telegram session expired or revoked. Please sign in again.',
    };
  }
  if (isChannelUnavailableMessage(raw)) {
    return {
      code: 'CHANNEL_UNAVAILABLE',
      message: 'Telegram channel is unavailable, deleted, or your access was removed.',
    };
  }
  if (isChannelPermissionDeniedMessage(raw)) {
    return {
      code: 'CHANNEL_PERMISSION_DENIED',
      message: 'Telegram denied channel permission. Ensure you are an admin with post and delete rights.',
    };
  }
  if (isTransientNetworkMessage(raw)) {
    return {
      code: 'NETWORK_TIMEOUT',
      message: 'Connection to Telegram servers interrupted. Please retry.',
    };
  }
  return { code: 'TELEGRAM_ERROR', message: raw };
}

function toBridgeError(err: unknown): Error {
  const norm = normalizeError(err);
  return Object.assign(new Error(norm.message), {
    code: norm.code,
    waitSeconds: norm.waitSeconds,
  });
}

async function destroyActiveClient(): Promise<void> {
  const toDestroy = activeClient;
  activeClient = null;
  pendingConnectPromise = null;
  if (toDestroy) {
    try {
      await toDestroy.destroy();
    } catch {
      // Ignore teardown errors
    }
  }
}

async function getClient(savedSessionString?: string): Promise<TelegramClient> {
  if (!configuredApiId || configuredApiId <= 0) {
    throw Object.assign(new Error('No authenticated Telegram session active. Please sign in first.'), {
      code: 'SESSION_MISSING',
    });
  }

  const rawTargetSession = savedSessionString ?? activeSessionString;
  if (!rawTargetSession) {
    throw Object.assign(new Error('No active Telegram session string. Please sign in first.'), {
      code: 'SESSION_MISSING',
    });
  }
  const targetSession = await normalizeWebSocketSession(rawTargetSession);

  if (
    activeClient &&
    savedSessionString !== undefined &&
    savedSessionString !== '' &&
    targetSession !== activeSessionString
  ) {
    await destroyActiveClient();
  }

  if (activeClient && !(activeClient as unknown as { _destroyed?: boolean })._destroyed) {
    if (activeClient.connected) return activeClient;
    try {
      await activeClient.connect();
      if (activeClient.connected) return activeClient;
    } catch {
      await destroyActiveClient();
    }
  }

  if (pendingConnectPromise) {
    return pendingConnectPromise;
  }

  const connectHolder: { promise: Promise<TelegramClient> | null } = { promise: null };
  connectHolder.promise = (async () => {
    const session = new StringSession(targetSession);
    // Restores authenticated StringSession directly; login secrets live solely on backend
    const client = new TelegramClient(session, configuredApiId, 'backend-managed-auth', {
      connectionRetries: 3,
      reconnectRetries: 3,
      retryDelay: 800,
      timeout: 15,
      autoReconnect: true,
      useWSS: true,
      baseLogger: new Logger(LogLevel.NONE),
      deviceModel: 'TeleVault Android',
      systemVersion: 'Android MTProto',
      appVersion: '1.0.0',
    });

    (client as unknown as { _errorHandler?: (e: unknown) => Promise<void> })._errorHandler = async () => {};

    try {
      await client.connect();
      activeClient = client;
      activeSessionString = await normalizeWebSocketSession(
        (client.session as StringSession).save() || targetSession
      );
      return client;
    } catch (err) {
      try {
        await client.destroy();
      } catch {
        // Ignore cleanup errors
      }
      throw err;
    } finally {
      if (pendingConnectPromise === connectHolder.promise) {
        pendingConnectPromise = null;
      }
    }
  })();

  pendingConnectPromise = connectHolder.promise;
  return connectHolder.promise;
}

async function withTelegramRetry<T>(
  operation: (client: TelegramClient) => Promise<T>,
  options: { maxAttempts?: number; savedSessionString?: string } = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const client = await getClient(attempt === 1 ? options.savedSessionString : undefined);
      return await operation(client);
    } catch (err) {
      lastError = err;
      const raw = rawErrorMessage(err);
      if (raw === 'UPLOAD_CANCELLED' || raw === 'DOWNLOAD_CANCELLED') {
        throw err;
      }

      const norm = normalizeError(err);
      if (norm.code === 'SESSION_EXPIRED') {
        await destroyActiveClient();
        activeSessionString = '';
        throw toBridgeError(err);
      }

      if (norm.code === 'FLOOD_WAIT' && norm.waitSeconds && norm.waitSeconds <= 45 && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, (norm.waitSeconds! + 1) * 1000));
        continue;
      }

      if (isTransientNetworkMessage(raw) && attempt < maxAttempts) {
        await destroyActiveClient();
        await new Promise((r) => setTimeout(r, 600 * attempt));
        continue;
      }

      throw toBridgeError(err);
    }
  }

  throw toBridgeError(lastError);
}

function userProfileFromApi(me: Api.User, fallbackPhone = '') {
  return {
    userId: String(me.id),
    phone: me.phone ? `+${me.phone.replace(/^\+/, '')}` : fallbackPhone,
    displayName: [me.firstName, me.lastName].filter(Boolean).join(' ') || 'Telegram User',
    username: me.username || '',
    isPremium: Boolean(me.premium),
  };
}

function base64ToUint8Array(base64: string): Uint8Array {
  return Uint8Array.from(Buffer.from(base64, 'base64'));
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

const tvMsgCache = new Map<string, Api.Message>();
const tvMaxCache = 300;

function tvCachePut(channelId: string, msg: unknown): void {
  if (!msg) return;
  const m = msg as Api.Message & { className?: string };
  if ((m.className !== 'Message' && !(m instanceof Api.Message)) || typeof m.id !== 'number') {
    return;
  }
  const key = `${channelId}:${m.id}`;
  if (tvMsgCache.has(key)) {
    tvMsgCache.delete(key);
  }
  tvMsgCache.set(key, m);
  if (tvMsgCache.size > tvMaxCache) {
    const oldest = tvMsgCache.keys().next().value;
    if (oldest !== undefined) tvMsgCache.delete(oldest);
  }
}

function tvCacheGet(channelId: string, messageId: number): Api.Message | null {
  const key = `${channelId}:${messageId}`;
  const hit = tvMsgCache.get(key);
  if (!hit) return null;
  tvMsgCache.delete(key);
  tvMsgCache.set(key, hit);
  return hit;
}

const tvJpgHead = Buffer.from(
  'ffd8ffe000104a46494600010100000100010000ffdb004300281c1e231e19282321232d2b28303c64413c37373c7b585d4964918099968f808c8aa0b4e6c3a0aadaad8a8cc8ffcbdaeef5ffffff9bc1fffffffaffe6fdfff8ffdb0043012b2d2d3c353c76414176f8a58ca5f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8ffc00011080000000003012200021101031101ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffc4001f0100030101010101010101010000000000000102030405060708090a0bffc400b51100020102040403040705040400010277000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9faffda000c03010002110311003f00',
  'hex'
);
const tvJpgFoot = Buffer.from('ffd9', 'hex');

function tvStrippedToJpg(bytes: Uint8Array | Buffer): Buffer {
  if (!bytes || bytes.length < 3 || bytes[0] !== 1) {
    return Buffer.from(bytes || []);
  }
  const head = Buffer.from(tvJpgHead);
  head[164] = bytes[1] ?? 0;
  head[166] = bytes[2] ?? 0;
  const body = Buffer.from(bytes.subarray ? bytes.subarray(3) : bytes.slice(3));
  return Buffer.concat([head, body, tvJpgFoot]);
}

function tvInlineThumbBytes(msg: Api.Message): Buffer | null {
  if (!msg || !msg.media) return null;
  const media = msg.media as { photo?: Api.Photo; document?: Api.Document };
  const photo = media.photo instanceof Api.Photo ? media.photo : null;
  const doc = media.document instanceof Api.Document ? media.document : null;
  const sizes = [...(photo?.sizes ?? []), ...(doc?.thumbs ?? [])] as Array<{
    className?: string;
    type?: string;
    bytes?: Uint8Array;
  }>;

  for (const item of sizes) {
    if (
      (item.className === 'PhotoCachedSize' || item instanceof Api.PhotoCachedSize) &&
      item.bytes &&
      item.bytes.length > 0
    ) {
      return Buffer.from(item.bytes);
    }
  }
  for (const item of sizes) {
    if (
      (item.className === 'PhotoStrippedSize' ||
        item instanceof Api.PhotoStrippedSize ||
        item.type === 'i') &&
      item.bytes &&
      item.bytes.length >= 3 &&
      item.bytes[0] === 1
    ) {
      return tvStrippedToJpg(item.bytes);
    }
  }
  return null;
}

function tvSelectThumbSize(sizes: Api.TypePhotoSize[] | undefined): { type?: string } | null {
  if (!sizes || sizes.length === 0) return null;
  const typed = sizes as Array<{ className?: string; type?: string }>;
  for (const preferred of ['m', 'x', 's', 'y']) {
    const match = typed.find(
      (s) =>
        s &&
        s.type === preferred &&
        s.className !== 'PhotoStrippedSize' &&
        s.className !== 'PhotoPathSize'
    );
    if (match) return match;
  }
  return (
    typed.find(
      (s) =>
        s &&
        s.type &&
        s.type !== 'i' &&
        s.type !== 'j' &&
        s.className !== 'PhotoStrippedSize' &&
        s.className !== 'PhotoPathSize'
    ) || null
  );
}

async function tvDownloadThumbBytes(client: TelegramClient, msg: Api.Message): Promise<Buffer | null> {
  if (!msg || !msg.media) return null;
  const media = msg.media as { document?: Api.Document; photo?: Api.Photo };
  const doc = media.document instanceof Api.Document ? media.document : null;
  const photo = media.photo instanceof Api.Photo ? media.photo : null;

  let location: Api.TypeInputFileLocation | null = null;
  let dcId: number | undefined;

  if (doc) {
    const picked = tvSelectThumbSize(doc.thumbs);
    if (picked?.type) {
      location = new Api.InputDocumentFileLocation({
        id: doc.id,
        accessHash: doc.accessHash,
        fileReference: doc.fileReference,
        thumbSize: picked.type,
      });
      dcId = doc.dcId;
    }
  } else if (photo) {
    const picked = tvSelectThumbSize(photo.sizes);
    if (picked?.type) {
      location = new Api.InputPhotoFileLocation({
        id: photo.id,
        accessHash: photo.accessHash,
        fileReference: photo.fileReference,
        thumbSize: picked.type,
      });
      dcId = photo.dcId;
    }
  }

  if (location) {
    let activeDc = dcId;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const sender = await client.getSender(activeDc as number);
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
        const e = err as { newDc?: number };
        if (typeof e?.newDc === 'number') {
          activeDc = e.newDc;
          continue;
        }
        break;
      }
    }
  }

  return tvInlineThumbBytes(msg);
}

function tvResolveMediaTarget(msg: Api.Message): {
  location: Api.TypeInputFileLocation;
  dcId?: number;
  totalBytes: number;
} | null {
  if (!msg || !msg.media) return null;
  if (msg.media instanceof Api.MessageMediaDocument && msg.media.document instanceof Api.Document) {
    const doc = msg.media.document;
    return {
      location: new Api.InputDocumentFileLocation({
        id: doc.id,
        accessHash: doc.accessHash,
        fileReference: doc.fileReference,
        thumbSize: '',
      }),
      dcId: doc.dcId,
      totalBytes: Number(doc.size || 0),
    };
  }
  if (msg.media instanceof Api.MessageMediaPhoto && msg.media.photo instanceof Api.Photo) {
    const photo = msg.media.photo;
    const sizes = (photo.sizes ?? []) as Array<{
      className?: string;
      type?: string;
      size?: number;
      sizes?: number[];
    }>;
    let bestType: string | null = null;
    let bestBytes = 0;
    for (const s of sizes) {
      if (!s.type || s.className === 'PhotoStrippedSize' || s.className === 'PhotoPathSize') {
        continue;
      }
      let len = 0;
      if (typeof s.size === 'number') {
        len = s.size;
      } else if (Array.isArray(s.sizes) && s.sizes.length > 0) {
        len = Math.max(...s.sizes);
      }
      if (len > bestBytes || (!bestType && len >= 0)) {
        bestBytes = len;
        bestType = s.type;
      }
    }
    if (!bestType) {
      for (const fallback of ['w', 'y', 'x', 'm', 's']) {
        if (sizes.some((s) => s.type === fallback)) {
          bestType = fallback;
          break;
        }
      }
    }
    if (bestType && bestBytes > 0) {
      return {
        location: new Api.InputPhotoFileLocation({
          id: photo.id,
          accessHash: photo.accessHash,
          fileReference: photo.fileReference,
          thumbSize: bestType,
        }),
        dcId: photo.dcId,
        totalBytes: bestBytes,
      };
    }
  }
  return null;
}

async function tvDownloadParallel(
  initialClient: TelegramClient,
  inputChannel: Api.InputChannel,
  messageId: number,
  channelId: string,
  target: { location: Api.TypeInputFileLocation; dcId?: number; totalBytes: number }
): Promise<Buffer> {
  let client = initialClient;
  const totalBytes = target.totalBytes;
  const chunkSize = totalBytes <= 2 * 1024 * 1024 ? 256 * 1024 : 512 * 1024;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSize));
  const concurrency = Math.min(totalChunks, totalBytes <= 2 * 1024 * 1024 ? 4 : 6);
  const chunks: Array<Buffer | undefined> = new Array(totalChunks);

  let activeLocation = target.location;
  let activeDc = target.dcId;
  let sender = await client.getSender(activeDc as number);
  let refRefreshPromise: Promise<void> | null = null;
  let refUpgraded = false;
  let nextIdx = 0;

  async function refreshFileRef(): Promise<void> {
    if (refRefreshPromise) return refRefreshPromise;
    refRefreshPromise = (async () => {
      if (refUpgraded) return;
      refUpgraded = true;
      const msgs = await client.getMessages(inputChannel, { ids: [messageId] });
      const fresh = msgs?.[0];
      if (fresh) {
        tvCachePut(channelId, fresh);
        const resolved = tvResolveMediaTarget(fresh as Api.Message);
        if (resolved) {
          activeLocation = resolved.location;
          if (resolved.dcId) {
            activeDc = resolved.dcId;
            sender = await client.getSender(activeDc);
          }
        }
      }
    })().finally(() => {
      refRefreshPromise = null;
    });
    return refRefreshPromise;
  }

  async function worker(): Promise<void> {
    for (;;) {
      const idx = nextIdx++;
      if (idx >= totalChunks) break;
      const offset = idx * chunkSize;
      const expectedLen = Math.min(chunkSize, totalBytes - offset);
      if (expectedLen <= 0) break;

      let partBuf: Buffer | null = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const res = (await client.invokeWithSender(
            new Api.upload.GetFile({
              location: activeLocation,
              offset: bigInt(offset),
              limit: chunkSize,
              precise: true,
              cdnSupported: false,
            }),
            sender
          )) as { className?: string; bytes?: Buffer | Uint8Array };

          if (res?.className === 'upload.FileCdnRedirect') {
            throw new Error('CDN_REDIRECT_UNSUPPORTED');
          }
          const raw = res?.bytes;
          partBuf = raw
            ? Buffer.isBuffer(raw)
              ? raw
              : Buffer.from(raw)
            : Buffer.alloc(0);
          break;
        } catch (err) {
          const raw = rawErrorMessage(err);
          const e = err as { newDc?: number };
          if (typeof e?.newDc === 'number') {
            activeDc = e.newDc;
            sender = await client.getSender(activeDc);
            continue;
          }
          if (raw.includes('FILEREF_UPGRADE_NEEDED') && !refUpgraded) {
            await refreshFileRef();
            continue;
          }
          const flood = raw.match(/FLOOD_WAIT_(\d+)/);
          if (flood && flood[1]) {
            await new Promise((r) => setTimeout(r, (Number.parseInt(flood[1], 10) + 1) * 1000));
            continue;
          }
          if (isTransientNetworkMessage(raw) && attempt < 3) {
            await destroyActiveClient();
            client = await getClient();
            sender = await client.getSender(activeDc as number);
            await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
            continue;
          }
          if (attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      }

      if (!partBuf) {
        throw new Error('Incomplete media chunk received from Telegram.');
      }
      chunks[idx] = partBuf.length > expectedLen ? Buffer.from(partBuf.subarray(0, expectedLen)) : partBuf;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return Buffer.concat(chunks.filter((c): c is Buffer => Boolean(c)));
}

function extractMessageRecord(msg: Api.TypeMessage, channelId: string) {
  if (!(msg instanceof Api.Message)) return null;
  tvCachePut(channelId, msg);

  const doc =
    msg.media instanceof Api.MessageMediaDocument && msg.media.document instanceof Api.Document
      ? msg.media.document
      : null;
  const photo =
    msg.media instanceof Api.MessageMediaPhoto && msg.media.photo instanceof Api.Photo
      ? msg.media.photo
      : null;
  const caption = msg.message || '';
  if (!caption && !doc && !photo) return null;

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

  let photoSizeBytes = 0;
  if (photo) {
    for (const s of photo.sizes ?? []) {
      if (s instanceof Api.PhotoSize && typeof s.size === 'number') {
        photoSizeBytes = Math.max(photoSizeBytes, s.size);
      } else if (s instanceof Api.PhotoSizeProgressive && Array.isArray(s.sizes) && s.sizes.length > 0) {
        photoSizeBytes = Math.max(photoSizeBytes, ...s.sizes);
      } else if (s instanceof Api.PhotoCachedSize && s.bytes) {
        photoSizeBytes = Math.max(photoSizeBytes, s.bytes.length);
      }
    }
  }

  return {
    messageId: msg.id,
    channelId,
    caption,
    dateEpochMillis: (msg.date || 0) * 1000,
    hasDocument: Boolean(doc),
    hasPhoto: Boolean(photo),
    documentFileName: documentFileName ?? null,
    documentSize: doc ? Number(doc.size || 0) : photoSizeBytes,
    documentMimeType: doc?.mimeType ?? (photo ? 'image/jpeg' : null),
    telegramFileId: doc ? String(doc.id) : photo ? String(photo.id) : null,
  };
}

async function handleMethod(method: string, args: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case 'configure': {
      configuredApiId = Number(args.apiId || 0);
      return { ok: configuredApiId > 0 };
    }

    case 'restoreSession': {
      const rawSessionStr = String(args.sessionString || '');
      const passedApiId = Number(args.apiId || 0);
      if (passedApiId > 0) configuredApiId = passedApiId;
      if (!rawSessionStr || configuredApiId <= 0) return { authorized: false };
      const normalizedInput = await normalizeWebSocketSession(rawSessionStr);
      return withTelegramRetry(async (client) => {
        const authorized = await client.isUserAuthorized();
        if (!authorized) {
          await destroyActiveClient();
          activeSessionString = '';
          return { authorized: false };
        }
        const me = (await client.getMe()) as Api.User;
        const savedSession = await normalizeWebSocketSession(
          (client.session as StringSession).save() || normalizedInput
        );
        activeSessionString = savedSession;
        return {
          authorized: true,
          sessionString: savedSession,
          user: userProfileFromApi(me),
        };
      }, { maxAttempts: 2, savedSessionString: normalizedInput });
    }

    case 'discoverStorageChannels': {
      const preferredTitle = String(args.preferredTitle || 'My Cloud Storage');
      return withTelegramRetry(async (client) => {
        const dialogs = await client.getDialogs({ limit: 100 });
        const candidateEntities: Api.Channel[] = [];
        for (const dialog of dialogs) {
          const entity = dialog.entity;
          if (!entity || !(entity instanceof Api.Channel) || !entity.broadcast || entity.username) {
            continue;
          }
          if (!entity.creator && !entity.adminRights) {
            continue;
          }
          candidateEntities.push(entity);
        }

        // Prioritize preferred title / TeleVault-looking titles first so discovery resolves rapidly.
        const prioritized = [...candidateEntities].sort((a, b) => {
          const aMatch = a.title === preferredTitle ? 0 : a.title.toLowerCase().includes('cloud') ? 1 : 2;
          const bMatch = b.title === preferredTitle ? 0 : b.title.toLowerCase().includes('cloud') ? 1 : 2;
          return aMatch - bMatch;
        });

        const probeSet = new Set(prioritized.slice(0, 16).map((c) => String(c.id)));
        const manifestResults = new Map<string, boolean>();
        const toProbe = prioritized.filter((c) => probeSet.has(String(c.id)));
        let cursor = 0;
        const workerCount = Math.min(4, toProbe.length);
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (cursor < toProbe.length) {
              const entity = toProbe[cursor++];
              if (!entity) continue;
              const chId = String(entity.id);
              let hasManifest = false;
              try {
                const recent = await Promise.race([
                  client.getMessages(entity, { limit: 10 }),
                  new Promise<never>((_, reject) =>
                    setTimeout(() => reject(new Error('MANIFEST_PROBE_TIMEOUT')), 5000)
                  ),
                ]);
                hasManifest = recent.some((m) => {
                  const text = (m.message || '').trim();
                  return text.includes('"channel_manifest"') && text.includes('"televault-cloud"');
                });
              } catch {
                hasManifest = false;
              }
              manifestResults.set(chId, hasManifest);
            }
          })
        );

        const ownedPrivateChannels = prioritized.map((entity) => {
          const chId = String(entity.id);
          return {
            channelId: chId,
            accessHash: String(entity.accessHash ?? ''),
            title: entity.title,
            hasManifest: manifestResults.get(chId) ?? false,
          };
        });

        const matchedDefault =
          ownedPrivateChannels.find((entry) => entry.hasManifest) ??
          ownedPrivateChannels.find((entry) => entry.title === preferredTitle) ??
          null;

        return {
          matchedDefault,
          channels: ownedPrivateChannels,
        };
      }, { maxAttempts: 2 });
    }

    case 'createStorageChannel': {
      const title = String(args.title || 'My Cloud Storage').trim() || 'My Cloud Storage';
      return withTelegramRetry(async (client) => {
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
        const manifest = JSON.stringify({
          schemaVersion: 1,
          type: 'channel_manifest',
          appIdentifier: 'televault-cloud',
          channelTitle: created.title,
          createdAt: new Date().toISOString(),
        });
        try {
          await client.sendMessage(inputChannel, { message: manifest });
        } catch {
          // Channel was already created on Telegram; do not fail or cause duplicate CreateChannel calls.
        }

        return {
          channelId: String(created.id),
          accessHash: String(created.accessHash ?? ''),
          title: created.title,
        };
      }, { maxAttempts: 1 });
    }

    case 'publishMetadataMessage': {
      const channelId = String(args.channelId);
      const accessHash = String(args.accessHash);
      const caption = String(args.caption);
      return withTelegramRetry(async (client) => {
        const inputChannel = new Api.InputChannel({
          channelId: bigInt(channelId),
          accessHash: bigInt(accessHash),
        });
        const sent = await client.sendMessage(inputChannel, { message: caption });
        return { messageId: sent.id };
      });
    }

    case 'uploadInit': {
      const uploadToken = String(args.uploadToken);
      const fileSize = Number(args.fileSize || 0);
      const totalParts = Math.max(1, Math.ceil(fileSize / PART_SIZE_BYTES));
      const isBigFile = fileSize > BIG_FILE_THRESHOLD_BYTES;
      activeUploads.set(uploadToken, {
        fileId: String(args.fileId),
        fileName: String(args.fileName),
        mimeType: String(args.mimeType || 'application/octet-stream'),
        fileSize,
        caption: String(args.caption),
        telegramFileId: bigInt.randBetween('100000000000', '999999999999999'),
        totalParts,
        isBigFile,
        cancelled: false,
      });
      return { totalParts, isBigFile, partSizeBytes: PART_SIZE_BYTES };
    }

    case 'uploadPart': {
      const uploadToken = String(args.uploadToken);
      const partIndex = Number(args.partIndex);
      const base64Data = String(args.base64Data || '');
      const session = activeUploads.get(uploadToken);
      if (!session) throw new Error('Upload session expired.');
      if (session.cancelled) throw new Error('UPLOAD_CANCELLED');

      let client = await getClient();
      const rawBuf = Buffer.from(base64ToUint8Array(base64Data));
      let attempts = 0;
      while (attempts < 4) {
        if (session.cancelled) throw new Error('UPLOAD_CANCELLED');
        try {
          if (session.isBigFile) {
            await client.invoke(
              new Api.upload.SaveBigFilePart({
                fileId: session.telegramFileId,
                filePart: partIndex,
                fileTotalParts: session.totalParts,
                bytes: rawBuf,
              })
            );
          } else {
            await client.invoke(
              new Api.upload.SaveFilePart({
                fileId: session.telegramFileId,
                filePart: partIndex,
                bytes: rawBuf,
              })
            );
          }
          break;
        } catch (err) {
          const raw = rawErrorMessage(err);
          const norm = normalizeError(err);
          if (norm.code === 'SESSION_EXPIRED') {
            await destroyActiveClient();
            throw toBridgeError(err);
          }
          if (norm.code === 'FLOOD_WAIT' && norm.waitSeconds) {
            await new Promise((r) => setTimeout(r, (norm.waitSeconds! + 1) * 1000));
            attempts++;
            continue;
          }
          attempts++;
          if (attempts >= 4) throw toBridgeError(err);
          if (isTransientNetworkMessage(raw)) {
            await destroyActiveClient();
            client = await getClient();
          }
          await new Promise((r) => setTimeout(r, 700 * attempts));
        }
      }
      return { partIndex, uploaded: true };
    }

    case 'uploadFinalize': {
      const uploadToken = String(args.uploadToken);
      const channelId = String(args.channelId);
      const accessHash = String(args.accessHash);
      const thumbBase64 = String(args.thumbBase64 || '');
      const width = Number(args.width || 0);
      const height = Number(args.height || 0);

      const session = activeUploads.get(uploadToken);
      if (!session) throw new Error('Upload session expired.');
      activeUploads.delete(uploadToken);
      if (session.cancelled) throw new Error('UPLOAD_CANCELLED');

      return withTelegramRetry(async (client) => {
        const inputFile = session.isBigFile
          ? new Api.InputFileBig({
              id: session.telegramFileId,
              parts: session.totalParts,
              name: session.fileName,
            })
          : new Api.InputFile({
              id: session.telegramFileId,
              parts: session.totalParts,
              name: session.fileName,
              md5Checksum: '',
            });

        const inputChannel = new Api.InputChannel({
          channelId: bigInt(channelId),
          accessHash: bigInt(accessHash),
        });

        let thumbParam: (Buffer & { name?: string }) | undefined;
        if (thumbBase64.length > 0) {
          const thumbBuf = Buffer.from(base64ToUint8Array(thumbBase64)) as Buffer & { name?: string };
          if (thumbBuf.length > 0) {
            thumbBuf.name = 'thumb.jpg';
            thumbParam = thumbBuf;
          }
        }

        const attributes: Api.TypeDocumentAttribute[] = [
          new Api.DocumentAttributeFilename({ fileName: session.fileName }),
        ];
        if (session.mimeType.startsWith('image/') && width > 0 && height > 0) {
          attributes.push(new Api.DocumentAttributeImageSize({ w: width, h: height }));
        } else if (session.mimeType.startsWith('video/') && width > 0 && height > 0) {
          attributes.push(
            new Api.DocumentAttributeVideo({
              duration: 0,
              w: width,
              h: height,
              supportsStreaming: true,
            })
          );
        }

        const sent = await client.sendFile(inputChannel, {
          file: inputFile,
          caption: session.caption,
          forceDocument: true,
          supportsStreaming: session.mimeType.startsWith('video/'),
          attributes,
          thumb: thumbParam,
        });
        tvCachePut(channelId, sent);
        return {
          messageId: sent.id,
          telegramFileId: String(session.telegramFileId),
        };
      });
    }

    case 'cancelUpload': {
      const uploadToken = String(args.uploadToken);
      const session = activeUploads.get(uploadToken);
      if (session) session.cancelled = true;
      return { cancelled: true };
    }

    case 'cancelUploadByFileId': {
      const fileId = String(args.fileId || '');
      let cancelledCount = 0;
      for (const [, session] of activeUploads.entries()) {
        if (session.fileId === fileId) {
          session.cancelled = true;
          cancelledCount++;
        }
      }
      return { cancelledCount };
    }

    case 'verifyChannelAccess': {
      const channelId = String(args.channelId || '').trim();
      const accessHash = String(args.accessHash || '').trim();
      if (!channelId || !accessHash) {
        return {
          accessible: false,
          canPost: false,
          canDelete: false,
          title: '',
          pts: 0,
          reasonCode: 'CHANNEL_UNAVAILABLE',
          message: 'No Telegram channel configured.',
        };
      }
      try {
        return await withTelegramRetry(async (client) => {
          const inputChannel = new Api.InputChannel({
            channelId: bigInt(channelId),
            accessHash: bigInt(accessHash),
          });
          const full = await client.invoke(new Api.channels.GetFullChannel({ channel: inputChannel }));
          const entity = full.chats?.find((c): c is Api.Channel => c instanceof Api.Channel);
          if (!entity) {
            return {
              accessible: false,
              canPost: false,
              canDelete: false,
              title: '',
              pts: 0,
              reasonCode: 'CHANNEL_UNAVAILABLE',
              message: 'Telegram channel no longer exists.',
            };
          }
          if (entity.left) {
            return {
              accessible: false,
              canPost: false,
              canDelete: false,
              title: entity.title || '',
              pts: 0,
              reasonCode: 'CHANNEL_UNAVAILABLE',
              message: 'You are no longer a member of this Telegram channel.',
            };
          }
          const isCreator = Boolean(entity.creator);
          const canPost =
            isCreator ||
            Boolean(entity.adminRights?.postMessages) ||
            (!entity.broadcast && !entity.defaultBannedRights?.sendMessages);
          const canDelete = isCreator || Boolean(entity.adminRights?.deleteMessages);
          const pts = Number((full.fullChat as { pts?: number })?.pts ?? 0);
          if (!canPost) {
            return {
              accessible: false,
              canPost: false,
              canDelete,
              title: entity.title || '',
              pts,
              reasonCode: 'CHANNEL_PERMISSION_DENIED',
              message: 'You do not have permission to post files to this Telegram channel.',
            };
          }
          return {
            accessible: true,
            canPost,
            canDelete,
            title: entity.title || '',
            pts,
          };
        }, { maxAttempts: 2 });
      } catch (err) {
        const norm = err && typeof err === 'object' && 'code' in err
          ? (err as { code?: string; message?: string })
          : normalizeError(err);
        if (norm.code === 'CHANNEL_UNAVAILABLE' || norm.code === 'CHANNEL_PERMISSION_DENIED') {
          return {
            accessible: false,
            canPost: false,
            canDelete: false,
            title: '',
            pts: 0,
            reasonCode: norm.code,
            message: norm.message || 'Telegram channel is no longer accessible.',
          };
        }
        throw err;
      }
    }

    case 'fetchChannelHistory': {
      const channelId = String(args.channelId);
      const accessHash = String(args.accessHash);
      const limit = Math.min(200, Math.max(10, Number(args.limit || 50)));
      const offsetId = Math.max(0, Number(args.offsetId || 0));
      return withTelegramRetry(async (client) => {
        const inputChannel = new Api.InputChannel({
          channelId: bigInt(channelId),
          accessHash: bigInt(accessHash),
        });
        const full = await client.invoke(new Api.channels.GetFullChannel({ channel: inputChannel }));
        const entity = full.chats?.find((c): c is Api.Channel => c instanceof Api.Channel);
        if (!entity || entity.left) {
          throw Object.assign(new Error('Telegram channel is unavailable or was left.'), {
            code: 'CHANNEL_UNAVAILABLE',
          });
        }
        const pts = Number((full.fullChat as { pts?: number })?.pts ?? 0);
        const title = entity.title ?? '';

        const msgs = await client.getMessages(
          inputChannel,
          offsetId > 0 ? { limit, offsetId } : { limit }
        );
        const records = msgs
          .map((m) => extractMessageRecord(m, channelId))
          .filter((r): r is NonNullable<typeof r> => r !== null);
        const rawIds = msgs
          .map((m) => Number((m as { id?: number })?.id ?? 0))
          .filter((id) => Number.isFinite(id) && id > 0);
        const oldestMessageId = rawIds.length > 0 ? Math.min(...rawIds) : offsetId;
        const hasMore = msgs.length >= limit;
        return { pts, title, messages: records, oldestMessageId, hasMore };
      });
    }

    case 'fetchChannelStateAndDiff': {
      const channelId = String(args.channelId);
      const accessHash = String(args.accessHash);
      const lastPts = Math.max(0, Number(args.lastPts || 0));
      const diffLimit = Math.min(200, Math.max(20, Number(args.diffLimit || 100)));
      const rawTrackedIds = Array.isArray(args.trackedMessageIds) ? args.trackedMessageIds : [];
      const trackedIds = Array.from(
        new Set(rawTrackedIds.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0))
      );

      return withTelegramRetry(async (client) => {
        const inputChannel = new Api.InputChannel({
          channelId: bigInt(channelId),
          accessHash: bigInt(accessHash),
        });
        const full = await client.invoke(new Api.channels.GetFullChannel({ channel: inputChannel }));
        const entity = full.chats?.find((c): c is Api.Channel => c instanceof Api.Channel);
        if (!entity || entity.left) {
          throw Object.assign(new Error('Telegram channel is unavailable or was left.'), {
            code: 'CHANNEL_UNAVAILABLE',
          });
        }

        let currentPts = Number((full.fullChat as { pts?: number })?.pts ?? 0);
        const title = entity.title ?? '';
        let diffTooLong = false;
        const deletedIds = new Set<number>();
        const newRecords = new Map<number, ReturnType<typeof extractMessageRecord>>();

        if (lastPts > 0) {
          let cursorPts = lastPts;
          for (let page = 0; page < 5; page++) {
            const diff = await client.invoke(
              new Api.updates.GetChannelDifference({
                channel: inputChannel,
                filter: new Api.ChannelMessagesFilterEmpty(),
                pts: cursorPts,
                limit: diffLimit,
                force: false,
              })
            );
            if (diff instanceof Api.updates.ChannelDifferenceEmpty) {
              currentPts = Number(diff.pts || currentPts);
              break;
            }
            if (diff instanceof Api.updates.ChannelDifferenceTooLong) {
              diffTooLong = true;
              const dialogPts = Number((diff.dialog as { pts?: number })?.pts ?? 0);
              if (dialogPts > 0) currentPts = dialogPts;
              for (const m of diff.messages ?? []) {
                const rec = extractMessageRecord(m, channelId);
                if (rec) newRecords.set(rec.messageId, rec);
              }
              break;
            }
            if (diff instanceof Api.updates.ChannelDifference) {
              currentPts = Number(diff.pts || currentPts);
              for (const m of diff.newMessages ?? []) {
                const rec = extractMessageRecord(m, channelId);
                if (rec) newRecords.set(rec.messageId, rec);
              }
              for (const upd of diff.otherUpdates ?? []) {
                if (upd instanceof Api.UpdateDeleteChannelMessages) {
                  for (const delId of upd.messages ?? []) {
                    const n = Number(delId);
                    if (Number.isFinite(n) && n > 0) deletedIds.add(n);
                  }
                } else if (
                  upd instanceof Api.UpdateEditChannelMessage &&
                  upd.message instanceof Api.Message
                ) {
                  const rec = extractMessageRecord(upd.message, channelId);
                  if (rec) newRecords.set(rec.messageId, rec);
                }
              }
              if (diff.final || Number(diff.pts) === cursorPts) {
                break;
              }
              cursorPts = Number(diff.pts);
            } else {
              break;
            }
          }
        }

        // Batched existence audit across tracked message IDs to detect deletions outside recent diff window.
        const remainingToVerify = trackedIds.filter((id) => !deletedIds.has(id));
        const verifiedIds: number[] = [];
        for (let i = 0; i < remainingToVerify.length; i += 100) {
          const batch = remainingToVerify.slice(i, i + 100);
          const fetched = await client.getMessages(inputChannel, { ids: batch });
          const presentMap = new Map<number, Api.Message>();
          for (const item of fetched ?? []) {
            if (item instanceof Api.Message && typeof item.id === 'number') {
              presentMap.set(item.id, item);
              tvCachePut(channelId, item);
            }
          }
          for (const id of batch) {
            if (presentMap.has(id)) {
              verifiedIds.push(id);
            } else {
              deletedIds.add(id);
            }
          }
        }

        return {
          pts: currentPts,
          title,
          diffTooLong,
          newMessages: Array.from(newRecords.values()).filter((r): r is NonNullable<typeof r> => r !== null),
          deletedMessageIds: Array.from(deletedIds),
          verifiedMessageIds: verifiedIds,
        };
      });
    }

    case 'batchDownloadThumbnails': {
      const channelId = String(args.channelId);
      const accessHash = String(args.accessHash);
      const rawIds = Array.isArray(args.messageIds) ? args.messageIds : [];
      const uniqueIds = Array.from(
        new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0))
      ).slice(0, 50);

      if (uniqueIds.length === 0) return { thumbnails: [] };

      return withTelegramRetry(async (client) => {
        const inputChannel = new Api.InputChannel({
          channelId: bigInt(channelId),
          accessHash: bigInt(accessHash),
        });
        const msgMap = new Map<number, Api.Message>();
        const missingIds: number[] = [];
        for (const id of uniqueIds) {
          const cached = tvCacheGet(channelId, id);
          if (cached) {
            msgMap.set(id, cached);
          } else {
            missingIds.push(id);
          }
        }
        for (let i = 0; i < missingIds.length; i += 25) {
          const chunk = missingIds.slice(i, i + 25);
          try {
            const fetched = await client.getMessages(inputChannel, { ids: chunk });
            for (const m of fetched ?? []) {
              if (m && typeof m.id === 'number') {
                tvCachePut(channelId, m);
                msgMap.set(m.id, m as Api.Message);
              }
            }
          } catch {
            // Skip failed thumbnail metadata batch safely
          }
        }

        const thumbnails: Array<{ messageId: number; base64: string }> = [];
        let cursor = 0;
        const workerCount = Math.min(4, uniqueIds.length);
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (cursor < uniqueIds.length) {
              const id = uniqueIds[cursor++];
              if (id === undefined) continue;
              const msg = msgMap.get(id);
              if (!msg) continue;
              try {
                const bytes = await tvDownloadThumbBytes(client, msg);
                if (bytes && bytes.length > 0) {
                  thumbnails.push({
                    messageId: id,
                    base64: uint8ArrayToBase64(bytes),
                  });
                }
              } catch {
                // Skip individual failed thumbnail
              }
            }
          })
        );

        return { thumbnails };
      });
    }

    case 'downloadMessage': {
      const channelId = String(args.channelId);
      const accessHash = String(args.accessHash);
      const messageId = Number(args.messageId);
      const downloadToken = String(args.downloadToken);

      const bytes = await withTelegramRetry(async (client) => {
        const inputChannel = new Api.InputChannel({
          channelId: bigInt(channelId),
          accessHash: bigInt(accessHash),
        });
        let msg: Api.Message | undefined | null = tvCacheGet(channelId, messageId);
        if (!msg || !msg.media) {
          const msgs = await client.getMessages(inputChannel, { ids: [messageId] });
          msg = (msgs?.[0] as Api.Message | undefined) ?? null;
          if (msg) tvCachePut(channelId, msg);
        }
        if (!msg || !msg.media) {
          throw new Error('File message not found in your private Telegram channel.');
        }

        let resultBytes: Uint8Array | null = null;
        const target = tvResolveMediaTarget(msg);
        if (target && target.totalBytes > 0) {
          try {
            resultBytes = await tvDownloadParallel(client, inputChannel, messageId, channelId, target);
          } catch (parallelErr) {
            const msgText = rawErrorMessage(parallelErr);
            if (!msgText.includes('CDN_REDIRECT_UNSUPPORTED') && !msgText.includes('OFFSET_INVALID')) {
              throw parallelErr;
            }
            resultBytes = null;
          }
        }

        if (!resultBytes) {
          const downloaded = await client.downloadMedia(msg, {});
          if (!downloaded) {
            throw new Error('Unable to download file from Telegram.');
          }
          resultBytes =
            typeof downloaded === 'string'
              ? Uint8Array.from(Buffer.from(downloaded, 'utf-8'))
              : new Uint8Array(downloaded);
        }
        return resultBytes;
      });

      const chunkSize = 256 * 1024;
      const totalChunks = Math.max(1, Math.ceil(bytes.length / chunkSize));
      for (let i = 0; i < totalChunks; i++) {
        const start = i * chunkSize;
        const end = Math.min(bytes.length, start + chunkSize);
        const slice = bytes.subarray(start, end);
        emitToAndroid({
          type: 'download_chunk',
          downloadToken,
          chunkIndex: i,
          totalChunks,
          base64Data: uint8ArrayToBase64(slice),
        });
      }
      return { totalBytes: bytes.length, totalChunks };
    }

    case 'deleteMessages': {
      const channelId = String(args.channelId);
      const accessHash = String(args.accessHash);
      const rawIds = Array.isArray(args.messageIds) ? args.messageIds : [];
      const ids = Array.from(
        new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0))
      );
      if (ids.length === 0) return { deleted: 0 };

      return withTelegramRetry(async (client) => {
        const inputChannel = new Api.InputChannel({
          channelId: bigInt(channelId),
          accessHash: bigInt(accessHash),
        });
        for (let i = 0; i < ids.length; i += 100) {
          const chunk = ids.slice(i, i + 100);
          await client.invoke(new Api.channels.DeleteMessages({ channel: inputChannel, id: chunk }));
        }
        return { deleted: ids.length };
      });
    }

    case 'directSendCode': {
      const apiId = Number(args.apiId || 0);
      const apiHash = String(args.apiHash || '').trim();
      const phoneNumber = String(args.phoneNumber || '').trim();
      const forceSms = Boolean(args.forceSms);
      if (!apiId || !apiHash || !phoneNumber) {
        throw new Error('API ID, API Hash, and phone number are required for direct sign-in.');
      }
      const client = new TelegramClient(new StringSession(''), apiId, apiHash, {
        connectionRetries: 3,
        reconnectRetries: 3,
        retryDelay: 800,
        timeout: 15,
        autoReconnect: true,
        useWSS: true,
        baseLogger: new Logger(LogLevel.NONE),
        deviceModel: 'TeleVault Android',
        systemVersion: 'Android MTProto',
        appVersion: '1.0.0',
      });
      await client.connect();
      try {
        const already = await client.checkAuthorization();
        if (already) {
          const me = (await client.getMe()) as Api.User;
          const sessionString = await normalizeWebSocketSession(String((client.session as StringSession).save() || ''));
          await destroyActiveClient();
          activeClient = client;
          activeSessionString = sessionString;
          configuredApiId = apiId;
          return {
            alreadyAuthorized: true,
            sessionString,
            apiId,
            user: userProfileFromApi(me, phoneNumber),
          };
        }
        const sent = await client.invoke(
          new Api.auth.SendCode({
            phoneNumber,
            apiId,
            apiHash,
            settings: new Api.CodeSettings({
              allowFlashcall: false,
              currentNumber: true,
              allowAppHash: true,
              allowMissedCall: false,
              allowFirebase: !forceSms,
            }),
          })
        );
        if (sent instanceof Api.auth.SentCodeSuccess) {
          const auth = sent.authorization;
          if (auth instanceof Api.auth.Authorization && auth.user instanceof Api.User) {
            const sessionString = await normalizeWebSocketSession(String((client.session as StringSession).save() || ''));
            await destroyActiveClient();
            activeClient = client;
            activeSessionString = sessionString;
            configuredApiId = apiId;
            return {
              alreadyAuthorized: true,
              sessionString,
              apiId,
              user: userProfileFromApi(auth.user, phoneNumber),
            };
          }
        }
        const sentCode = sent as Api.auth.SentCode;
        const authTxId = `dtx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        directAuthSessions.set(authTxId, {
          client,
          apiId,
          apiHash,
          phoneNumber,
          phoneCodeHash: sentCode.phoneCodeHash,
        });
        const typeName = sentCode.type?.className || '';
        const isCodeViaApp = typeName.includes('App');
        const nextType = sentCode.nextType?.className || '';
        const emailPattern = (sentCode.type as { emailPattern?: string })?.emailPattern || '';
        return {
          alreadyAuthorized: false,
          authTxId,
          phoneCodeHash: sentCode.phoneCodeHash,
          deliveryType: typeName,
          isCodeViaApp,
          nextType,
          timeoutSeconds: sentCode.timeout ?? 60,
          emailPattern,
        };
      } catch (err) {
        try {
          await client.destroy();
        } catch {
          // Ignore
        }
        throw toBridgeError(err);
      }
    }

    case 'directResendCode': {
      const authTxId = String(args.authTxId || '');
      const entry = directAuthSessions.get(authTxId);
      if (!entry) throw new Error('Direct login session expired. Please request a new code.');
      try {
        if (!entry.client.connected) {
          await entry.client.connect();
        }
        const sent = await entry.client.invoke(
          new Api.auth.ResendCode({
            phoneNumber: entry.phoneNumber,
            phoneCodeHash: entry.phoneCodeHash,
          })
        );
        const sentCode = sent as Api.auth.SentCode;
        entry.phoneCodeHash = sentCode.phoneCodeHash;
        const typeName = sentCode.type?.className || '';
        return {
          alreadyAuthorized: false,
          authTxId,
          phoneCodeHash: sentCode.phoneCodeHash,
          deliveryType: typeName,
          isCodeViaApp: typeName.includes('App'),
          nextType: sentCode.nextType?.className || '',
          timeoutSeconds: sentCode.timeout ?? 60,
        };
      } catch (err) {
        throw toBridgeError(err);
      }
    }

    case 'directVerifyCode': {
      const authTxId = String(args.authTxId || '');
      const code = String(args.code || '').trim();
      const entry = directAuthSessions.get(authTxId);
      if (!entry) throw new Error('Direct login session expired. Please request a new code.');
      try {
        if (!entry.client.connected) {
          await entry.client.connect();
        }
        const auth = await entry.client.invoke(
          new Api.auth.SignIn({
            phoneNumber: entry.phoneNumber,
            phoneCodeHash: entry.phoneCodeHash,
            phoneCode: code,
          })
        );
        if (auth instanceof Api.auth.Authorization && auth.user instanceof Api.User) {
          const sessionString = await normalizeWebSocketSession(String((entry.client.session as StringSession).save() || ''));
          await destroyActiveClient();
          activeClient = entry.client;
          activeSessionString = sessionString;
          configuredApiId = entry.apiId;
          directAuthSessions.delete(authTxId);
          return {
            requiresPassword: false,
            sessionString,
            apiId: entry.apiId,
            user: userProfileFromApi(auth.user, entry.phoneNumber),
          };
        }
        throw new Error('Unexpected Telegram sign-in response.');
      } catch (err) {
        const raw = rawErrorMessage(err);
        if (raw.includes('SESSION_PASSWORD_NEEDED')) {
          return { requiresPassword: true, authTxId };
        }
        throw toBridgeError(err);
      }
    }

    case 'directVerifyTwoFactor': {
      const authTxId = String(args.authTxId || '');
      const password = String(args.password || '');
      const entry = directAuthSessions.get(authTxId);
      if (!entry) throw new Error('Direct 2FA session expired. Please request a new code.');
      try {
        if (!entry.client.connected) {
          await entry.client.connect();
        }
        const me = await entry.client.signInWithPassword(
          { apiId: entry.apiId, apiHash: entry.apiHash },
          {
            password: async () => password,
            onError: async (e: Error) => {
              throw e;
            },
          }
        );
        const sessionString = await normalizeWebSocketSession(String((entry.client.session as StringSession).save() || ''));
        await destroyActiveClient();
        activeClient = entry.client;
        activeSessionString = sessionString;
        configuredApiId = entry.apiId;
        directAuthSessions.delete(authTxId);
        return {
          sessionString,
          apiId: entry.apiId,
          user: userProfileFromApi(me as Api.User, entry.phoneNumber),
        };
      } catch (err) {
        throw toBridgeError(err);
      }
    }

    case 'logout': {
      if (activeClient && activeClient.connected) {
        try {
          await activeClient.invoke(new Api.auth.LogOut());
        } catch {
          // Ignore server logout failure
        }
      }
      await destroyActiveClient();
      activeSessionString = '';
      return { loggedOut: true };
    }

    default:
      throw new Error(`Unsupported MTProto bridge method: ${method}`);
  }
}

window.TeleVaultBridge = {
  call(requestId: string, method: string, argsJson: string) {
    (async () => {
      try {
        const parsed = argsJson ? (JSON.parse(argsJson) as Record<string, unknown>) : {};
        const result = await handleMethod(method, parsed);
        emitToAndroid({
          type: 'rpc_response',
          requestId,
          ok: true,
          result,
        });
      } catch (err) {
        const norm = err && typeof err === 'object' && 'code' in err
          ? (err as { code?: string; waitSeconds?: number; message?: string })
          : normalizeError(err);
        emitToAndroid({
          type: 'rpc_response',
          requestId,
          ok: false,
          errorCode: norm.code || 'TELEGRAM_ERROR',
          waitSeconds: norm.waitSeconds ?? null,
          errorMessage: norm.message || String(err),
        });
      }
    })();
  },
};

emitToAndroid({ type: 'bridge_ready' });
