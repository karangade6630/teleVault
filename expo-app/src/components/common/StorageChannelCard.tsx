import React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { Lock, RefreshCw } from './icons';
import type { StorageChannel } from '../../types/domain';
import { useAppTheme } from '../../theme/tokens';

interface StorageChannelCardProps {
  channel: StorageChannel | null;
  syncing?: boolean;
  onSync?: () => void;
  onSetupChannel?: () => void;
}

export function StorageChannelCard({
  channel,
  syncing = false,
  onSync,
  onSetupChannel,
}: StorageChannelCardProps) {
  const { colors } = useAppTheme();

  if (!channel) {
    return (
      <View className="bg-amber-50 dark:bg-amber-950/40 rounded-2xl p-4 border border-amber-200 dark:border-amber-800">
        <Text className="text-sm font-semibold text-amber-950 dark:text-amber-200">
          Storage Channel Not Configured
        </Text>
        <Text className="text-xs text-amber-900 dark:text-amber-300 mt-1 leading-4">
          Connect or create your private Telegram broadcast channel to upload and sync files.
        </Text>
        {onSetupChannel ? (
          <Pressable
            onPress={onSetupChannel}
            accessibilityRole="button"
            className="mt-3 self-start px-4 min-h-[44px] justify-center rounded-xl bg-amber-900 dark:bg-amber-700"
          >
            <Text className="text-xs font-semibold text-white">Set Up Channel</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800">
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center flex-1 mr-3">
          <View className="w-11 h-11 rounded-xl bg-sky-50 dark:bg-sky-950 border border-sky-100 dark:border-sky-900 items-center justify-center mr-3">
            <Lock size={20} color={colors.primary} />
          </View>
          <View className="flex-1">
            <Text
              numberOfLines={1}
              className="text-base font-semibold text-slate-900 dark:text-slate-50"
            >
              {channel.title}
            </Text>
            <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Private Channel · ID {channel.channelId} · Direct WSS
            </Text>
          </View>
        </View>
        {onSync ? (
          <Pressable
            onPress={onSync}
            disabled={syncing}
            accessibilityRole="button"
            className="px-3.5 min-h-[44px] flex-row items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 active:opacity-75"
          >
            {syncing ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <RefreshCw size={14} color={colors.textPrimary} />
            )}
            <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200 ml-1.5">
              {syncing ? 'Syncing' : 'Sync'}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
