import type { NextFunction, Request, Response } from 'express';

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  /** Upper bound on tracked keys so a flood of unique IPs cannot exhaust memory. */
  maxKeys?: number;
  now?: () => number;
}

interface BucketEntry {
  timestamps: number[];
}

const DEFAULT_MAX_KEYS = 50_000;

export function createIpRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, BucketEntry>();
  const nowFn = options.now ?? (() => Date.now());
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;

  const prune = (): void => {
    const cutoff = nowFn() - options.windowMs;
    for (const [k, entry] of buckets.entries()) {
      entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);
      if (entry.timestamps.length === 0) buckets.delete(k);
    }
  };

  const checkAndRecord = (key: string): { allowed: boolean; retryAfterSec: number; remaining: number } => {
    const now = nowFn();
    const cutoff = now - options.windowMs;

    if (!buckets.has(key) && buckets.size >= maxKeys) {
      prune();
      if (buckets.size >= maxKeys) {
        // Fail closed under memory pressure instead of growing without bound.
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(options.windowMs / 1000)), remaining: 0 };
      }
    }

    const entry = buckets.get(key) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);

    if (entry.timestamps.length >= options.maxRequests) {
      const oldest = entry.timestamps[0] ?? now;
      const retryAfterMs = Math.max(1000, oldest + options.windowMs - now);
      buckets.set(key, entry);
      return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000), remaining: 0 };
    }

    entry.timestamps.push(now);
    buckets.set(key, entry);
    return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, options.maxRequests - entry.timestamps.length) };
  };

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    // Use req.ip (resolved by Express per the "trust proxy" setting). Reading the raw
    // X-Forwarded-For header lets any client pick its own bucket with a fake value.
    const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
    const result = checkAndRecord(ipKey);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        code: 'RATE_LIMITED',
        retryAfterSeconds: result.retryAfterSec,
        message: `Too many login requests from this IP. Retry in ${result.retryAfterSec}s.`,
      });
      return;
    }
    next();
  };

  return { middleware, checkAndRecord, prune };
}
