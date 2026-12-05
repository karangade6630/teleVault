import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Search } from '../common/icons';
import { useAppTheme } from '../../theme/tokens';

interface DriveSearchBarProps {
  placeholder?: string;
  initial?: string;
  onPress: () => void;
  onAvatarPress?: () => void;
}

/** Rounded "Search in Drive" pill with the account avatar on the right. */
export function DriveSearchBar({
  placeholder = 'Search in TeleVault',
  initial = 'T',
  onPress,
  onAvatarPress,
}: DriveSearchBarProps) {
  const { colors } = useAppTheme();
  return (
    <View
      className="flex-row items-center h-14 rounded-full pl-4 pr-2"
      style={{ backgroundColor: colors.searchBar }}
    >
      <Pressable
        onPress={onPress}
        accessibilityRole="search"
        accessibilityLabel={placeholder}
        className="flex-1 flex-row items-center h-full"
      >
        <Search size={22} color={colors.textSecondary} />
        <Text numberOfLines={1} className="ml-3 text-base text-slate-600 dark:text-slate-300">
          {placeholder}
        </Text>
      </Pressable>
      <Pressable
        onPress={onAvatarPress}
        accessibilityRole="button"
        accessibilityLabel="Account and settings"
        className="w-10 h-10 rounded-full items-center justify-center"
        style={{ backgroundColor: colors.primary }}
      >
        <Text className="text-base font-semibold" style={{ color: colors.surface }}>
          {(initial || 'T').slice(0, 1).toUpperCase()}
        </Text>
      </Pressable>
    </View>
  );
}
