import React, { memo } from 'react';
import { View, Text, Pressable } from 'react-native';
import { Image } from 'expo-image';
import { Check, Lock, Play } from '../common/icons';
import type { VaultFile } from '../../types/domain';
import { classifyMimeType, formatBytes } from '../../utils/formatters';
import { getFileVisual } from '../drive/fileVisuals';
import { useAppTheme } from '../../theme/tokens';
import { useFileThumbnail } from './useFileThumbnail';

interface FileGridTileProps {
  file: VaultFile;
  size: number;
  selectable?: boolean;
  selected?: boolean;
  onPress?: (file: VaultFile) => void;
  onLongPress?: (file: VaultFile) => void;
}

/** Square gallery tile for GRID view. No 3-dot button here (that is list-view only). */
function FileGridTileBase({
  file,
  size,
  selectable = false,
  selected = false,
  onPress,
  onLongPress,
}: FileGridTileProps) {
  const { colors } = useAppTheme();
  const kind = classifyMimeType(file.mime_type, file.file_name);
  const thumbUri = useFileThumbnail(file);
  const { Icon, color: iconColor, tint } = getFileVisual(file.mime_type, file.file_name);

  return (
    <Pressable
      onPress={() => onPress?.(file)}
      onLongPress={() => onLongPress?.(file)}
      accessibilityRole="button"
      accessibilityLabel={`${file.file_name}, ${formatBytes(file.file_size)}`}
      style={{ width: size, height: size, padding: 2 }}
      className="active:opacity-80"
    >
      <View
        className="flex-1 rounded-lg overflow-hidden items-center justify-center bg-slate-100 dark:bg-slate-800"
        style={[
          thumbUri ? undefined : { backgroundColor: tint },
          selectable && selected ? { borderWidth: 2.5, borderColor: '#075985' } : undefined,
        ]}
      >
        {thumbUri ? (
          <Image
            source={{ uri: thumbUri }}
            contentFit="cover"
            cachePolicy="memory-disk"
            recyclingKey={file.id}
            transition={120}
            style={{ width: '100%', height: '100%' }}
          />
        ) : (
          <View className="items-center px-2">
            <Icon size={Math.round(size * 0.32)} color={iconColor} />
            <Text numberOfLines={2} className="text-[11px] text-center mt-1.5 text-slate-700 dark:text-slate-200">
              {file.file_name}
            </Text>
          </View>
        )}

        {kind === 'video' ? (
          <View className="absolute bottom-1.5 left-1.5 w-6 h-6 rounded-full bg-black/60 items-center justify-center">
            <Play size={11} color="#FFFFFF" fill="#FFFFFF" style={{ marginLeft: 1 }} />
          </View>
        ) : null}

        {file.temporaryHold ? (
          <View className="absolute top-1.5 left-1.5">
            <Lock size={13} color="#FFFFFF" />
          </View>
        ) : null}

        {file.sync_status === 'updated' ? (
          <View className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-sky-800/95">
            <Text className="text-[9px] font-bold text-white">Updated</Text>
          </View>
        ) : null}

        {selectable ? (
          <>
            {selected ? (
              <View
                className="absolute inset-0"
                style={{ backgroundColor: 'rgba(7, 89, 133, 0.36)' }}
              />
            ) : null}
            <View
              className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full items-center justify-center border-2"
              style={{
                backgroundColor: selected ? '#075985' : 'rgba(15, 23, 42, 0.38)',
                borderColor: '#FFFFFF',
              }}
            >
              {selected ? <Check size={14} color="#FFFFFF" /> : null}
            </View>
          </>
        ) : null}
      </View>
    </Pressable>
  );
}

export const FileGridTile = memo(FileGridTileBase);
