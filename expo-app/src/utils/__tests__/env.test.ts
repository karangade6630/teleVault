import assert from 'node:assert/strict';
import test from 'node:test';
import { getTelegramConfig, isAcceptableBackendUrl } from '../../config/env';

test('backend URLs must use https and default to the hosted Render service', () => {
  assert.equal(isAcceptableBackendUrl('https://televlatapp.onrender.com', false), true);
  assert.equal(isAcceptableBackendUrl('https://televlatapp.onrender.com', true), true);
  assert.equal(isAcceptableBackendUrl('http://televlatapp.onrender.com', false), false);
  assert.equal(isAcceptableBackendUrl('http://evil.example.com', true), false);
  assert.equal(isAcceptableBackendUrl('', false), false);

  const config = getTelegramConfig();
  assert.equal(config.backendAuthUrl, 'https://televlatapp.onrender.com');
  assert.equal(config.isConfigured, true);
});
