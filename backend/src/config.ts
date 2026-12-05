import 'dotenv/config';

export interface ServerConfig {
  port: number;
  isProduction: boolean;
  telegramApiId: number | null;
  telegramApiHash: string | null;
  isTelegramConfigured: boolean;
  /** Explicit browser-origin allow-list. Native apps are unaffected by CORS. */
  allowedOrigins: string[];
  allowAnyOrigin: boolean;
  /** Reverse-proxy hops in front of this server (0 = directly exposed). */
  trustProxyHops: number;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
}

export function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const num = Number.parseInt(String(raw ?? '').trim(), 10);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === '') return fallback;
  const num = Number.parseInt(trimmed, 10);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

export function parseAllowedOrigins(
  raw: string | undefined,
  isProduction: boolean
): { allowedOrigins: string[]; allowAnyOrigin: boolean } {
  const value = String(raw ?? '').trim();
  if (value === '*' || value === '') {
    // A wildcard is honoured only outside production, so a copied .env.example cannot open the API to every website.
    return { allowedOrigins: [], allowAnyOrigin: !isProduction };
  }
  return {
    allowedOrigins: value.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean),
    allowAnyOrigin: false,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawId = String(env.TELEGRAM_API_ID ?? '').trim();
  const rawHash = String(env.TELEGRAM_API_HASH ?? '').trim();
  const isProduction = String(env.NODE_ENV ?? '').trim().toLowerCase() === 'production';

  const parsedId = rawId && rawId !== 'YOUR_TELEGRAM_API_ID' ? Number.parseInt(rawId, 10) : Number.NaN;
  const validId = Number.isFinite(parsedId) && parsedId > 0 ? parsedId : null;
  const validHash = rawHash && rawHash !== 'YOUR_TELEGRAM_API_HASH' ? rawHash : null;
  const { allowedOrigins, allowAnyOrigin } = parseAllowedOrigins(env.ALLOWED_ORIGINS, isProduction);

  return {
    port: parsePositiveInt(env.PORT, 8787),
    isProduction,
    telegramApiId: validId,
    telegramApiHash: validHash,
    isTelegramConfigured: Boolean(validId && validHash),
    allowedOrigins,
    allowAnyOrigin,
    trustProxyHops: parseNonNegativeInt(env.TRUST_PROXY_HOPS, 1),
    rateLimitWindowMs: parsePositiveInt(env.RATE_LIMIT_WINDOW_MS, 60_000),
    rateLimitMaxRequests: parsePositiveInt(env.RATE_LIMIT_MAX_REQUESTS, 15),
  };
}
