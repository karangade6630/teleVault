import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { AlertTriangle, Wifi } from './icons';
import { useAuthStore } from '../../stores/authStore';

interface DisconnectedChannelBannerProps {
  compact?: boolean;
}

export function DisconnectedChannelBanner({ compact = false }: DisconnectedChannelBannerProps) {
  const router = useRouter();
  const channel = useAuthStore((s) => s.channel);
  const channelMissing = useAuthStore((s) => s.channelMissing);
  const channelStatus = useAuthStore((s) => s.channelStatus);
  const channelStatusMessage = useAuthStore((s) => s.channelStatusMessage);

  if (channel && !channelMissing && channelStatus === 'connected') {
    return null;
  }

  if (channel && channelStatus === 'offline_unverified') {
    return (
      <View className="bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-2xl px-3.5 py-2.5 mb-3 flex-row items-center">
        <Wifi size={15} color="#B45309" />
        <Text className="text-xs font-medium text-amber-900 dark:text-amber-200 ml-2 flex-1">
          {channelStatusMessage || 'Offline — cached channel files shown until Telegram reconnects.'}
        </Text>
      </View>
    );
  }

  const isPermissionDenied = channelStatus === 'permission_denied';
  const title = isPermissionDenied
    ? 'Telegram Channel Permission Lost'
    : 'No Telegram Channel Connected';
  const body =
    channelStatusMessage ||
    'Your previous Telegram storage channel was deleted or is unavailable. Cloud files are hidden until you connect a valid channel — local phone originals remain untouched.';

  return (
    <View
      testID="disconnected_channel_banner"
      className={`rounded-2xl border p-4 mb-3 ${
        isPermissionDenied
          ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
          : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
      }`}
    >
      <View className="flex-row items-start">
        <AlertTriangle
          size={18}
          color={isPermissionDenied ? '#BE123C' : '#B45309'}
          style={{ marginTop: 2 }}
        />
        <View className="flex-1 ml-2.5">
          <Text
            className={`text-sm font-bold ${
              isPermissionDenied
                ? 'text-rose-950 dark:text-rose-200'
                : 'text-amber-950 dark:text-amber-200'
            }`}
          >
            {title}
          </Text>
          {!compact ? (
            <Text
              className={`text-xs mt-1 leading-4 ${
                isPermissionDenied
                  ? 'text-rose-900 dark:text-rose-300'
                  : 'text-amber-900 dark:text-amber-300'
              }`}
            >
              {body}
            </Text>
          ) : null}
          <Pressable
            onPress={() => router.push('/(onboarding)/create-channel')}
            accessibilityRole="button"
            className="mt-3 self-start px-4 min-h-[40px] justify-center rounded-xl"
            style={{ backgroundColor: '#075985' }}
          >
            <Text className="text-xs font-semibold text-white">
              Connect or Create Channel
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
