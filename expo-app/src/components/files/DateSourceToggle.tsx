import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Clock, UploadCloud } from '../common/icons';
import { useViewStore } from '../../stores/viewStore';
import type { DateGroupingSource } from '../../types/domain';

interface DateSourceToggleProps {
  compact?: boolean;
}

export function DateSourceToggle({ compact = false }: DateSourceToggleProps) {
  const dateGroupingSource = useViewStore((s) => s.dateGroupingSource);
  const setDateGroupingSource = useViewStore((s) => s.setDateGroupingSource);

  const options: { key: DateGroupingSource; label: string; Icon: typeof Clock }[] = [
    { key: 'photo_date', label: compact ? 'Photo' : 'Photo Date', Icon: Clock },
    { key: 'upload_date', label: compact ? 'Upload' : 'Upload Date', Icon: UploadCloud },
  ];

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel="Date grouping source"
      className="flex-row items-center bg-slate-200/80 dark:bg-slate-800 rounded-xl p-0.5 border border-slate-300/70 dark:border-slate-700"
    >
      {options.map(({ key, label, Icon }) => {
        const active = dateGroupingSource === key;
        return (
          <Pressable
            key={key}
            onPress={() => setDateGroupingSource(key)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            className="flex-row items-center px-2.5 min-h-[34px] rounded-[10px]"
            style={active ? { backgroundColor: '#075985' } : undefined}
          >
            <Icon size={12} color={active ? '#FFFFFF' : '#64748B'} />
            <Text
              className={`text-xs font-semibold ml-1 ${
                active ? 'text-white' : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
