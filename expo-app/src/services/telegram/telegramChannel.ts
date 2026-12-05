import * as SecureStore from 'expo-secure-store';
import { Api } from 'telegram';
import bigInt from 'big-integer';
import { getTelegramConfig } from '../../config/env';
import { SECURE_KEYS } from '../../constants/telegram';
import type { StorageChannel } from '../../types/domain';
import { encodeCaptionMetadata, decodeCaptionMetadata } from '../../validators/metadataSchema';
import { toTelegramError, withTelegramRetry } from './telegramClient';

export async function getSavedChannelConfig(): Promise<StorageChannel | null> {
  const raw = await SecureStore.getItemAsync(SECURE_KEYS.STORAGE_CHANNEL);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StorageChannel;
  } catch {
    return null;
  }
}

export async function saveChannelConfig(channel: StorageChannel): Promise<void> {
  await SecureStore.setItemAsync(SECURE_KEYS.STORAGE_CHANNEL, JSON.stringify(channel), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

export async function clearChannelConfig(): Promise<void> {
  await SecureStore.deleteItemAsync(SECURE_KEYS.STORAGE_CHANNEL);
}

export async function listBroadcastChannels(): Promise<StorageChannel[]> {
  return withTelegramRetry(async (client) => {
    const dialogs = await client.getDialogs({ limit: 100 });
    const channels: StorageChannel[] = [];

    for (const dialog of dialogs) {
      const entity = dialog.entity as Api.Channel | undefined;
      if (!entity || entity.className !== 'Channel' || !entity.broadcast) continue;
      channels.push({
        channelId: String(entity.id),
        accessHash: String(entity.accessHash ?? '0'),
        title: entity.title || 'Private Channel',
        isPrivate: !entity.username,
      });
    }
    return channels;
  });
}

export async function discoverExistingStorageChannel(): Promise<StorageChannel | null> {
  return withTelegramRetry(async (client) => {
    const saved = await getSavedChannelConfig();
    const defaultTitle = getTelegramConfig().defaultChannelTitle;

    const dialogs = await client.getDialogs({ limit: 100 });
    for (const dialog of dialogs) {
      const entity = dialog.entity as Api.Channel | undefined;
      if (!entity || entity.className !== 'Channel' || !entity.broadcast) continue;

      const matchesId = saved && String(entity.id) === String(saved.channelId);
      const matchesTitle = entity.title === (saved?.title || defaultTitle);
      if (!matchesId && !matchesTitle) continue;

      const messages = await client.getMessages(entity, { limit: 10 });
      const hasManifest = messages.some((m) => {
        const parsed = decodeCaptionMetadata(m.message);
        return parsed !== null && parsed.type === 'channel_manifest';
      });

      if (matchesId || hasManifest || matchesTitle) {
        const channel: StorageChannel = {
          channelId: String(entity.id),
          accessHash: String(entity.accessHash ?? '0'),
          title: entity.title,
          isPrivate: !entity.username,
        };
        await saveChannelConfig(channel);
        return channel;
      }
    }

    return null;
  });
}

export async function verifyChannelAccessible(channel: StorageChannel): Promise<boolean> {
  try {
    return await withTelegramRetry(async (client) => {
      const inputChannel = new Api.InputChannel({
        channelId: bigInt(channel.channelId),
        accessHash: bigInt(channel.accessHash),
      });
      const full = await client.invoke(new Api.channels.GetFullChannel({ channel: inputChannel }));
      return Boolean(full && full.fullChat);
    });
  } catch {
    return false;
  }
}

export async function createPrivateStorageChannel(customTitle?: string): Promise<StorageChannel> {
  try {
    return await withTelegramRetry(
      async (client) => {
        const title = customTitle?.trim() || getTelegramConfig().defaultChannelTitle;

    const updates = (await client.invoke(
      new Api.channels.CreateChannel({
        title,
        about: 'Private personal cloud storage managed by TeleVault Cloud.',
        broadcast: true,
        megagroup: false,
      })
    )) as Api.Updates;

    const createdChat = updates.chats?.find(
      (c): c is Api.Channel => c.className === 'Channel'
    );
    if (!createdChat) {
      throw new Error('Telegram did not return the created channel entity.');
    }

    const inputChannel = new Api.InputChannel({
      channelId: createdChat.id,
      accessHash: createdChat.accessHash ?? bigInt(0),
    });

    const manifestCaption = encodeCaptionMetadata({
      schemaVersion: 1,
      type: 'channel_manifest',
      appIdentifier: 'televault-cloud',
      channelTitle: title,
      createdAt: new Date().toISOString(),
    });

    await client.sendMessage(inputChannel, { message: manifestCaption });

    const channelConfig: StorageChannel = {
      channelId: String(createdChat.id),
      accessHash: String(createdChat.accessHash ?? '0'),
      title: createdChat.title,
      isPrivate: true,
    };

    await saveChannelConfig(channelConfig);
    return channelConfig;
      },
      { maxAttempts: 1 }
    );
  } catch (err) {
    throw toTelegramError(err);
  }
}
