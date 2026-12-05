import React from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { useAppTheme } from '../../theme/tokens';

interface LoadingStateProps {
  label?: string;
}

export function LoadingState({ label = 'Loading...' }: LoadingStateProps) {
  const { colors } = useAppTheme();

  return (
    <View className="items-center justify-center py-12 px-6">
      <ActivityIndicator size="large" color={colors.primary} />
      <Text className="text-sm text-slate-600 dark:text-slate-400 mt-3">{label}</Text>
    </View>
  );
}
