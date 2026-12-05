import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import QuickCrypto from 'react-native-quick-crypto';
import { Buffer } from 'buffer';
import { SECURE_KEYS } from '../../constants/telegram';

interface EncryptedEnvelope {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ct: string;
}

async function getOrCreateMasterKey(): Promise<Buffer> {
  const existing = await SecureStore.getItemAsync(SECURE_KEYS.LOCAL_VAULT_KEY, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  if (existing) {
    return Buffer.from(existing, 'base64');
  }
  const randomBytes = await Crypto.getRandomBytesAsync(32);
  const keyBuf = Buffer.from(randomBytes);
  await SecureStore.setItemAsync(SECURE_KEYS.LOCAL_VAULT_KEY, keyBuf.toString('base64'), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  return keyBuf;
}

export async function encryptLocalPayload(plaintext: string): Promise<string> {
  const key = await getOrCreateMasterKey();
  const iv = Buffer.from(await Crypto.getRandomBytesAsync(12));
  const cipher = QuickCrypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const envelope: EncryptedEnvelope = {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: authTag.toString('base64'),
    ct: encrypted.toString('base64'),
  };
  return JSON.stringify(envelope);
}

export async function decryptLocalPayload(serializedEnvelope: string | null | undefined): Promise<string | null> {
  if (!serializedEnvelope) return null;
  try {
    const parsed = JSON.parse(serializedEnvelope) as EncryptedEnvelope;
    const key = await getOrCreateMasterKey();
    const decipher = QuickCrypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.ct, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}
