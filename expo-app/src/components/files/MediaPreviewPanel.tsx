import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, ScrollView } from 'react-native';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as FileSystem from 'expo-file-system';
import { FileText, Music, Pause, Play, Download, ShieldAlert } from '../common/icons';
import type { VaultFile } from '../../types/domain';
import {
  classifyMimeType,
  formatBytes,
  formatDurationSeconds,
  isTextPreviewable,
} from '../../utils/formatters';
import { useAppTheme } from '../../theme/tokens';

interface MediaPreviewPanelProps {
  file: VaultFile;
  localUri: string | null;
  previewFallbackUri?: string | null;
  downloading: boolean;
  downloadProgress: number | null;
  error: string | null;
  onRequestDownload: () => void;
  onShare?: () => void;
}

function VideoPreview({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });

  return (
    <View className="w-full h-64 bg-black rounded-2xl overflow-hidden">
      <VideoView
        player={player}
        style={{ width: '100%', height: '100%' }}
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture
      />
    </View>
  );
}

function AudioPreview({ uri, fileName }: { uri: string; fileName: string }) {
  const { colors } = useAppTheme();
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);

  const isPlaying = Boolean(status?.playing);
  const currentTime = Number(status?.currentTime || 0);
  const duration = Math.max(1, Number(status?.duration || 0));
  const pct = Math.min(100, (currentTime / duration) * 100);

  return (
    <View className="w-full p-5 bg-slate-50 dark:bg-slate-800/70 rounded-2xl border border-slate-200 dark:border-slate-700">
      <View className="flex-row items-center mb-4">
        <View className="w-12 h-12 rounded-2xl bg-sky-100 dark:bg-sky-950 items-center justify-center mr-3">
          <Music size={22} color={colors.primary} />
        </View>
        <View className="flex-1">
          <Text numberOfLines={1} className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            {fileName}
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {formatDurationSeconds(currentTime)} / {formatDurationSeconds(duration)}
          </Text>
        </View>
        <Pressable
          onPress={() => {
            if (isPlaying) {
              player.pause();
            } else {
              player.play();
            }
          }}
          accessibilityRole="button"
          className="w-12 h-12 rounded-full bg-sky-600 dark:bg-sky-500 items-center justify-center"
        >
          {isPlaying ? (
            <Pause size={20} color="#FFFFFF" />
          ) : (
            <Play size={20} color="#FFFFFF" />
          )}
        </Pressable>
      </View>

      <View className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
        <View
          className="h-full bg-sky-600 dark:bg-sky-400 rounded-full"
          style={{ width: `${pct}%` }}
        />
      </View>
    </View>
  );
}

function DownloadingOverlayBadge({ progress }: { progress: number | null }) {
  const clamped = Math.max(0, Math.min(100, Math.round(progress ?? 0)));
  return (
    <>
      <View className="absolute top-3 right-3 px-3 py-1.5 rounded-full bg-black/70 flex-row items-center">
        <ActivityIndicator size="small" color="#A8C7FA" />
        <Text className="text-[11px] font-semibold text-white ml-2">
          {progress !== null ? `Loading HD ${clamped}%` : 'Loading HD...'}
        </Text>
      </View>
      <View className="absolute bottom-0 left-0 right-0 h-1 bg-black/35">
        <View className="h-full bg-sky-400" style={{ width: `${clamped}%` }} />
      </View>
    </>
  );
}

export function MediaPreviewPanel({
  file,
  localUri,
  previewFallbackUri,
  downloading,
  downloadProgress,
  error,
  onRequestDownload,
  onShare,
}: MediaPreviewPanelProps) {
  const { colors } = useAppTheme();
  const [textContent, setTextContent] = useState<string | null>(null);
  const kind = classifyMimeType(file.mime_type, file.file_name);
  const textEligible = isTextPreviewable(file.mime_type, file.file_name);

  useEffect(() => {
    let active = true;
    setTextContent(null);
    if (!localUri || !textEligible) return;

    (async () => {
      try {
        const fileObj = new FileSystem.File(localUri);
        const raw = await fileObj.text();
        if (active) setTextContent(raw.slice(0, 8000));
      } catch {
        if (active) setTextContent(null);
      }
    })();

    return () => {
      active = false;
    };
  }, [localUri, textEligible]);

  const thumbPreviewUri = previewFallbackUri || file.thumbnail_path || null;
  const bestImageUri = localUri || thumbPreviewUri;

  // Instant progressive image preview: NEVER block cached/inline thumbnail behind a spinner
  if (kind === 'image' && bestImageUri) {
    return (
      <View className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800">
        <Image
          source={{ uri: bestImageUri }}
          placeholder={thumbPreviewUri && localUri ? { uri: thumbPreviewUri } : undefined}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={180}
          className="w-full h-72"
        />
        {downloading && !localUri ? (
          <DownloadingOverlayBadge progress={downloadProgress} />
        ) : null}
        {error && !localUri ? (
          <View className="absolute bottom-3 left-3 right-3 px-3 py-2 rounded-xl bg-rose-950/90 border border-rose-700 flex-row items-center justify-between">
            <Text numberOfLines={1} className="text-[11px] font-medium text-rose-100 flex-1 mr-2">
              {error}
            </Text>
            <Pressable
              onPress={onRequestDownload}
              className="px-3 py-1.5 rounded-lg bg-rose-600"
            >
              <Text className="text-[11px] font-semibold text-white">Retry HD</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  }

  if (kind === 'video') {
    if (localUri) {
      return <VideoPreview uri={localUri} />;
    }
    if (thumbPreviewUri) {
      return (
        <View className="relative w-full h-64 bg-black rounded-2xl overflow-hidden border border-slate-800">
          <Image
            source={{ uri: thumbPreviewUri }}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={180}
            className="w-full h-full"
          />
          {downloading ? (
            <DownloadingOverlayBadge progress={downloadProgress} />
          ) : (
            <Pressable
              onPress={onRequestDownload}
              className="absolute inset-0 items-center justify-center bg-black/35"
            >
              <View className="w-14 h-14 rounded-full bg-sky-600/95 items-center justify-center shadow-lg">
                <Play size={24} color="#FFFFFF" fill="#FFFFFF" style={{ marginLeft: 2 }} />
              </View>
              <Text className="text-xs font-semibold text-white mt-2.5">
                {error ? 'Retry Video Download' : 'Tap to Play Video'}
              </Text>
            </Pressable>
          )}
        </View>
      );
    }
  }

  if (downloading) {
    return (
      <View className="min-h-[220px] rounded-2xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 items-center justify-center p-6">
        <ActivityIndicator size="large" color={colors.primary} />
        <Text className="text-sm font-semibold text-slate-800 dark:text-slate-100 mt-3">
          Streaming from Telegram MTProto...
        </Text>
        {downloadProgress !== null ? (
          <Text className="text-xs font-medium text-sky-700 dark:text-sky-400 mt-1">
            {Math.round(downloadProgress)}% downloaded
          </Text>
        ) : null}
      </View>
    );
  }

  if (error) {
    return (
      <View className="min-h-[180px] rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 items-center justify-center p-6">
        <ShieldAlert size={26} color={colors.danger} />
        <Text className="text-xs font-medium text-rose-800 dark:text-rose-200 text-center mt-2">
          {error}
        </Text>
        <Pressable
          onPress={onRequestDownload}
          className="mt-4 px-4 min-h-[44px] justify-center rounded-xl bg-rose-700"
        >
          <Text className="text-xs font-semibold text-white">Retry Download</Text>
        </Pressable>
      </View>
    );
  }

  if (kind === 'audio' && localUri) {
    return <AudioPreview uri={localUri} fileName={file.file_name} />;
  }

  if (textContent !== null) {
    return (
      <ScrollView
        nestedScrollEnabled
        className="max-h-72 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4"
      >
        <Text className="text-xs font-mono text-slate-800 dark:text-slate-200 leading-5">
          {textContent}
        </Text>
      </ScrollView>
    );
  }

  return (
    <View className="min-h-[200px] rounded-2xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 items-center justify-center p-6">
      <View className="w-14 h-14 rounded-2xl bg-white dark:bg-slate-900 items-center justify-center mb-3 border border-slate-200 dark:border-slate-700">
        <FileText size={26} color={colors.primary} />
      </View>
      <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50 text-center">
        {localUri
          ? 'Unsupported Inline Preview · Ready to Open'
          : 'Preview Unavailable Inline'}
      </Text>
      <Text className="text-xs text-slate-500 dark:text-slate-400 text-center mt-1">
        {formatBytes(file.file_size)} · {file.mime_type || 'application/octet-stream'}
      </Text>
      <Text className="text-[11px] text-slate-500 dark:text-slate-400 text-center mt-1">
        Download or open with another compatible app on your device.
      </Text>
      <View className="flex-row items-center gap-2.5 mt-4">
        {!localUri ? (
          <Pressable
            onPress={onRequestDownload}
            accessibilityRole="button"
            className="px-4 min-h-[44px] flex-row items-center justify-center rounded-xl bg-sky-600 dark:bg-sky-500"
          >
            <Download size={16} color="#FFFFFF" />
            <Text className="text-xs font-semibold text-white ml-2">Download File</Text>
          </Pressable>
        ) : onShare ? (
          <Pressable
            onPress={onShare}
            accessibilityRole="button"
            className="px-4 min-h-[44px] flex-row items-center justify-center rounded-xl bg-sky-600 dark:bg-sky-500"
          >
            <Text className="text-xs font-semibold text-white">Open With / Share</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
