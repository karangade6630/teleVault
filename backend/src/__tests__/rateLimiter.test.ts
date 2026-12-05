import assert from 'node:assert/strict';
import test from 'node:test';
import { createIpRateLimiter } from '../rateLimiter.js';
import { normalizeTelegramAuthError } from '../telegramLoginService.js';

test('IP rate limiter blocks requests above maxRequests within window and recovers after expiry', () => {
  let now = 10_000;
  const limiter = createIpRateLimiter({
    windowMs: 60_000,
    maxRequests: 3,
    now: () => now,
  });

  assert.equal(limiter.checkAndRecord('203.0.113.10').allowed, true);
  assert.equal(limiter.checkAndRecord('203.0.113.10').allowed, true);
  assert.equal(limiter.checkAndRecord('203.0.113.10').allowed, true);

  const blocked = limiter.checkAndRecord('203.0.113.10');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  // Separate IP remains unaffected
  assert.equal(limiter.checkAndRecord('203.0.113.99').allowed, true);

  // Advance past window expiry
  now += 61_000;
  assert.equal(limiter.checkAndRecord('203.0.113.10').allowed, true);
});

test('normalizeTelegramAuthError maps FLOOD_WAIT and 2FA accurately', () => {
  const flood = normalizeTelegramAuthError({ errorMessage: 'FLOOD_WAIT_42' });
  assert.equal(flood.statusCode, 429);
  assert.equal(flood.code, 'FLOOD_WAIT');
  assert.equal(flood.waitSeconds, 42);

  const twoFactor = normalizeTelegramAuthError({ message: 'SESSION_PASSWORD_NEEDED' });
  assert.equal(twoFactor.code, 'SESSION_PASSWORD_NEEDED');
});

test('rate limiter fails closed when the key table is full', () => {
  const limiter = createIpRateLimiter({ windowMs: 60_000, maxRequests: 5, maxKeys: 2, now: () => 1_000 });
  assert.equal(limiter.checkAndRecord('a').allowed, true);
  assert.equal(limiter.checkAndRecord('b').allowed, true);
  assert.equal(limiter.checkAndRecord('c').allowed, false);
  // Existing keys keep working
  assert.equal(limiter.checkAndRecord('a').allowed, true);
});
