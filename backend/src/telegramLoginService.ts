import { randomUUID } from 'node:crypto';
import { Api, TelegramClient } from 'telegram';
import { Logger, LogLevel } from 'telegram/extensions/Logger.js';
import { computeCheck } from 'telegram/Password.js';
import { StringSession } from 'telegram/sessions/index.js';
import type { ServerConfig } from './config.js';
import type { AuthTransactionStore } from './authStore.js';

export interface AuthenticatedUserProfile {
  userId: string;
  phone: string;
  displayName: string;
  username: string;
  isPremium: boolean;
}

export class AuthServiceError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly waitSeconds?: number
  ) {
    super(message);
    this.name = 'AuthServiceError';
  }
}

export function normalizeTelegramAuthError(err: unknown): AuthServiceError {
  if (err instanceof AuthServiceError) return err;
  const e = err as { errorMessage?: string; message?: string };
  const raw = String(e?.errorMessage || e?.message || 'Telegram authentication error.');

  const floodMatch = raw.match(/FLOOD_WAIT_(\d+)/);
  if (floodMatch?.[1]) {
    const secs = Number.parseInt(floodMatch[1], 10);
    return new AuthServiceError(
      429,
      'FLOOD_WAIT',
      `Telegram rate limit active. Please wait ${secs} seconds before retrying.`,
      secs
    );
  }
  if (raw.includes('SESSION_PASSWORD_NEEDED')) {
    return new AuthServiceError(200, 'SESSION_PASSWORD_NEEDED', 'Two-step verification password required.');
  }
  if (raw.includes('PHONE_NUMBER_INVALID')) {
    return new AuthServiceError(400, 'PHONE_NUMBER_INVALID', 'Invalid phone number format. Use international E.164 format (e.g. +15550102345).');
  }
  if (raw.includes('PHONE_CODE_INVALID')) {
    return new AuthServiceError(401, 'PHONE_CODE_INVALID', 'Invalid Telegram verification code.');
  }
  if (raw.includes('PHONE_CODE_EXPIRED')) {
    return new AuthServiceError(401, 'PHONE_CODE_EXPIRED', 'Verification code expired. Request a new code.');
  }
  if (raw.includes('PASSWORD_HASH_INVALID')) {
    return new AuthServiceError(401, 'PASSWORD_HASH_INVALID', 'Incorrect two-step verification password.');
  }
  if (raw.includes('PHONE_NUMBER_BANNED')) {
    return new AuthServiceError(403, 'PHONE_NUMBER_BANNED', 'This phone number is banned by Telegram.');
  }
  if (raw.includes('PHONE_NUMBER_FLOOD') || raw.includes('PHONE_PASSWORD_FLOOD')) {
    return new AuthServiceError(429, 'PHONE_NUMBER_FLOOD', 'Too many login attempts for this phone number. Try again later.', 3600);
  }
  if (raw.includes('PHONE_CODE_EMPTY')) {
    return new AuthServiceError(400, 'PHONE_CODE_EMPTY', 'Enter the verification code Telegram sent you.');
  }
  if (raw.includes('SEND_CODE_UNAVAILABLE') || raw.includes('AUTH_RESTART')) {
    return new AuthServiceError(503, 'TELEGRAM_RETRY_LATER', 'Telegram could not send a code right now. Request a new code in a moment.');
  }
  if (raw.includes('API_ID_INVALID') || raw.includes('API_ID_PUBLISHED_FLOOD')) {
    return new AuthServiceError(503, 'SERVER_NOT_CONFIGURED', 'The auth server has invalid Telegram API credentials.');
  }
  if (raw === 'TIMEOUT' || raw === 'Not connected' || /timeout|ETIMEDOUT|ECONNRESET|ENOTFOUND/i.test(raw)) {
    return new AuthServiceError(504, 'TELEGRAM_TIMEOUT', 'Telegram servers timed out. Please retry.');
  }
  // Never forward unknown upstream error text to clients; it can expose internals.
  console.error('[telegram-auth] unmapped upstream error:', raw);
  return new AuthServiceError(502, 'TELEGRAM_AUTH_FAILED', 'Telegram authentication failed. Please try again.');
}

function mapUserProfile(me: Api.User, fallbackPhone = ''): AuthenticatedUserProfile {
  return {
    userId: String(me.id),
    phone: me.phone ? `+${me.phone.replace(/^\+/, '')}` : fallbackPhone,
    displayName: [me.firstName, me.lastName].filter(Boolean).join(' ') || 'Telegram User',
    username: me.username || '',
    isPremium: Boolean(me.premium),
  };
}

export class TelegramLoginService {
  constructor(
    private readonly config: ServerConfig,
    private readonly txStore: AuthTransactionStore
  ) {}

  private requireServerCredentials(): { apiId: number; apiHash: string } {
    if (!this.config.telegramApiId || !this.config.telegramApiHash) {
      throw new AuthServiceError(
        503,
        'SERVER_NOT_CONFIGURED',
        'Auth server is missing TELEGRAM_API_ID or TELEGRAM_API_HASH in backend/.env.'
      );
    }
    return {
      apiId: this.config.telegramApiId,
      apiHash: this.config.telegramApiHash,
    };
  }

  async sendPhoneCode(phoneNumber: string): Promise<{ authTxId: string; phoneCodeHash: string }> {
    const { apiId, apiHash } = this.requireServerCredentials();
    const cleanPhone = phoneNumber.trim();
    await this.txStore.deleteByPhone(cleanPhone);
    if (this.txStore.isFull()) {
      throw new AuthServiceError(503, 'SERVER_BUSY', 'The login server is busy. Please try again in a few minutes.', 60);
    }
    const client = new TelegramClient(new StringSession(''), apiId, apiHash, {
      connectionRetries: 5,
      timeout: 20,
      useWSS: false,
      baseLogger: new Logger(LogLevel.NONE),
      deviceModel: 'TeleVault Auth Service',
      systemVersion: 'Node MTProto',
      appVersion: '1.0.0',
    });

    (client as unknown as { _errorHandler?: () => Promise<void> })._errorHandler = async () => {};

    try {
      await client.connect();
      const res = await client.invoke(
        new Api.auth.SendCode({
          phoneNumber: cleanPhone,
          apiId,
          apiHash,
          settings: new Api.CodeSettings({}),
        })
      );
      if (!('phoneCodeHash' in res) || !res.phoneCodeHash) {
        throw new AuthServiceError(502, 'MISSING_CODE_HASH', 'Telegram did not return a verification hash.');
      }

      const authTxId = randomUUID();
      this.txStore.set({
        authTxId,
        phoneNumber: cleanPhone,
        phoneCodeHash: res.phoneCodeHash,
        client,
        stage: 'code',
      });
      return { authTxId, phoneCodeHash: res.phoneCodeHash };
    } catch (err) {
      try {
        await client.destroy();
      } catch {
        // Ignore cleanup failure
      }
      throw normalizeTelegramAuthError(err);
    }
  }

  async verifyCode(params: {
    authTxId: string;
    phoneNumber: string;
    phoneCodeHash: string;
    code: string;
  }): Promise<
    | { requiresPassword: true; authTxId: string }
    | {
        requiresPassword: false;
        sessionString: string;
        apiId: number;
        user: AuthenticatedUserProfile;
      }
  > {
    const { apiId } = this.requireServerCredentials();
    const tx = this.txStore.get(params.authTxId);
    if (!tx || tx.phoneNumber !== params.phoneNumber.trim()) {
      throw new AuthServiceError(
        401,
        'AUTH_TX_EXPIRED',
        'Login session expired or invalid. Request a new verification code.'
      );
    }

    try {
      if (!tx.client.connected) {
        await tx.client.connect();
      }
      const res = await tx.client.invoke(
        new Api.auth.SignIn({
          phoneNumber: tx.phoneNumber,
          phoneCodeHash: params.phoneCodeHash.trim() || tx.phoneCodeHash,
          phoneCode: params.code.trim(),
        })
      );

      if (res instanceof Api.auth.AuthorizationSignUpRequired) {
        await this.txStore.deleteAndDestroy(tx.authTxId);
        throw new AuthServiceError(
          400,
          'SIGN_UP_REQUIRED',
          'This phone number has no Telegram account yet. Create one in the official Telegram app first.'
        );
      }

      const sessionString = String((tx.client.session.save() as unknown) || '');
      const me = (('user' in res ? res.user : null) || (await tx.client.getMe())) as Api.User;
      const user = mapUserProfile(me, tx.phoneNumber);
      await this.txStore.deleteAndDestroy(tx.authTxId);

      return {
        requiresPassword: false,
        sessionString,
        apiId,
        user,
      };
    } catch (err) {
      const normalized = normalizeTelegramAuthError(err);
      if (normalized.code === 'SESSION_PASSWORD_NEEDED') {
        this.txStore.touchForTwoFactor(tx.authTxId);
        return { requiresPassword: true, authTxId: tx.authTxId };
      }
      if (normalized.code === 'PHONE_CODE_EXPIRED') {
        await this.txStore.deleteAndDestroy(tx.authTxId);
      } else if (normalized.code === 'PHONE_CODE_INVALID' && this.txStore.registerFailedAttempt(tx.authTxId)) {
        await this.txStore.deleteAndDestroy(tx.authTxId);
        throw new AuthServiceError(429, 'TOO_MANY_ATTEMPTS', 'Too many incorrect codes. Request a new verification code.');
      }
      throw normalized;
    }
  }

  async verifyTwoFactorPassword(params: {
    authTxId: string;
    password: string;
  }): Promise<{
    sessionString: string;
    apiId: number;
    user: AuthenticatedUserProfile;
  }> {
    const { apiId } = this.requireServerCredentials();
    const tx = this.txStore.get(params.authTxId);
    if (!tx || tx.stage !== 'password') {
      throw new AuthServiceError(
        401,
        'AUTH_TX_EXPIRED',
        'Two-step verification session expired. Please sign in again.'
      );
    }

    try {
      if (!tx.client.connected) {
        await tx.client.connect();
      }
      const srp = await tx.client.invoke(new Api.account.GetPassword());
      const check = await computeCheck(srp, params.password);
      const authRes = await tx.client.invoke(new Api.auth.CheckPassword({ password: check }));

      const sessionString = String((tx.client.session.save() as unknown) || '');
      const me = (('user' in authRes ? authRes.user : null) || (await tx.client.getMe())) as Api.User;
      const user = mapUserProfile(me, tx.phoneNumber);
      await this.txStore.deleteAndDestroy(tx.authTxId);

      return { sessionString, apiId, user };
    } catch (err) {
      const normalized = normalizeTelegramAuthError(err);
      if (normalized.code === 'PASSWORD_HASH_INVALID' && this.txStore.registerFailedAttempt(tx.authTxId)) {
        await this.txStore.deleteAndDestroy(tx.authTxId);
        throw new AuthServiceError(429, 'TOO_MANY_ATTEMPTS', 'Too many incorrect passwords. Sign in again.');
      }
      throw normalized;
    }
  }
}
