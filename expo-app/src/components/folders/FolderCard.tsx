import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Folder, MoreVertical } from '../common/icons';
import type { VaultFolder } from '../../types/domain';
import { useAppTheme } from '../../theme/tokens';

interface FolderCardProps {
  folder: VaultFolder;
  itemCount?: number;
  onPress?: (folder: VaultFolder) => void;
  onLongPress?: (folder: VaultFolder) => void;
}

/** Drive-style folder tile: tonal container, grey filled folder icon, name and overflow button. */
export function FolderCard({ folder, itemCount = 0, onPress, onLongPress }: FolderCardProps) {
  const { colors } = useAppTheme();
  const open = () => onPress?.(folder);

  return (
    <Pressable
      onPress={open}
      onLongPress={() => (onLongPress ?? onPress)?.(folder)}
      accessibilityRole="button"
      accessibilityLabel={`Folder ${folder.name}, ${itemCount} ${itemCount === 1 ? 'item' : 'items'}`}
      className="flex-row items-center h-14 pl-4 pr-1 rounded-2xl bg-slate-100 dark:bg-slate-900 active:opacity-80"
    >
      <Folder size={24} color={colors.textSecondary} fill={colors.textSecondary} />
      <View className="flex-1 mx-3">
        <Text numberOfLines={1} className="text-sm font-medium text-slate-900 dark:text-slate-50">
          {folder.name}
        </Text>
        <Text className="text-[11px] text-slate-500 dark:text-slate-400">
          {itemCount} {itemCount === 1 ? 'item' : 'items'}
        </Text>
      </View>
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={`Open ${folder.name}`}
        className="w-12 h-12 items-center justify-center rounded-full"
      >
        <MoreVertical size={20} color={colors.textSecondary} />
      </Pressable>
    </Pressable>
  );
}
