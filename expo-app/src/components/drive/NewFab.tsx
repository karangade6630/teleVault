import React from 'react';
import { Pressable, Text } from 'react-native';
import { Plus } from '../common/icons';
import { useAppTheme } from '../../theme/tokens';

interface NewFabProps {
  onPress: () => void;
  label?: string;
}

/** Drive-style extended "New" floating action button, pinned bottom-right above the navigation bar. */
export function NewFab({ onPress, label = 'New' }: NewFabProps) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="absolute right-4 bottom-4 flex-row items-center h-14 pl-4 pr-5 rounded-2xl active:opacity-90"
      style={{
        backgroundColor: colors.fabBg,
        elevation: 4,
        shadowColor: '#000',
        shadowOpacity: 0.2,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 3 },
      }}
    >
      <Plus size={24} color={colors.fabText} />
      <Text className="ml-3 text-base font-semibold" style={{ color: colors.fabText }}>
        {label}
      </Text>
    </Pressable>
  );
}
