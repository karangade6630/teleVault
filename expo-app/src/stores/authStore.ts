import { create } from 'zustand';
import type {
  AuthStatus,
  ChannelConnectionStatus,
  ChannelVerificationResult,
  StorageChannel,
  TelegramUser,
} from '../types/domain';
import {
  logoutTelegramAccount,
  requestPhoneOtp,
  restoreSessionIfAuthorized,
  verifyPhoneOtp,
  verifyTwoFactorPassword,
} from '../services/telegram/telegramAuth';
import {
  clearChannelConfig,
  createPrivateStorageChannel,
  discoverExistingStorageChannel,
  getSavedChannelConfig,
  listBroadcastChannels,
  saveChannelConfig,
  verifyChannelAccess,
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
  channelStatus: ChannelConnectionStatus;
  channelStatusMessage: string | null;
  channelCanDelete: boolean;
  phoneNumber: string;
  phoneCodeHash: string;
  error: string | null;
  loading: boolean;

  bootstrap: () => Promise<void>;
  verifyCurrentChannel: () => Promise<ChannelVerificationResult | null>;
  markChannelDisconnected: (
    status: ChannelConnectionStatus,
    message?: string | null
  ) => Promise<void>;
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
  channelStatus: 'disconnected',
  channelStatusMessage: null,
  channelCanDelete: true,
  phoneNumber: '',
  phoneCodeHash: '',
  error: null,
  loading: false,

  bootstrap: async () => {
    set({ status: 'booting', error: null });
    try {
      const { restored, user } = await restoreSessionIfAuthorized();
      if (!restored) {
        set({
          status: 'unauthenticated',
          user: null,
          channel: null,
          channelMissing: false,
          channelStatus: 'disconnected',
          channelStatusMessage: null,
        });
        return;
      }

      const saved = await getSavedChannelConfig();
      if (saved) {
        const res = await verifyChannelAccess(saved);
        if (res.status === 'missing_or_deleted' || res.status === 'permission_denied') {
          await clearChannelConfig().catch(() => undefined);
          set({
            status: 'authenticated',
            user,
            channel: null,
            channelMissing: true,
            channelStatus: res.status,
            channelStatusMessage:
              res.message ||
              'Connected Telegram channel was deleted or is no longer accessible.',
            channelCanDelete: false,
          });
          void migrateKeychainAccessibility();
          return;
        }

        const updatedChannel: StorageChannel =
          res.title && res.title !== saved.title ? { ...saved, title: res.title } : saved;
        if (updatedChannel.title !== saved.title) {
          await saveChannelConfig(updatedChannel).catch(() => undefined);
        }
        set({
          status: 'authenticated',
          user,
          channel: updatedChannel,
          channelMissing: false,
          channelStatus: res.status,
          channelStatusMessage: res.status === 'offline_unverified' ? res.message || null : null,
          channelCanDelete: res.canDelete,
        });
        void migrateKeychainAccessibility();
        return;
      }

      const discovered = await discoverExistingStorageChannel().catch(() => null);
      set({
        status: 'authenticated',
        user,
        channel: discovered,
        channelMissing: !discovered,
        channelStatus: discovered ? 'connected' : 'disconnected',
        channelStatusMessage: discovered ? null : 'No Telegram storage channel connected.',
        channelCanDelete: Boolean(discovered),
      });
      void migrateKeychainAccessibility();
    } catch (err) {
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
            channelStatus: cachedChannel ? 'offline_unverified' : 'disconnected',
            channelStatusMessage: cachedChannel
              ? 'Offline — using cached channel until reconnected.'
              : 'No Telegram storage channel connected.',
            error: null,
          });
          return;
        }
      }
      const msg = err instanceof Error ? err.message : 'Unable to restore session.';
      set({ status: 'unauthenticated', error: msg });
    }
  },

  verifyCurrentChannel: async () => {
    const active = get().channel ?? (await getSavedChannelConfig().catch(() => null));
    if (!active) {
      set({
        channel: null,
        channelMissing: true,
        channelStatus: 'disconnected',
        channelStatusMessage: 'No Telegram storage channel connected.',
        channelCanDelete: false,
      });
      return null;
    }

    const res = await verifyChannelAccess(active);
    if (res.status === 'missing_or_deleted' || res.status === 'permission_denied') {
      await clearChannelConfig().catch(() => undefined);
      set({
        channel: null,
        channelMissing: true,
        channelStatus: res.status,
        channelStatusMessage:
          res.message ||
          'Connected Telegram channel was deleted or is no longer accessible.',
        channelCanDelete: false,
      });
      return res;
    }

    const updatedChannel: StorageChannel =
      res.title && res.title !== active.title ? { ...active, title: res.title } : active;
    if (updatedChannel.title !== active.title) {
      await saveChannelConfig(updatedChannel).catch(() => undefined);
    }

    set({
      channel: updatedChannel,
      channelMissing: false,
      channelStatus: res.status,
      channelStatusMessage: res.status === 'offline_unverified' ? res.message || null : null,
      channelCanDelete: res.canDelete,
    });
    return res;
  },

  markChannelDisconnected: async (status, message = null) => {
    if (
      status === 'missing_or_deleted' ||
      status === 'permission_denied' ||
      status === 'disconnected'
    ) {
      await clearChannelConfig().catch(() => undefined);
      set({
        channel: null,
        channelMissing: true,
        channelStatus: status,
        channelStatusMessage:
          message ||
          'Connected Telegram channel is unavailable. Connect or create a channel.',
        channelCanDelete: false,
      });
    } else {
      set({
        channelStatus: status,
        channelStatusMessage: message,
      });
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
        channelStatus: discovered ? 'connected' : 'disconnected',
        channelStatusMessage: discovered ? null : 'No Telegram storage channel connected.',
        channelCanDelete: Boolean(discovered),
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
        channelStatus: discovered ? 'connected' : 'disconnected',
        channelStatusMessage: discovered ? null : 'No Telegram storage channel connected.',
        channelCanDelete: Boolean(discovered),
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
      const res = await verifyChannelAccess(channel);
      if (res.status === 'missing_or_deleted' || res.status === 'permission_denied') {
        const msg =
          res.message || 'Selected channel is missing or lacks posting permission.';
        set({ loading: false, error: msg });
        throw new Error(msg);
      }
      await saveChannelConfig(channel);
      set({
        channel,
        channelMissing: false,
        channelStatus: res.status,
        channelStatusMessage: null,
        channelCanDelete: res.canDelete,
        loading: false,
      });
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
      set({
        channel,
        channelMissing: false,
        channelStatus: 'connected',
        channelStatusMessage: null,
        channelCanDelete: true,
        loading: false,
      });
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
      channelMissing: false,
      channelStatus: 'disconnected',
      channelStatusMessage: null,
      channelCanDelete: true,
      phoneNumber: '',
      phoneCodeHash: '',
      loading: false,
      error: null,
    });
  },
}));
