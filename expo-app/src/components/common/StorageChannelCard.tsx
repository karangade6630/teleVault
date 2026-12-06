import React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { AlertTriangle, Lock, RefreshCw } from './icons';
import type { ChannelConnectionStatus, StorageChannel } from '../../types/domain';
import { useAppTheme } from '../../theme/tokens';

interface StorageChannelCardProps {
  channel: StorageChannel | null;
  channelStatus?: ChannelConnectionStatus;
  channelStatusMessage?: string | null;
  syncing?: boolean;
  onSync?: () => void;
  onSetupChannel?: () => void;
}

export function StorageChannelCard({
  channel,
  channelStatus = channel ? 'connected' : 'disconnected',
  channelStatusMessage = null,
  syncing = false,
  onSync,
  onSetupChannel,
}: StorageChannelCardProps) {
  const { colors } = useAppTheme();

  const isDisconnected =
    !channel ||
    channelStatus === 'disconnected' ||
    channelStatus === 'missing_or_deleted' ||
    channelStatus === 'permission_denied';

  if (isDisconnected) {
    const isPermission = channelStatus === 'permission_denied';
    return (
      <View
        className={`rounded-2xl p-4 border ${
          isPermission
            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
        }`}
      >
        <View className="flex-row items-center">
          <AlertTriangle size={17} color={isPermission ? '#BE123C' : '#B45309'} />
          <Text
            className={`text-sm font-bold ml-2 ${
              isPermission
                ? 'text-rose-950 dark:text-rose-200'
                : 'text-amber-950 dark:text-amber-200'
            }`}
          >
            {isPermission ? 'Telegram Channel Permission Lost' : 'No Telegram Channel Connected'}
          </Text>
        </View>
        <Text
          className={`text-xs mt-1.5 leading-4 ${
            isPermission
              ? 'text-rose-900 dark:text-rose-300'
              : 'text-amber-900 dark:text-amber-300'
          }`}
        >
          {channelStatusMessage ||
            'Connect or create your private Telegram broadcast channel to upload, sync, and back up files. Local device originals remain untouched.'}
        </Text>
        {onSetupChannel ? (
          <Pressable
            onPress={onSetupChannel}
            accessibilityRole="button"
            className="mt-3 self-start px-4 min-h-[44px] justify-center rounded-xl"
            style={{ backgroundColor: '#075985' }}
          >
            <Text className="text-xs font-semibold text-white">Connect or Create Channel</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const isOffline = channelStatus === 'offline_unverified';

  return (
    <View className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800">
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center flex-1 mr-3">
          <View className="w-11 h-11 rounded-xl bg-sky-50 dark:bg-sky-950 border border-sky-100 dark:border-sky-900 items-center justify-center mr-3">
            <Lock size={20} color={colors.primary} />
          </View>
          <View className="flex-1">
            <View className="flex-row items-center gap-1.5">
              <Text
                numberOfLines={1}
                className="text-base font-semibold text-slate-900 dark:text-slate-50 flex-shrink"
              >
                {channel.title}
              </Text>
              {isOffline ? (
                <View className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950">
                  <Text className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                    Offline
                  </Text>
                </View>
              ) : null}
            </View>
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
      {isOffline && channelStatusMessage ? (
        <Text className="text-[11px] text-amber-800 dark:text-amber-300 mt-2">
          {channelStatusMessage}
        </Text>
      ) : null}
    </View>
  );
}
