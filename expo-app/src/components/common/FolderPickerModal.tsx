import React from 'react';
import { Modal, View, Text, Pressable, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Folder, X, Home } from './icons';
import type { VaultFolder } from '../../types/domain';
import { buildFolderPathMap } from '../../utils/formatters';
import { useAppTheme } from '../../theme/tokens';

interface FolderPickerModalProps {
  visible: boolean;
  title?: string;
  folders: VaultFolder[];
  excludeFolderId?: string;
  onSelect: (folderId: string) => void;
  onClose: () => void;
}

export function FolderPickerModal({
  visible,
  title = 'Move to Folder',
  folders,
  excludeFolderId,
  onSelect,
  onClose,
}: FolderPickerModalProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const pathMap = buildFolderPathMap(folders);
  const destinations = folders.filter((f) => f.id !== excludeFolderId);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View
        className="flex-1 bg-slate-950/60 justify-end"
        style={{ paddingTop: Math.max(16, insets.top) }}
      >
        <View
          className="bg-white dark:bg-slate-900 rounded-t-3xl border-t border-slate-200 dark:border-slate-800 max-h-[82%]"
          style={{ paddingBottom: Math.max(24, insets.bottom) }}
        >
          <View className="flex-row items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <Text className="text-base font-bold text-slate-900 dark:text-slate-50">{title}</Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close folder picker"
              className="w-11 h-11 items-center justify-center rounded-xl"
            >
              <X size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView className="px-4 pt-3">
            {destinations.map((folder) => {
              const isRoot = folder.id === 'root';
              return (
                <Pressable
                  key={folder.id}
                  onPress={() => onSelect(folder.id)}
                  accessibilityRole="button"
                  className="flex-row items-center px-3.5 py-3.5 min-h-[52px] rounded-2xl mb-2 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 active:opacity-75"
                >
                  <View className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950 items-center justify-center mr-3">
                    {isRoot ? (
                      <Home size={18} color={colors.primary} />
                    ) : (
                      <Folder size={18} color={colors.warning} />
                    )}
                  </View>
                  <View className="flex-1">
                    <Text
                      numberOfLines={1}
                      className="text-sm font-semibold text-slate-900 dark:text-slate-50"
                    >
                      {isRoot ? 'Root (My Cloud Storage)' : folder.name}
                    </Text>
                    {!isRoot ? (
                      <Text
                        numberOfLines={1}
                        className="text-xs text-slate-500 dark:text-slate-400 mt-0.5"
                      >
                        {pathMap.get(folder.id)}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
