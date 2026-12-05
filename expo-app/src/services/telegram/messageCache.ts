import type { Api } from 'telegram';

const MAX_MESSAGE_CACHE_ENTRIES = 400;
const messageCache = new Map<string, Api.Message>();

function makeKey(channelId: string, messageId: number): string {
  return `${channelId}:${messageId}`;
}

export function cacheTelegramMessage(channelId: string, rawMsg: unknown): void {
  const msg = rawMsg as Api.Message | null | undefined;
  if (!msg || typeof msg.id !== 'number' || msg.className !== 'Message') return;

  const key = makeKey(channelId, msg.id);
  if (messageCache.has(key)) {
    messageCache.delete(key);
  }
  messageCache.set(key, msg);

  while (messageCache.size > MAX_MESSAGE_CACHE_ENTRIES) {
    const oldestKey = messageCache.keys().next().value;
    if (!oldestKey) break;
    messageCache.delete(oldestKey);
  }
}

export function cacheTelegramMessages(channelId: string, rawMsgs: unknown[]): void {
  for (const msg of rawMsgs) {
    cacheTelegramMessage(channelId, msg);
  }
}

export function getCachedTelegramMessage(
  channelId: string,
  messageId: number
): Api.Message | null {
  const key = makeKey(channelId, messageId);
  const found = messageCache.get(key);
  if (!found) return null;
  // Refresh LRU recency
  messageCache.delete(key);
  messageCache.set(key, found);
  return found;
}

export function invalidateCachedTelegramMessage(channelId: string, messageId: number): void {
  messageCache.delete(makeKey(channelId, messageId));
}

export function clearTelegramMessageCache(): void {
  messageCache.clear();
}
