import React, { useEffect, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { Play } from '../common/icons';
import { Image } from 'expo-image';
import type { VaultFile } from '../../types/domain';
import { classifyMimeType, formatBytes } from '../../utils/formatters';
import { getFileVisual } from '../drive/fileVisuals';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { getExistingInlineThumbnailUri } from '../../services/thumbnails/thumbnailService';

interface FileCardProps {
  file: VaultFile;
  onPress?: (file: VaultFile) => void;
}

export function FileCard({ file, onPress }: FileCardProps) {
  const { channel } = useAuthStore();
  const { ensureFileThumbnail } = useDriveStore();
  const kind = classifyMimeType(file.mime_type, file.file_name);
  const [thumbUri, setThumbUri] = useState<string | null>(file.thumbnail_path || null);

  useEffect(() => {
    let mounted = true;
    if (file.thumbnail_path) {
      setThumbUri(file.thumbnail_path);
      return;
    }

    if (kind !== 'image' && kind !== 'video') {
      setThumbUri(null);
      return;
    }

    void (async () => {
      const existing = await getExistingInlineThumbnailUri(file.id);
      if (mounted && existing) {
        setThumbUri(existing);
      }
      if (mounted && channel && (!existing || existing.endsWith('_inline.jpg'))) {
        const fetched = await ensureFileThumbnail(channel, file);
        if (mounted && fetched) {
          setThumbUri(fetched);
        }
      }
    })();

    return () => {
      mounted = false;
    };
  }, [file.id, file.thumbnail_path, kind, channel]);

  const { Icon, color: iconColor, tint } = getFileVisual(file.mime_type, file.file_name);

  return (
    <Pressable
      onPress={() => onPress?.(file)}
      accessibilityRole="button"
      accessibilityLabel={`${file.file_name}, ${formatBytes(file.file_size)}`}
      className="rounded-2xl bg-slate-100 dark:bg-slate-900 flex-1 min-w-[140px] overflow-hidden active:opacity-80"
    >
      <View className="px-3 pt-3 pb-2 flex-row items-center">
        <View className="w-5 h-5 rounded items-center justify-center mr-2" style={{ backgroundColor: tint }}>
          <Icon size={13} color={iconColor} />
        </View>
        <Text numberOfLines={1} className="flex-1 text-sm font-medium text-slate-900 dark:text-slate-50">
          {file.file_name}
        </Text>
      </View>
      <View className="mx-2 mb-2 h-28 rounded-xl overflow-hidden bg-white dark:bg-slate-800 items-center justify-center">
        {thumbUri ? (
          <>
            <Image
              source={{ uri: thumbUri }}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={150}
              className="w-full h-full"
            />
            {kind === 'video' ? (
              <View className="absolute inset-0 items-center justify-center bg-black/25">
                <View className="w-8 h-8 rounded-full bg-black/60 items-center justify-center">
                  <Play size={14} color="#FFFFFF" fill="#FFFFFF" style={{ marginLeft: 1 }} />
                </View>
              </View>
            ) : null}
          </>
        ) : (
          <Icon size={36} color={iconColor} />
        )}
      </View>
    </Pressable>
  );
}
