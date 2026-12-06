import * as SecureStore from 'expo-secure-store';
import { TelegramClient } from 'telegram';
import { Logger, LogLevel } from 'telegram/extensions/Logger';
import { StringSession } from 'telegram/sessions/StringSession';
import { SECURE_KEYS } from '../../constants/telegram';
import type {
  ChannelConnectionStatus,
  NormalizedTelegramError,
  TelegramUser,
} from '../../types/domain';

let clientInstance: TelegramClient | null = null;
let pendingConnectPromise: Promise<TelegramClient> | null = null;

export class TelegramServiceError extends Error {
  code: string;
  waitSeconds?: number;

  constructor(code: string, message: string, waitSeconds?: number) {
    super(message);
    this.name = 'TelegramServiceError';
    this.code = code;
    this.waitSeconds = waitSeconds;
  }
}

export async function loadSecureSessionString(): Promise<string> {
  const saved = await SecureStore.getItemAsync(SECURE_KEYS.TELEGRAM_SESSION, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  return saved || '';
}

export async function loadSecureApiId(): Promise<number | null> {
  const saved = await SecureStore.getItemAsync(SECURE_KEYS.TELEGRAM_API_ID, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  const parsed = Number.parseInt(saved || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export async function persistSecureAuthCredentials(
  sessionString: string,
  apiId: number
): Promise<void> {
  if (!sessionString || !Number.isFinite(apiId) || apiId <= 0) return;
  await SecureStore.setItemAsync(SECURE_KEYS.TELEGRAM_SESSION, sessionString, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  await SecureStore.setItemAsync(SECURE_KEYS.TELEGRAM_API_ID, String(apiId), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

export async function clearSecureSessionString(): Promise<void> {
  // Each delete is isolated so one failing keychain call cannot leave a half-logged-out state.
  for (const key of [SECURE_KEYS.TELEGRAM_SESSION, SECURE_KEYS.TELEGRAM_API_ID, SECURE_KEYS.USER_CACHE]) {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // Keep going; the remaining credentials must still be removed.
    }
  }
}

const SECURE_OPTIONS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY } as const;

export async function saveCachedUser(user: TelegramUser | null): Promise<void> {
  if (!user) return;
  try {
    await SecureStore.setItemAsync(SECURE_KEYS.USER_CACHE, JSON.stringify(user), SECURE_OPTIONS);
  } catch {
    // The cache only improves offline start-up; never fail a login because of it.
  }
}

export async function loadCachedUser(): Promise<TelegramUser | null> {
  try {
    const raw = await SecureStore.getItemAsync(SECURE_KEYS.USER_CACHE, SECURE_OPTIONS);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TelegramUser>;
    if (typeof parsed?.id !== 'string') return null;
    return {
      id: parsed.id,
      firstName: parsed.firstName || '',
      lastName: parsed.lastName || '',
      username: parsed.username || '',
      phone: parsed.phone || '',
      isPremium: Boolean(parsed.isPremium),
    };
  } catch {
    return null;
  }
}

/**
 * Credentials saved by older builds used WHEN_UNLOCKED, which makes background backups fail
 * with a keychain error whenever the phone is locked. Re-save them once with AFTER_FIRST_UNLOCK.
 */
export async function migrateKeychainAccessibility(): Promise<void> {
  try {
    if (await SecureStore.getItemAsync(SECURE_KEYS.KEYCHAIN_MIGRATED)) return;
    const keys = [
      SECURE_KEYS.TELEGRAM_SESSION,
      SECURE_KEYS.TELEGRAM_API_ID,
      SECURE_KEYS.STORAGE_CHANNEL,
      SECURE_KEYS.LOCAL_VAULT_KEY,
    ];
    for (const key of keys) {
      const value = await SecureStore.getItemAsync(key);
      if (value) await SecureStore.setItemAsync(key, value, SECURE_OPTIONS);
    }
    await SecureStore.setItemAsync(SECURE_KEYS.KEYCHAIN_MIGRATED, '1', SECURE_OPTIONS);
  } catch {
    // Retry on the next launch.
  }
}

export function isTransientTelegramError(error: unknown): boolean {
  const errObj = error as { errorMessage?: string; message?: string; code?: string } | null | undefined;
  const raw = String(errObj?.errorMessage || errObj?.message || error || '');
  const code = String(errObj?.code || '');
  return (
    code === 'NETWORK_TIMEOUT' ||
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

export function isAuthInvalidTelegramError(error: unknown): boolean {
  const errObj = error as { errorMessage?: string; message?: string; code?: string } | null | undefined;
  const raw = String(errObj?.errorMessage || errObj?.message || error || '');
  const code = String(errObj?.code || '');
  return (
    code === 'SESSION_EXPIRED' ||
    raw.includes('AUTH_KEY_UNREGISTERED') ||
    raw.includes('SESSION_REVOKED') ||
    raw.includes('SESSION_EXPIRED') ||
    raw.includes('AUTH_KEY_DUPLICATED') ||
    raw.includes('USER_DEACTIVATED')
  );
}

const MISSING_CHANNEL_ERRORS = [
  'CHANNEL_INVALID',
  'CHANNEL_PRIVATE',
  'USER_BANNED_IN_CHANNEL',
  'CHAT_ID_INVALID',
  'CHANNEL_PUBLIC_GROUP_NA',
  'CHAT_NOT_FOUND',
  'PEER_ID_INVALID',
];

const PERMISSION_CHANNEL_ERRORS = [
  'CHAT_ADMIN_REQUIRED',
  'CHAT_WRITE_FORBIDDEN',
  'CHAT_SEND_MEDIA_FORBIDDEN',
  'CHAT_SEND_DOCS_FORBIDDEN',
  'RIGHT_FORBIDDEN',
];

export function classifyChannelError(error: unknown): {
  fatal: boolean;
  status: ChannelConnectionStatus;
  code: string;
  message: string;
} {
  const errObj = error as { errorMessage?: string; message?: string; code?: string } | null | undefined;
  const raw = String(errObj?.errorMessage || errObj?.message || error || '');
  const upper = raw.toUpperCase();
  const code = String(errObj?.code || '');

  for (const key of MISSING_CHANNEL_ERRORS) {
    if (upper.includes(key) || code === key) {
      return {
        fatal: true,
        status: 'missing_or_deleted',
        code: key,
        message: 'Connected Telegram channel was deleted or is no longer accessible.',
      };
    }
  }
  for (const key of PERMISSION_CHANNEL_ERRORS) {
    if (upper.includes(key) || code === key) {
      return {
        fatal: true,
        status: 'permission_denied',
        code: key,
        message: 'You no longer have permission to post or manage files in this Telegram channel.',
      };
    }
  }
  return {
    fatal: false,
    status: isTransientTelegramError(error) ? 'offline_unverified' : 'connected',
    code: code || 'UNKNOWN',
    message: raw,
  };
}

export function isDeletePermissionError(error: unknown): boolean {
  const errObj = error as { errorMessage?: string; message?: string; code?: string } | null | undefined;
  const upper = String(
    errObj?.errorMessage || errObj?.message || errObj?.code || error || ''
  ).toUpperCase();
  return (
    upper.includes('CHAT_DELETE_FORBIDDEN') ||
    upper.includes('MESSAGE_DELETE_FORBIDDEN') ||
    upper.includes('CHAT_ADMIN_REQUIRED') ||
    upper.includes('RIGHT_FORBIDDEN')
  );
}

export async function resetTelegramClient(): Promise<void> {
  const toDestroy = clientInstance;
  clientInstance = null;
  pendingConnectPromise = null;
  if (toDestroy) {
    try {
      await toDestroy.destroy();
    } catch {
      try {
        await toDestroy.disconnect();
      } catch {
        // Ignore teardown failures on dead sockets
      }
    }
  }
}

export async function getTelegramClient(): Promise<TelegramClient> {
  if (
    clientInstance &&
    !(clientInstance as unknown as { _destroyed?: boolean })._destroyed
  ) {
    if (clientInstance.connected) {
      return clientInstance;
    }
    try {
      await clientInstance.connect();
      if (clientInstance.connected) {
        return clientInstance;
      }
    } catch {
      await resetTelegramClient();
    }
  }

  if (pendingConnectPromise) {
    return pendingConnectPromise;
  }

  const connectHolder: { promise: Promise<TelegramClient> | null } = { promise: null };
  connectHolder.promise = (async () => {
    const savedSession = await loadSecureSessionString();
    const savedApiId = await loadSecureApiId();
    if (!savedSession || !savedApiId) {
      throw new TelegramServiceError(
        'SESSION_MISSING',
        'No active authenticated session found. Please sign in first.'
      );
    }

    const stringSession = new StringSession(savedSession);

    // Client restores backend-authenticated session directly via MTProto without shipping API_HASH
    const client = new TelegramClient(stringSession, savedApiId, 'backend-managed-auth', {
      connectionRetries: 5,
      reconnectRetries: 5,
      retryDelay: 1500,
      timeout: 25,
      autoReconnect: true,
      useWSS: false,
      baseLogger: new Logger(LogLevel.NONE),
      deviceModel: 'TeleVault Mobile',
      systemVersion: 'Expo React Native',
      appVersion: '1.0.0',
    });

    // Prevent GramJS background _updateLoop / _recvLoop errors (e.g. TIMEOUT / Not connected) from throwing unhandled rejections
    (client as unknown as { _errorHandler?: (err: unknown) => Promise<void> })._errorHandler =
      async () => {};

    try {
      await client.connect();
      clientInstance = client;
      return client;
    } catch (err) {
      try {
        await client.destroy();
      } catch {
        // Ignore cleanup failure after unsuccessful connect
      }
      throw toTelegramError(err);
    } finally {
      if (pendingConnectPromise === connectHolder.promise) {
        pendingConnectPromise = null;
      }
    }
  })();

  pendingConnectPromise = connectHolder.promise;
  return connectHolder.promise;
}

export async function withTelegramRetry<T>(
  operation: (client: TelegramClient) => Promise<T>,
  options: { maxAttempts?: number; abortSignal?: AbortSignal } = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (options.abortSignal?.aborted) {
      throw new Error('OPERATION_CANCELLED');
    }

    try {
      const client = await getTelegramClient();
      return await operation(client);
    } catch (err) {
      lastError = err;
      const msg = (err as { message?: string })?.message || '';
      if (msg === 'UPLOAD_CANCELLED' || msg === 'DOWNLOAD_CANCELLED' || msg === 'OPERATION_CANCELLED') {
        throw err;
      }

      if (isAuthInvalidTelegramError(err)) {
        await resetTelegramClient();
        throw toTelegramError(err);
      }

      const norm = normalizeTelegramError(err);
      if (norm.code === 'FLOOD_WAIT' && norm.waitSeconds && norm.waitSeconds <= 45 && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, (norm.waitSeconds! + 1) * 1000));
        continue;
      }

      if (isTransientTelegramError(err) && attempt < maxAttempts) {
        await resetTelegramClient();
        await new Promise((r) => setTimeout(r, 750 * attempt));
        continue;
      }

      throw toTelegramError(err);
    }
  }

  throw toTelegramError(lastError);
}

export async function disconnectTelegramClient(): Promise<void> {
  await resetTelegramClient();
}

export function normalizeTelegramError(error: unknown): NormalizedTelegramError {
  const errObj = error as { errorMessage?: string; message?: string; code?: string; waitSeconds?: number } | null | undefined;
  if (error instanceof TelegramServiceError) {
    return {
      code: error.code,
      waitSeconds: error.waitSeconds,
      message: error.message,
    };
  }
  const raw = String(errObj?.errorMessage || errObj?.message || 'Unknown Telegram error');
  const floodMatch = raw.match(/FLOOD_WAIT_(\d+)/);
  if (floodMatch && floodMatch[1]) {
    return {
      code: 'FLOOD_WAIT',
      waitSeconds: Number.parseInt(floodMatch[1], 10),
      message: `Telegram rate limit active. Wait ${floodMatch[1]} seconds before retrying.`,
    };
  }
  if (raw.includes('SESSION_PASSWORD_NEEDED')) {
    return { code: 'PASSWORD_REQUIRED', message: 'Two-step verification password required.' };
  }
  if (raw.includes('PHONE_CODE_INVALID')) {
    return { code: 'INVALID_OTP', message: 'The verification code entered is invalid.' };
  }
  if (raw.includes('PHONE_CODE_EXPIRED')) {
    return { code: 'EXPIRED_OTP', message: 'The verification code has expired. Request a new code.' };
  }
  if (raw.includes('PASSWORD_HASH_INVALID')) {
    return { code: 'INVALID_PASSWORD', message: 'Incorrect two-step verification password.' };
  }
  if (isAuthInvalidTelegramError(error)) {
    return {
      code: 'SESSION_EXPIRED',
      message: 'Telegram session expired or was revoked. Please sign in again.',
    };
  }
  if (isTransientTelegramError(error)) {
    return {
      code: 'NETWORK_TIMEOUT',
      message: 'Connection to Telegram servers interrupted. Please retry.',
    };
  }
  return { code: errObj?.code || 'TELEGRAM_ERROR', waitSeconds: errObj?.waitSeconds, message: raw };
}

export function toTelegramError(error: unknown): TelegramServiceError {
  if (error instanceof TelegramServiceError) return error;
  const norm = normalizeTelegramError(error);
  return new TelegramServiceError(norm.code, norm.message, norm.waitSeconds);
}
