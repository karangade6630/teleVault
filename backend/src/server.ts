import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { AuthTransactionStore } from './authStore.js';
import { loadConfig } from './config.js';
import { createIpRateLimiter } from './rateLimiter.js';
import { AuthServiceError, TelegramLoginService } from './telegramLoginService.js';

const config = loadConfig();
const txStore = new AuthTransactionStore();
const loginService = new TelegramLoginService(config, txStore);
const rateLimiter = createIpRateLimiter({
  windowMs: config.rateLimitWindowMs,
  maxRequests: config.rateLimitMaxRequests,
});

// Per-phone limiter: stops code flooding of one number from many IPs.
const phoneRateLimiter = createIpRateLimiter({ windowMs: 10 * 60_000, maxRequests: 5, maxKeys: 20_000 });

const app = express();
app.set('trust proxy', config.trustProxyHops);
app.disable('x-powered-by');
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (config.isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  const timestamp = new Date().toISOString();
  // req.ip honours trust-proxy; strip odd characters so clients cannot forge log lines.
  const clientIp = String(req.ip || req.socket.remoteAddress || 'unknown').replace(/[^\w.:-]/g, '');
  const path = req.path.replace(/[^\x20-\x7e]/g, '?');
  res.on('finish', () => {
    console.log(`[${timestamp}] ${req.method} ${path} -> ${res.statusCode} (${Date.now() - start}ms) [IP: ${clientIp}]`);
  });
  next();
});
app.use(
  cors({
    origin: config.allowAnyOrigin ? true : config.allowedOrigins,
    methods: ['GET', 'POST', 'OPTIONS'],
    maxAge: 600,
  })
);

const sendCodeSchema = z.object({
  phoneNumber: z.string().trim().regex(/^\+[1-9]\d{6,15}$/, 'Use international format (e.g. +15550102345).'),
});

const verifyCodeSchema = z.object({
  authTxId: z.string().trim().min(8).max(128),
  phoneNumber: z.string().trim().min(8).max(24),
  phoneCodeHash: z.string().trim().min(1).max(256),
  code: z.string().trim().min(4).max(12),
});

const verifyTwoFactorSchema = z.object({
  authTxId: z.string().trim().min(8).max(128),
  password: z.string().min(1).max(256),
});

app.get('/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: 'televault-auth-backend',
    telegramConfigured: config.isTelegramConfigured,
  });
});

app.post('/auth/send-code', rateLimiter.middleware, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = sendCodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        message: parsed.error.issues[0]?.message || 'Invalid phone number.',
      });
      return;
    }
    const phoneGate = phoneRateLimiter.checkAndRecord(parsed.data.phoneNumber);
    if (!phoneGate.allowed) {
      res.setHeader('Retry-After', String(phoneGate.retryAfterSec));
      res.status(429).json({
        code: 'RATE_LIMITED',
        waitSeconds: phoneGate.retryAfterSec,
        message: `Too many code requests for this number. Retry in ${phoneGate.retryAfterSec}s.`,
      });
      return;
    }
    const result = await loginService.sendPhoneCode(parsed.data.phoneNumber);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/auth/verify-code', rateLimiter.middleware, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = verifyCodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        message: parsed.error.issues[0]?.message || 'Invalid verification code payload.',
      });
      return;
    }
    const result = await loginService.verifyCode(parsed.data);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/auth/verify-2fa', rateLimiter.middleware, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = verifyTwoFactorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        message: parsed.error.issues[0]?.message || 'Invalid 2FA verification payload.',
      });
      return;
    }
    const result = await loginService.verifyTwoFactorPassword(parsed.data);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.use((_req: Request, res: Response) => {
  res.status(404).json({ code: 'NOT_FOUND', message: 'Route not found.' });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AuthServiceError) {
    res.status(err.statusCode).json({ code: err.code, waitSeconds: err.waitSeconds ?? null, message: err.message });
    return;
  }
  const bodyErr = err as { type?: string } | null;
  if (bodyErr?.type === 'entity.too.large') {
    res.status(413).json({ code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' });
    return;
  }
  if (bodyErr?.type === 'entity.parse.failed' || bodyErr?.type === 'encoding.unsupported') {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Malformed request body.' });
    return;
  }
  console.error('[server] unhandled error:', err);
  res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Unexpected authentication server error.' });
});

setInterval(() => {
  rateLimiter.prune();
  phoneRateLimiter.prune();
  void txStore.sweepExpired();
}, 60_000).unref();

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(
    `TeleVault Auth Backend listening on :${config.port} (telegramConfigured=${config.isTelegramConfigured}, production=${config.isProduction})`
  );
  if (config.isProduction && !config.allowAnyOrigin && config.allowedOrigins.length === 0) {
    console.log('[server] CORS: no browser origins allowed (set ALLOWED_ORIGINS to enable a web client).');
  }
});
server.requestTimeout = 30_000;
server.headersTimeout = 20_000;
server.keepAliveTimeout = 5_000;

let shuttingDown = false;
function shutdown(signal: string, exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] ${signal} received, shutting down gracefully...`);
  setTimeout(() => process.exit(exitCode || 1), 10_000).unref();
  server.close(() => {
    void txStore.destroyAll().finally(() => process.exit(exitCode));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
// The Telegram client can reject asynchronously after a socket drops; log instead of crashing the auth server.
process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandledRejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[server] uncaughtException:', err);
  shutdown('uncaughtException', 1);
});
