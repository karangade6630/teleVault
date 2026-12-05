import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { AlertCircle } from './icons';
import { useAppTheme } from '../../theme/tokens';

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: ErrorStateProps) {
  const { colors } = useAppTheme();

  return (
    <View className="p-5 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-2xl">
      <View className="flex-row items-center mb-2">
        <AlertCircle size={18} color={colors.danger} />
        <Text className="text-sm font-semibold text-rose-900 dark:text-rose-200 ml-2">
          {title}
        </Text>
      </View>
      <Text className="text-sm text-rose-800 dark:text-rose-300 leading-5">{message}</Text>
      {onRetry ? (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          className="mt-3 self-start px-4 min-h-[44px] justify-center bg-rose-700 dark:bg-rose-600 rounded-xl active:opacity-85"
        >
          <Text className="text-xs font-semibold text-white">Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
