// AES-256-GCM at-rest encryption for local SQLite/IndexedDB metadata and cached messages.
// Uses Web Crypto API (supported in modern browsers and Node 20+ via globalThis.crypto).

export interface EncryptedEnvelope {
  alg: 'AES-GCM-256';
  iv: string; // base64url
  ct: string; // base64url
}

function getCrypto(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API is unavailable in this environment');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(encoded: string): Uint8Array {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((encoded.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function generateVaultKeyBase64(): Promise<string> {
  const crypto = getCrypto();
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return toBase64Url(raw);
}

async function importAesKey(keyBase64: string): Promise<CryptoKey> {
  const crypto = getCrypto();
  const rawBytes = fromBase64Url(keyBase64);
  if (rawBytes.byteLength !== 32) {
    throw new Error('Vault key must be 256 bits (32 bytes)');
  }
  return crypto.subtle.importKey(
    'raw',
    rawBytes.buffer as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptAtRest(plaintext: string, keyBase64: string): Promise<EncryptedEnvelope> {
  const crypto = getCrypto();
  const key = await importAesKey(keyBase64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    encoded.buffer as ArrayBuffer
  );
  return {
    alg: 'AES-GCM-256',
    iv: toBase64Url(iv),
    ct: toBase64Url(new Uint8Array(ciphertext)),
  };
}

export async function decryptAtRest(envelope: EncryptedEnvelope, keyBase64: string): Promise<string> {
  const crypto = getCrypto();
  const key = await importAesKey(keyBase64);
  const iv = fromBase64Url(envelope.iv);
  const ct = fromBase64Url(envelope.ct);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    ct.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(plaintext);
}

export async function computeSha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const crypto = getCrypto();
  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const digest = await crypto.subtle.digest('SHA-256', data.buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
