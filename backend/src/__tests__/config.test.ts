import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig, parseAllowedOrigins } from '../config.js';
import { AuthTransactionStore, MAX_FAILED_ATTEMPTS } from '../authStore.js';
import { normalizeTelegramAuthError } from '../telegramLoginService.js';

test('wildcard CORS is ignored in production', () => {
  assert.deepEqual(parseAllowedOrigins('*', true), { allowedOrigins: [], allowAnyOrigin: false });
  assert.deepEqual(parseAllowedOrigins('*', false), { allowedOrigins: [], allowAnyOrigin: true });
  assert.deepEqual(parseAllowedOrigins('https://a.com/, https://b.com', true), {
    allowedOrigins: ['https://a.com', 'https://b.com'],
    allowAnyOrigin: false,
  });
});

test('loadConfig treats placeholder credentials as unconfigured', () => {
  const cfg = loadConfig({ TELEGRAM_API_ID: 'YOUR_TELEGRAM_API_ID', TELEGRAM_API_HASH: 'YOUR_TELEGRAM_API_HASH' } as NodeJS.ProcessEnv);
  assert.equal(cfg.isTelegramConfigured, false);
  assert.equal(cfg.trustProxyHops, 1);
  const ok = loadConfig({ TELEGRAM_API_ID: '123', TELEGRAM_API_HASH: 'abc', TRUST_PROXY_HOPS: '0' } as NodeJS.ProcessEnv);
  assert.equal(ok.isTelegramConfigured, true);
  assert.equal(ok.trustProxyHops, 0);
});

test('auth store discards a transaction after too many failed attempts', () => {
  const store = new AuthTransactionStore();
  store.set({ authTxId: 'tx-12345678', phoneNumber: '+15550102345', phoneCodeHash: 'h', stage: 'code', client: { destroy: async () => {} } as never });
  for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) assert.equal(store.registerFailedAttempt('tx-12345678'), false);
  assert.equal(store.registerFailedAttempt('tx-12345678'), true);
});

test('unknown upstream errors are not leaked to clients', () => {
  const err = normalizeTelegramAuthError({ message: 'internal stack secret at /srv/app.js' });
  assert.equal(err.code, 'TELEGRAM_AUTH_FAILED');
  assert.ok(!err.message.includes('secret'));
  assert.equal(normalizeTelegramAuthError({ errorMessage: 'PHONE_NUMBER_BANNED' }).statusCode, 403);
});
