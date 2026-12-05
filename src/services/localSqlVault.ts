import {
  CloudFileRecord,
  DEFAULT_LOCAL_METADATA_LIMIT,
  RemoteTelegramMessage,
  sanitizeLocalMetadataLimit,
  TombstoneRecord,
  VirtualFolder,
} from '../lib/syncEngine';
import { LifecycleRule } from '../lib/metadata';
import {
  decryptAtRest,
  EncryptedEnvelope,
  encryptAtRest,
  generateVaultKeyBase64,
} from '../lib/vaultCrypto';

const DB_NAME = 'televault_cloud_sql_v2';
const DB_VERSION = 1;
const VAULT_KEY_STORAGE = 'televault.web.aes256.key';
const SESSION_STORAGE = 'televault.web.secure.session';
const METADATA_LIMIT_STORAGE = 'televault.web.metadata.limit';

export type ObjectTableColumn = 'prefix' | 'type' | 'size' | 'generation' | 'hold' | 'date';

export const DEFAULT_VISIBLE_COLUMNS: ObjectTableColumn[] = [
  'type',
  'size',
  'generation',
  'hold',
  'date',
];

export interface VaultSnapshot {
  folders: VirtualFolder[];
  files: CloudFileRecord[];
  tombstones: TombstoneRecord[];
  remoteMessages: RemoteTelegramMessage[];
  lastSyncedMessageId: number;
  channelPts?: number;
  lastSyncAt: string | null;
  lruCacheBytes: number;
  cachedFileIds: string[];
  localMetadataLimit?: number;
  hasMoreRemote?: boolean;
  oldestLoadedMessageId?: number | null;
  lifecycleRules?: LifecycleRule[];
  visibleColumns?: ObjectTableColumn[];
}

export interface PersistedSession {
  userId: string;
  phone: string;
  firstName: string;
  username: string;
  isPremium: boolean;
  sessionString: string;
  channel: {
    channelId: string;
    accessHash: string;
    title: string;
    isPrivate: boolean;
  } | null;
  channelDeferred?: boolean;
  createdAt: string;
}

function getVaultKey(): Promise<string> {
  return (async () => {
    const existing = localStorage.getItem(VAULT_KEY_STORAGE);
    if (existing) return existing;
    const created = await generateVaultKeyBase64();
    localStorage.setItem(VAULT_KEY_STORAGE, created);
    return created;
  })();
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('encrypted_records')) {
        db.createObjectStore('encrypted_records');
      }
      if (!db.objectStoreNames.contains('cached_blobs')) {
        db.createObjectStore('cached_blobs');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(storeName: string, key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbClearStore(storeName: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveEncryptedSession(session: PersistedSession | null): Promise<void> {
  if (!session) {
    localStorage.removeItem(SESSION_STORAGE);
    return;
  }
  const key = await getVaultKey();
  const encrypted = await encryptAtRest(JSON.stringify(session), key);
  localStorage.setItem(SESSION_STORAGE, JSON.stringify(encrypted));
}

export async function loadEncryptedSession(): Promise<PersistedSession | null> {
  const raw = localStorage.getItem(SESSION_STORAGE);
  if (!raw) return null;
  try {
    const key = await getVaultKey();
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    const plaintext = await decryptAtRest(envelope, key);
    return JSON.parse(plaintext) as PersistedSession;
  } catch {
    return null;
  }
}

export async function saveEncryptedVaultSnapshot(snapshot: VaultSnapshot): Promise<void> {
  const key = await getVaultKey();
  const encrypted = await encryptAtRest(JSON.stringify(snapshot), key);
  await idbPut('encrypted_records', 'vault_snapshot', encrypted);
}

export async function loadEncryptedVaultSnapshot(): Promise<VaultSnapshot | null> {
  const encrypted = await idbGet<EncryptedEnvelope>('encrypted_records', 'vault_snapshot');
  if (!encrypted) return null;
  try {
    const key = await getVaultKey();
    const plaintext = await decryptAtRest(encrypted, key);
    return JSON.parse(plaintext) as VaultSnapshot;
  } catch {
    return null;
  }
}

export async function saveCachedFileBlob(fileId: string, blob: Blob): Promise<void> {
  await idbPut('cached_blobs', fileId, blob);
}

export async function loadCachedFileBlob(fileId: string): Promise<Blob | null> {
  return idbGet<Blob>('cached_blobs', fileId);
}

export async function clearCachedFileBlobs(): Promise<void> {
  await idbClearStore('cached_blobs');
}

export async function clearEntireLocalVault(): Promise<void> {
  await idbClearStore('encrypted_records');
  await idbClearStore('cached_blobs');
}

export function loadLocalMetadataLimit(): number {
  const raw = localStorage.getItem(METADATA_LIMIT_STORAGE);
  if (!raw) return DEFAULT_LOCAL_METADATA_LIMIT;
  return sanitizeLocalMetadataLimit(Number.parseInt(raw, 10));
}

export function saveLocalMetadataLimit(limit: number): number {
  const safe = sanitizeLocalMetadataLimit(limit);
  localStorage.setItem(METADATA_LIMIT_STORAGE, String(safe));
  return safe;
}

export function createEmptyVaultSnapshot(): VaultSnapshot {
  return {
    folders: [],
    files: [],
    tombstones: [],
    remoteMessages: [],
    lastSyncedMessageId: 0,
    channelPts: 0,
    lastSyncAt: null,
    lruCacheBytes: 0,
    cachedFileIds: [],
    localMetadataLimit: loadLocalMetadataLimit(),
    hasMoreRemote: false,
    oldestLoadedMessageId: null,
    lifecycleRules: [],
    visibleColumns: DEFAULT_VISIBLE_COLUMNS,
  };
}
