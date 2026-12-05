import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useAppTheme } from '../../theme/tokens';

interface RenameModalProps {
  visible: boolean;
  title: string;
  initialValue: string;
  confirmLabel?: string;
  onSubmit: (value: string) => void | Promise<void>;
  onCancel: () => void;
}

/** Small text-input dialog (Alert.prompt is iOS-only, so this works the same on both platforms). */
export function RenameModal({
  visible,
  title,
  initialValue,
  confirmLabel = 'Rename',
  onSubmit,
  onCancel,
}: RenameModalProps) {
  const { colors } = useAppTheme();
  const [value, setValue] = useState(initialValue);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visible) {
      setValue(initialValue);
      setBusy(false);
    }
  }, [visible, initialValue]);

  const trimmed = value.trim();
  const canSave = trimmed.length > 0 && trimmed !== initialValue && !busy;

  const submit = async () => {
    if (!canSave) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        className="flex-1 bg-slate-950/60"
      >
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: 20,
            paddingVertical: 24,
          }}
          keyboardShouldPersistTaps="handled"
        >
          <View className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800">
            <Text className="text-lg font-bold text-slate-900 dark:text-slate-50">{title}</Text>
            <TextInput
              value={value}
              onChangeText={setValue}
              autoFocus
              selectTextOnFocus
              autoCorrect={false}
              maxLength={200}
              returnKeyType="done"
              onSubmitEditing={() => void submit()}
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="New name"
              className="mt-4 text-base text-slate-900 dark:text-slate-50 px-3 py-3 bg-slate-50 dark:bg-slate-800 rounded-xl"
            />
            <View className="flex-row justify-end mt-6 gap-3">
              <Pressable
                onPress={onCancel}
                accessibilityRole="button"
                className="px-4 min-h-[44px] justify-center rounded-xl border border-slate-200 dark:border-slate-700 active:opacity-75"
              >
                <Text className="text-sm font-medium text-slate-700 dark:text-slate-200">Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void submit()}
                disabled={!canSave}
                accessibilityRole="button"
                className={`px-4 min-h-[44px] justify-center rounded-xl bg-sky-600 dark:bg-sky-500 active:opacity-80 ${canSave ? '' : 'opacity-40'}`}
              >
                <Text className="text-sm font-semibold text-white">{confirmLabel}</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
