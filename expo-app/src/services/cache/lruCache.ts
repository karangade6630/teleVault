import * as FileSystem from 'expo-file-system/legacy';
import { DEFAULT_LRU_CACHE_LIMIT_BYTES } from '../../constants/telegram';
import type { CacheStats } from '../../types/domain';

const CACHE_DIR = `${FileSystem.cacheDirectory ?? ''}televault_lru/`;

export async function ensureCacheDir(): Promise<string> {
  const info = await FileSystem.getInfoAsync(CACHE_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true });
  }
  return CACHE_DIR;
}

export async function getCachedFilePath(fileId: string, fileName: string): Promise<string> {
  await ensureCacheDir();
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${CACHE_DIR}${fileId}_${safeName}`;
}

export async function getExistingCachedFileUri(
  fileId: string,
  fileName: string
): Promise<string | null> {
  const target = await getCachedFilePath(fileId, fileName);
  const info = await FileSystem.getInfoAsync(target);
  return info.exists && !info.isDirectory ? target : null;
}

export async function getCacheStats(
  maxBytes = DEFAULT_LRU_CACHE_LIMIT_BYTES
): Promise<CacheStats> {
  await ensureCacheDir();
  const entries = await FileSystem.readDirectoryAsync(CACHE_DIR);
  let totalBytes = 0;
  let itemCount = 0;

  for (const name of entries) {
    const uri = `${CACHE_DIR}${name}`;
    const info = await FileSystem.getInfoAsync(uri);
    if (info.exists && !info.isDirectory) {
      totalBytes += Number(info.size || 0);
      itemCount += 1;
    }
  }
  return { itemCount, totalBytes, maxBytes };
}

export async function enforceLruCacheBudget(
  maxBytes = DEFAULT_LRU_CACHE_LIMIT_BYTES
): Promise<{ evictedCount: number; remainingBytes: number }> {
  await ensureCacheDir();
  const entries = await FileSystem.readDirectoryAsync(CACHE_DIR);
  const stats: { uri: string; size: number; mtime: number }[] = [];
  let total = 0;

  for (const name of entries) {
    const uri = `${CACHE_DIR}${name}`;
    const info = await FileSystem.getInfoAsync(uri);
    if (info.exists && !info.isDirectory) {
      const size = Number(info.size || 0);
      total += size;
      stats.push({ uri, size, mtime: Number(info.modificationTime || 0) });
    }
  }

  if (total <= maxBytes) return { evictedCount: 0, remainingBytes: total };

  stats.sort((a, b) => a.mtime - b.mtime);
  let evictedCount = 0;
  for (const item of stats) {
    if (total <= maxBytes) break;
    await FileSystem.deleteAsync(item.uri, { idempotent: true });
    total -= item.size;
    evictedCount++;
  }
  return { evictedCount, remainingBytes: total };
}

export async function clearLocalCacheOnly(): Promise<void> {
  await FileSystem.deleteAsync(CACHE_DIR, { idempotent: true });
  await ensureCacheDir();
}

export async function removeCachedFilesByFileIds(fileIds: string[]): Promise<void> {
  if (!fileIds || fileIds.length === 0) return;
  try {
    await ensureCacheDir();
    const entries = await FileSystem.readDirectoryAsync(CACHE_DIR);
    for (const fileId of fileIds) {
      if (!fileId) continue;
      const prefix = `${fileId}_`;
      for (const name of entries) {
        if (name.startsWith(prefix)) {
          await FileSystem.deleteAsync(`${CACHE_DIR}${name}`, { idempotent: true }).catch(
            () => undefined
          );
        }
      }
    }
  } catch {
    // Ignore non-fatal cache cleanup failure
  }
}
