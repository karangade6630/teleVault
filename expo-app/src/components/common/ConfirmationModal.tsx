import React from 'react';
import { Modal, View, Text, Pressable } from 'react-native';

interface ConfirmationModalProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmationModal({
  visible,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmationModalProps) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View className="flex-1 bg-slate-950/60 items-center justify-center px-5">
        <View className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800">
          <Text className="text-lg font-bold text-slate-900 dark:text-slate-50">{title}</Text>
          <Text className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-5">
            {message}
          </Text>
          <View className="flex-row justify-end mt-6 gap-3">
            <Pressable
              onPress={onCancel}
              accessibilityRole="button"
              className="px-4 min-h-[44px] justify-center rounded-xl border border-slate-200 dark:border-slate-700 active:opacity-75"
            >
              <Text className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {cancelLabel}
              </Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              accessibilityRole="button"
              className={`px-4 min-h-[44px] justify-center rounded-xl active:opacity-80 ${
                destructive ? 'bg-rose-600' : 'bg-sky-600 dark:bg-sky-500'
              }`}
            >
              <Text className="text-sm font-semibold text-white">{confirmLabel}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
