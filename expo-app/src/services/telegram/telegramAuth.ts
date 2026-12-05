import { Api } from 'telegram';
import { getTelegramConfig } from '../../config/env';
import type { TelegramUser } from '../../types/domain';
import {
  clearSecureSessionString,
  disconnectTelegramClient,
  getTelegramClient,
  isAuthInvalidTelegramError,
  loadSecureApiId,
  loadSecureSessionString,
  persistSecureAuthCredentials,
  saveCachedUser,
  TelegramServiceError,
  toTelegramError,
  withTelegramRetry,
} from './telegramClient';

let pendingAuthTxId = '';
const BACKEND_TIMEOUT_MS = 30_000;
// Backend codes after which the login transaction no longer exists and the user must request a new code.
const TX_DEAD_CODES = new Set(['AUTH_TX_EXPIRED', 'TOO_MANY_ATTEMPTS', 'PHONE_CODE_EXPIRED', 'SIGN_UP_REQUIRED']);

interface BackendUserPayload {
  userId: string;
  phone: string;
  displayName: string;
  username: string;
  isPremium: boolean;
}

function mapMeToUser(me: Api.User, fallbackPhone = ''): TelegramUser {
  return {
    id: String(me.id),
    firstName: me.firstName || '',
    lastName: me.lastName || '',
    username: me.username || '',
    phone: me.phone || fallbackPhone,
    isPremium: Boolean(me.premium),
  };
}

function mapBackendUser(payload: BackendUserPayload): TelegramUser {
  const parts = payload.displayName.trim().split(/\s+/);
  return {
    id: payload.userId,
    firstName: parts[0] || 'Telegram',
    lastName: parts.slice(1).join(' '),
    username: payload.username || '',
    phone: payload.phone,
    isPremium: payload.isPremium,
  };
}

function requireBackendAuthUrl(): string {
  const { backendAuthUrl } = getTelegramConfig();
  if (!backendAuthUrl) {
    throw new Error(
      'EXPO_PUBLIC_BACKEND_AUTH_URL is not configured in expo-app/.env.'
    );
  }
  return backendAuthUrl;
}

async function postBackendAuth<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const baseUrl = requireBackendAuthUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BACKEND_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const aborted = (err as { name?: string })?.name === 'AbortError';
    throw new TelegramServiceError(
      'NETWORK_TIMEOUT',
      aborted
        ? 'The login server took too long to respond. Check your connection and try again.'
        : 'Cannot reach the login server. Check your internet connection and try again.'
    );
  } finally {
    clearTimeout(timer);
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof data.code === 'string' ? data.code : 'BACKEND_AUTH_ERROR';
    if (TX_DEAD_CODES.has(code)) pendingAuthTxId = '';
    const message =
      typeof data.message === 'string'
        ? data.message
        : `Authentication server returned HTTP ${response.status}.`;
    const waitSeconds =
      typeof data.waitSeconds === 'number'
        ? data.waitSeconds
        : typeof data.retryAfterSeconds === 'number'
          ? data.retryAfterSeconds
          : undefined;
    throw new TelegramServiceError(code, message, waitSeconds);
  }
  return data as T;
}

export async function restoreSessionIfAuthorized(): Promise<{
  restored: boolean;
  user: TelegramUser | null;
}> {
  const saved = await loadSecureSessionString();
  const apiId = await loadSecureApiId();
  if (!saved || !apiId) {
    return { restored: false, user: null };
  }
  return withTelegramRetry(async (client) => {
    const authorized = await client.isUserAuthorized();
    if (!authorized) {
      return { restored: false, user: null };
    }
    const me = (await client.getMe()) as Api.User;
    const user = mapMeToUser(me);
    void saveCachedUser(user);
    return { restored: true, user };
  });
}

export async function requestPhoneOtp(phoneNumber: string): Promise<{ phoneCodeHash: string }> {
  try {
    const res = await postBackendAuth<{ authTxId: string; phoneCodeHash: string }>(
      '/auth/send-code',
      { phoneNumber: phoneNumber.trim() }
    );
    pendingAuthTxId = res.authTxId;
    return { phoneCodeHash: res.phoneCodeHash };
  } catch (err) {
    throw toTelegramError(err);
  }
}

export async function verifyPhoneOtp(params: {
  phoneNumber: string;
  phoneCodeHash: string;
  code: string;
}): Promise<{ requiresPassword: boolean; user: TelegramUser | null }> {
  try {
    if (!pendingAuthTxId) {
      throw new Error('Login session expired. Request a new verification code.');
    }
    const res = await postBackendAuth<
      | { requiresPassword: true; authTxId: string }
      | {
          requiresPassword: false;
          sessionString: string;
          apiId: number;
          user: BackendUserPayload;
        }
    >('/auth/verify-code', {
      authTxId: pendingAuthTxId,
      phoneNumber: params.phoneNumber.trim(),
      phoneCodeHash: params.phoneCodeHash.trim(),
      code: params.code.trim(),
    });

    if (res.requiresPassword) {
      pendingAuthTxId = res.authTxId;
      return { requiresPassword: true, user: null };
    }

    pendingAuthTxId = '';
    await disconnectTelegramClient();
    await persistSecureAuthCredentials(res.sessionString, res.apiId);
    const loggedInUser = mapBackendUser(res.user);
    void saveCachedUser(loggedInUser);
    try {
      await withTelegramRetry(() => getTelegramClient(), { maxAttempts: 2 });
    } catch (err) {
      if (isAuthInvalidTelegramError(err)) {
        throw err;
      }
    }
    return { requiresPassword: false, user: loggedInUser };
  } catch (err) {
    throw toTelegramError(err);
  }
}

export async function verifyTwoFactorPassword(password: string): Promise<TelegramUser> {
  try {
    if (!pendingAuthTxId) {
      throw new Error('Two-step verification session expired. Please request a new code.');
    }
    const res = await postBackendAuth<{
      sessionString: string;
      apiId: number;
      user: BackendUserPayload;
    }>('/auth/verify-2fa', {
      authTxId: pendingAuthTxId,
      password,
    });

    pendingAuthTxId = '';
    await disconnectTelegramClient();
    await persistSecureAuthCredentials(res.sessionString, res.apiId);
    const loggedInUser = mapBackendUser(res.user);
    void saveCachedUser(loggedInUser);
    try {
      await withTelegramRetry(() => getTelegramClient(), { maxAttempts: 2 });
    } catch (err) {
      if (isAuthInvalidTelegramError(err)) {
        throw err;
      }
    }
    return loggedInUser;
  } catch (err) {
    throw toTelegramError(err);
  }
}

export async function logoutTelegramAccount(): Promise<void> {
  pendingAuthTxId = '';
  try {
    await withTelegramRetry((client) => client.invoke(new Api.auth.LogOut()), {
      maxAttempts: 2,
    });
  } catch {
    // Even if remote logout fails offline, clear local encrypted credentials
  } finally {
    await clearSecureSessionString();
    await disconnectTelegramClient();
  }
}
