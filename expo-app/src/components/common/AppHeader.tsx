import React, { type ReactNode } from 'react';
import { View, Text, Pressable } from 'react-native';
import { ArrowLeft } from './icons';
import { useAppTheme } from '../../theme/tokens';

interface AppHeaderProps {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  rightAction?: ReactNode;
}

/** Drive-style top app bar: flat, no divider, large back arrow, medium-weight title. */
export function AppHeader({ title, subtitle, onBack, rightAction }: AppHeaderProps) {
  const { colors } = useAppTheme();

  return (
    <View className="flex-row items-center justify-between px-2 min-h-[64px] bg-slate-50 dark:bg-slate-950">
      <View className="flex-row items-center flex-1 mr-2">
        {onBack ? (
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            className="w-12 h-12 items-center justify-center rounded-full active:bg-slate-200 dark:active:bg-slate-800"
          >
            <ArrowLeft size={24} color={colors.textPrimary} />
          </Pressable>
        ) : (
          <View className="w-2" />
        )}
        <View className="flex-1 ml-1">
          <Text numberOfLines={1} className="text-[22px] font-medium text-slate-900 dark:text-slate-50">
            {title}
          </Text>
          {subtitle ? (
            <Text numberOfLines={1} className="text-xs text-slate-500 dark:text-slate-400">
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
      {rightAction ? <View className="pr-2">{rightAction}</View> : null}
    </View>
  );
}
