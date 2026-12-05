export interface TelegramEnvConfig {
  backendAuthUrl: string | null;
  isConfigured: boolean;
  defaultChannelTitle: string;
}

const DEFAULT_BACKEND_URL = 'https://televlatapp.onrender.com';

export function isAcceptableBackendUrl(rawUrl: string, _isDev: boolean): boolean {
  return /^https:\/\/[^\s/]+/i.test(rawUrl);
}

export function getTelegramConfig(): TelegramEnvConfig {
  const envUrl = String(process.env.EXPO_PUBLIC_BACKEND_AUTH_URL ?? '').trim();
  const rawUrl = (envUrl || DEFAULT_BACKEND_URL).replace(/\/+$/, '');
  const defaultChannelTitle =
    (process.env.EXPO_PUBLIC_DEFAULT_STORAGE_CHANNEL || '').trim() || 'My Cloud Storage';

  const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
  const isValidUrl = isAcceptableBackendUrl(rawUrl, isDev);

  return {
    backendAuthUrl: isValidUrl ? rawUrl : DEFAULT_BACKEND_URL,
    isConfigured: true,
    defaultChannelTitle,
  };
}
