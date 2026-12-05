import React, { type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LucideIcon } from './icons';
import { useAppTheme } from '../../theme/tokens';

export interface SheetAction {
  key: string;
  label: string;
  Icon: LucideIcon;
  onPress: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /** Small grey line under the label (e.g. why an action is disabled). */
  hint?: string;
  /** Draws a divider above this row. */
  separated?: boolean;
}

interface ActionSheetProps {
  visible: boolean;
  title?: string;
  subtitle?: string;
  actions?: SheetAction[];
  children?: ReactNode;
  onClose: () => void;
  /** Sheet content scrolls when taller than this share of the screen. */
  maxHeightPercent?: number;
}

/** Drive-style bottom sheet used for the file 3-dot menu, the viewer's Edit menu and the info panel. */
export function ActionSheet({
  visible,
  title,
  subtitle,
  actions,
  children,
  onClose,
  maxHeightPercent = 78,
}: ActionSheetProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} className="flex-1 justify-end" style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className="bg-slate-100 dark:bg-slate-900 rounded-t-[28px] pt-3"
          style={{ paddingBottom: Math.max(16, insets.bottom), maxHeight: `${maxHeightPercent}%` }}
        >
          <View className="self-center w-8 h-1 rounded-full bg-slate-300 dark:bg-slate-600 mb-3" />
          {title ? (
            <View className="px-6 pb-3 border-b border-slate-200 dark:border-slate-800">
              <Text numberOfLines={1} className="text-base font-semibold text-slate-900 dark:text-slate-50">
                {title}
              </Text>
              {subtitle ? (
                <Text numberOfLines={1} className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {subtitle}
                </Text>
              ) : null}
            </View>
          ) : null}

          <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
            {actions?.map((a) => {
              const tint = a.destructive ? colors.danger : colors.textSecondary;
              return (
                <View key={a.key}>
                  {a.separated ? <View className="h-px mx-6 my-1 bg-slate-200 dark:bg-slate-800" /> : null}
                  <Pressable
                    disabled={a.disabled}
                    onPress={a.onPress}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: Boolean(a.disabled) }}
                    className={`flex-row items-center min-h-[56px] px-6 active:bg-slate-200 dark:active:bg-slate-800 ${
                      a.disabled ? 'opacity-40' : ''
                    }`}
                  >
                    <a.Icon size={22} color={tint} />
                    <View className="ml-5 flex-1 py-2">
                      <Text
                        className={`text-base ${
                          a.destructive ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-slate-50'
                        }`}
                      >
                        {a.label}
                      </Text>
                      {a.hint ? (
                        <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{a.hint}</Text>
                      ) : null}
                    </View>
                  </Pressable>
                </View>
              );
            })}
            {children}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
