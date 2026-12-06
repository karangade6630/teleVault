import React, { memo } from 'react';
import { View, Text, Pressable } from 'react-native';
import { Check, Lock, Play, MoreVertical } from '../common/icons';
import { Image } from 'expo-image';
import type { VaultFile } from '../../types/domain';
import {
  classifyMimeType,
  formatBytes,
  formatDriveDate,
  getEffectiveCaptureTimestamp,
} from '../../utils/formatters';
import { getFileVisual } from '../drive/fileVisuals';
import { useAppTheme } from '../../theme/tokens';
import { useViewStore } from '../../stores/viewStore';
import { useFileThumbnail } from './useFileThumbnail';

interface FileListItemProps {
  file: VaultFile;
  onPress?: (file: VaultFile) => void;
  onLongPress?: (file: VaultFile) => void;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (file: VaultFile) => void;
  /** Opens the 3-dot actions menu. The 3 dots only exist in LIST view. */
  onMore?: (file: VaultFile) => void;
}

function FileListItemBase({
  file,
  onPress,
  onLongPress,
  selectable = false,
  selected = false,
  onToggleSelect,
  onMore,
}: FileListItemProps) {
  const { colors, isDark } = useAppTheme();
  const dateGroupingSource = useViewStore((s) => s.dateGroupingSource);
  const kind = classifyMimeType(file.mime_type, file.file_name);
  const thumbUri = useFileThumbnail(file);

  const { Icon, color: iconColor, tint } = getFileVisual(file.mime_type, file.file_name);
  const effectiveTs = getEffectiveCaptureTimestamp(file, dateGroupingSource);
  const dateLabel =
    effectiveTs > 0
      ? formatDriveDate(new Date(effectiveTs).toISOString())
      : dateGroupingSource === 'photo_date'
      ? 'Unknown Date'
      : formatDriveDate(file.updated_at || file.uploaded_at);
  const subtitle = [dateLabel, formatBytes(file.file_size)].filter(Boolean).join(' · ');

  return (
    <View
      className="flex-row items-center pl-4 pr-1"
      style={
        selected
          ? {
              backgroundColor: isDark ? 'rgba(7, 89, 133, 0.34)' : 'rgba(7, 89, 133, 0.14)',
              borderLeftWidth: 3.5,
              borderLeftColor: '#075985',
            }
          : undefined
      }
    >
      {selectable ? (
        <Pressable
          onPress={() => onToggleSelect?.(file)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: selected }}
          className="w-12 h-12 items-center justify-center -ml-2 mr-1"
        >
          <View
            className="w-6 h-6 rounded-md items-center justify-center border-2"
            style={{
              backgroundColor: selected ? '#075985' : 'transparent',
              borderColor: selected ? '#075985' : colors.textMuted,
            }}
          >
            {selected ? <Check size={14} color="#FFFFFF" /> : null}
          </View>
        </Pressable>
      ) : null}

      <Pressable
        onPress={() => onPress?.(file)}
        onLongPress={() => {
          if (onLongPress) onLongPress(file);
          else if (selectable) onToggleSelect?.(file);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${file.file_name}, ${subtitle}`}
        className="flex-1 flex-row items-center min-h-[64px] active:opacity-75"
      >
        {thumbUri ? (
          <View className="relative w-12 h-12 rounded-lg mr-4 overflow-hidden bg-slate-100 dark:bg-slate-800">
            <Image
              source={{ uri: thumbUri }}
              contentFit="cover"
              cachePolicy="memory-disk"
              recyclingKey={file.id}
              transition={120}
              style={{ width: '100%', height: '100%' }}
            />
            {kind === 'video' ? (
              <View className="absolute inset-0 items-center justify-center bg-black/25">
                <Play size={14} color="#FFFFFF" fill="#FFFFFF" style={{ marginLeft: 1 }} />
              </View>
            ) : null}
          </View>
        ) : (
          <View
            className="w-12 h-12 rounded-lg items-center justify-center mr-4"
            style={{ backgroundColor: tint }}
          >
            <Icon size={22} color={iconColor} />
          </View>
        )}

        <View className="flex-1 mr-2">
          <View className="flex-row items-center gap-1.5">
            <Text numberOfLines={1} className="text-base text-slate-900 dark:text-slate-50 flex-shrink">
              {file.file_name}
            </Text>
            {file.sync_status === 'updated' ? (
              <View className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950 border border-sky-200 dark:border-sky-800">
                <Text className="text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                  Updated
                </Text>
              </View>
            ) : null}
          </View>
          <View className="flex-row items-center mt-0.5">
            {file.temporaryHold ? (
              <View className="mr-1.5">
                <Lock size={12} color={colors.warning} />
              </View>
            ) : null}
            <Text numberOfLines={1} className="text-xs text-slate-600 dark:text-slate-400 flex-shrink">
              {subtitle}
              {file.sourceType === 'telegram_direct' ? ' · Telegram' : ''}
            </Text>
          </View>
        </View>
      </Pressable>

      {!selectable && onMore ? (
        <Pressable
          onPress={() => onMore(file)}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={`More actions for ${file.file_name}`}
          className="w-12 h-12 items-center justify-center rounded-full active:bg-slate-200 dark:active:bg-slate-800"
        >
          <MoreVertical size={20} color={colors.textSecondary} />
        </Pressable>
      ) : null}
    </View>
  );
}

export const FileListItem = memo(FileListItemBase);
