import { create } from 'zustand';
import type { AuthStatus, StorageChannel, TelegramUser } from '../types/domain';
import {
  logoutTelegramAccount,
  requestPhoneOtp,
  restoreSessionIfAuthorized,
  verifyPhoneOtp,
  verifyTwoFactorPassword,
} from '../services/telegram/telegramAuth';
import {
  createPrivateStorageChannel,
  discoverExistingStorageChannel,
  getSavedChannelConfig,
  listBroadcastChannels,
  saveChannelConfig,
  verifyChannelAccessible,
} from '../services/telegram/telegramChannel';
import {
  isAuthInvalidTelegramError,
  isTransientTelegramError,
  loadCachedUser,
  loadSecureSessionString,
  migrateKeychainAccessibility,
} from '../services/telegram/telegramClient';

interface AuthState {
  status: AuthStatus;
  user: TelegramUser | null;
  channel: StorageChannel | null;
  availableChannels: StorageChannel[];
  channelMissing: boolean;
  phoneNumber: string;
  phoneCodeHash: string;
  error: string | null;
  loading: boolean;

  bootstrap: () => Promise<void>;
  sendCode: (phoneNumber: string) => Promise<void>;
  submitOtp: (code: string) => Promise<{ requiresPassword: boolean }>;
  submitTwoFactor: (password: string) => Promise<void>;
  refreshAvailableChannels: () => Promise<void>;
  selectExistingChannel: (channel: StorageChannel) => Promise<void>;
  createStorageChannel: (title?: string) => Promise<StorageChannel>;
  logout: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'booting',
  user: null,
  channel: null,
  availableChannels: [],
  channelMissing: false,
  phoneNumber: '',
  phoneCodeHash: '',
  error: null,
  loading: false,

  bootstrap: async () => {
    set({ status: 'booting', error: null });
    try {
      const { restored, user } = await restoreSessionIfAuthorized();
      if (!restored) {
        set({ status: 'unauthenticated', user: null, channel: null });
        return;
      }
      let channel = await getSavedChannelConfig();
      if (channel) {
        const accessible = await verifyChannelAccessible(channel);
        if (!accessible) {
          channel = await discoverExistingStorageChannel();
          set({
            status: 'authenticated',
            user,
            channel,
            channelMissing: !channel,
          });
          return;
        }
      } else {
        channel = await discoverExistingStorageChannel();
      }
      set({ status: 'authenticated', user, channel, channelMissing: !channel });
      void migrateKeychainAccessibility();
    } catch (err) {
      // A saved session plus a network failure means "offline", not "logged out".
      // Kicking people to the login screen without internet would also force a fresh OTP,
      // which is rate limited by Telegram and can lock them out for hours.
      if (isTransientTelegramError(err)) {
        const [session, cachedUser, cachedChannel] = await Promise.all([
          loadSecureSessionString().catch(() => ''),
          loadCachedUser(),
          getSavedChannelConfig().catch(() => null),
        ]);
        if (session) {
          set({
            status: 'authenticated',
            user: cachedUser,
            channel: cachedChannel,
            channelMissing: !cachedChannel,
            error: null,
          });
          return;
        }
      }
      const msg = err instanceof Error ? err.message : 'Unable to restore session.';
      set({ status: 'unauthenticated', error: msg });
    }
  },

  sendCode: async (phoneNumber: string) => {
    set({ loading: true, error: null });
    try {
      const { phoneCodeHash } = await requestPhoneOtp(phoneNumber);
      set({
        phoneNumber,
        phoneCodeHash,
        status: 'otp_pending',
        loading: false,
      });
    } catch (err) {
      const msg = (err as { message?: string })?.message || 'Failed to send code.';
      set({ loading: false, error: msg });
      throw err;
    }
  },

  submitOtp: async (code: string) => {
    const { phoneNumber, phoneCodeHash } = get();
    set({ loading: true, error: null });
    try {
      const res = await verifyPhoneOtp({ phoneNumber, phoneCodeHash, code });
      if (res.requiresPassword) {
        set({ status: '2fa_required', loading: false });
        return { requiresPassword: true };
      }
      let discovered: StorageChannel | null = null;
      try {
        discovered = await discoverExistingStorageChannel();
      } catch (err) {
        if (isAuthInvalidTelegramError(err)) {
          throw err;
        }
      }
      set({
        status: 'authenticated',
        user: res.user,
        channel: discovered,
        channelMissing: !discovered,
        loading: false,
      });
      return { requiresPassword: false };
    } catch (err) {
      const msg = (err as { message?: string })?.message || 'Invalid verification code.';
      set({ loading: false, error: msg });
      throw err;
    }
  },

  submitTwoFactor: async (password: string) => {
    set({ loading: true, error: null });
    try {
      const user = await verifyTwoFactorPassword(password);
      let discovered: StorageChannel | null = null;
      try {
        discovered = await discoverExistingStorageChannel();
      } catch (err) {
        if (isAuthInvalidTelegramError(err)) {
          throw err;
        }
      }
      set({
        status: 'authenticated',
        user,
        channel: discovered,
        channelMissing: !discovered,
        loading: false,
      });
    } catch (err) {
      const msg = (err as { message?: string })?.message || 'Incorrect 2FA password.';
      set({ loading: false, error: msg });
      throw err;
    }
  },

  refreshAvailableChannels: async () => {
    try {
      const list = await listBroadcastChannels();
      set({ availableChannels: list });
    } catch {
      // Ignore if offline
    }
  },

  selectExistingChannel: async (channel: StorageChannel) => {
    set({ loading: true, error: null });
    try {
      await saveChannelConfig(channel);
      set({ channel, channelMissing: false, loading: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to bind channel.';
      set({ loading: false, error: msg });
      throw err;
    }
  },

  createStorageChannel: async (title?: string) => {
    set({ loading: true, error: null });
    try {
      const channel = await createPrivateStorageChannel(title);
      set({ channel, channelMissing: false, loading: false });
      return channel;
    } catch (err) {
      const msg = (err as { message?: string })?.message || 'Could not create private channel.';
      set({ loading: false, error: msg });
      throw err;
    }
  },

  logout: async () => {
    set({ loading: true });
    await logoutTelegramAccount();
    set({
      status: 'unauthenticated',
      user: null,
      channel: null,
      availableChannels: [],
      phoneNumber: '',
      phoneCodeHash: '',
      loading: false,
      error: null,
    });
  },
}));
