import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthKey } from 'telegram/crypto/AuthKey';
import { StringSession } from 'telegram/sessions';
import { normalizeWebSocketSession, WSS_DC_HOSTS } from './sessionNormalizer.js';

function createDeterministicKey(seed: number): Buffer {
  const bytes = Buffer.alloc(256);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = (seed * 31 + i) & 0xff;
  }
  return bytes;
}

async function buildEncodedSession(dcId: number, serverAddress: string, port: number, seed: number): Promise<string> {
  const session = new StringSession('');
  session.setDC(dcId, serverAddress, port);
  const authKey = new AuthKey();
  await authKey.setKey(createDeterministicKey(seed));
  session.setAuthKey(authKey, dcId);
  return session.save();
}

test('normalizes DC 1..5 TCP IPv4 sessions to *.web.telegram.org:443 while preserving dcId and authKey', async () => {
  const rawIps: Record<number, { ip: string; port: number }> = {
    1: { ip: '149.154.175.53', port: 443 },
    2: { ip: '149.154.167.51', port: 443 },
    3: { ip: '149.154.175.100', port: 80 },
    4: { ip: '149.154.167.91', port: 443 },
    5: { ip: '91.108.56.130', port: 443 },
  };

  for (const [dcStr, target] of Object.entries(rawIps)) {
    const dcId = Number(dcStr);
    const tcpSessionStr = await buildEncodedSession(dcId, target.ip, target.port, dcId + 10);
    const normalizedStr = await normalizeWebSocketSession(tcpSessionStr);

    assert.notEqual(normalizedStr, tcpSessionStr);
    const parsed = new StringSession(normalizedStr);
    await parsed.load();
    assert.equal(parsed.dcId, dcId);
    assert.equal(parsed.serverAddress, WSS_DC_HOSTS[dcId]);
    assert.equal(parsed.port, 443);
    assert.deepEqual(parsed.authKey?.getKey(), createDeterministicKey(dcId + 10));
  }
});

test('preserves already-normalized WebSocket sessions untouched', async () => {
  const existingWss = await buildEncodedSession(2, 'venus.web.telegram.org', 443, 99);
  const out = await normalizeWebSocketSession(existingWss);
  assert.equal(out, existingWss);
});

test('normalizes IPv6 sessions and ignores empty or malformed session strings safely', async () => {
  const ipv6Session = await buildEncodedSession(4, '2001:067c:04e8:f004::a', 443, 77);
  const normalized = await normalizeWebSocketSession(ipv6Session);
  const parsed = new StringSession(normalized);
  await parsed.load();
  assert.equal(parsed.dcId, 4);
  assert.equal(parsed.serverAddress, 'vesta.web.telegram.org');
  assert.equal(parsed.port, 443);
  assert.deepEqual(parsed.authKey?.getKey(), createDeterministicKey(77));

  assert.equal(await normalizeWebSocketSession(''), '');
  assert.equal(await normalizeWebSocketSession('not_a_valid_session'), 'not_a_valid_session');
});
