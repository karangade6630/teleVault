import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FileUp, FolderPlus, ImagePlus, type LucideIcon } from './icons';
import { useAppTheme } from '../../theme/tokens';

interface UploadSourceSheetProps {
  visible: boolean;
  onPickDocuments: () => void;
  onPickMedia: () => void;
  onClose: () => void;
  /** When provided, a "New folder" row is shown (used on the Files screen). */
  onNewFolder?: () => void;
}

interface RowProps {
  Icon: LucideIcon;
  label: string;
  onPress: () => void;
}

function SheetRow({ Icon, label, onPress }: RowProps) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="flex-row items-center h-14 px-6 active:bg-slate-100 dark:active:bg-slate-800"
    >
      <Icon size={24} color={colors.textSecondary} />
      <Text className="ml-6 text-base text-slate-900 dark:text-slate-50">{label}</Text>
    </Pressable>
  );
}

/** Drive-style "Create new" bottom sheet. */
export function UploadSourceSheet({
  visible,
  onPickDocuments,
  onPickMedia,
  onClose,
  onNewFolder,
}: UploadSourceSheetProps) {
  const insets = useSafeAreaInsets();
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} className="flex-1 justify-end" style={{ backgroundColor: 'rgba(0,0,0,0.32)' }}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className="bg-slate-100 dark:bg-slate-900 rounded-t-[28px] pt-3"
          style={{ paddingBottom: Math.max(16, insets.bottom) }}
        >
          <View className="self-center w-8 h-1 rounded-full bg-slate-300 dark:bg-slate-600 mb-4" />
          <Text className="px-6 pb-2 text-base font-semibold text-slate-900 dark:text-slate-50">
            Create new
          </Text>
          {onNewFolder ? <SheetRow Icon={FolderPlus} label="Folder" onPress={run(onNewFolder)} /> : null}
          <SheetRow Icon={FileUp} label="Upload files" onPress={run(onPickDocuments)} />
          <SheetRow Icon={ImagePlus} label="Upload photos and videos" onPress={run(onPickMedia)} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}
