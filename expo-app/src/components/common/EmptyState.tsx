import React, { type ReactNode } from 'react';
import { View, Text, Pressable } from 'react-native';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <View className="items-center justify-center py-12 px-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
      <View className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 items-center justify-center mb-3">
        {icon}
      </View>
      <Text className="text-base font-semibold text-slate-900 dark:text-slate-50 text-center">
        {title}
      </Text>
      <Text className="text-sm text-slate-500 dark:text-slate-400 text-center mt-1 leading-5">
        {description}
      </Text>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          className="mt-4 px-5 min-h-[48px] justify-center rounded-xl bg-sky-600 dark:bg-sky-500 active:opacity-85"
        >
          <Text className="text-sm font-semibold text-white">{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
