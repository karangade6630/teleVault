import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Play } from '../common/icons';
import { ZoomableImage } from './ZoomableImage';
import type { VaultFile } from '../../types/domain';
import { classifyMimeType } from '../../utils/formatters';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { downloadFileFromChannel } from '../../services/telegram/telegramDownload';
import { getCachedFilePath, getExistingCachedFileUri } from '../../services/cache/lruCache';
import { getExistingInlineThumbnailUri } from '../../services/thumbnails/thumbnailService';

const AUTO_IMAGE_MAX = 60 * 1024 * 1024;
const AUTO_VIDEO_MAX = 25 * 1024 * 1024;

interface ViewerPageProps {
  file: VaultFile;
  width: number;
  height: number;
  /** The page currently on screen. */
  active: boolean;
  /** Active page or its direct neighbours: these load their full-quality file. */
  load: boolean;
  topInset: number;
  bottomInset: number;
  onTap: () => void;
  onZoomChange: (zoomed: boolean) => void;
  onLocalUri: (fileId: string, uri: string) => void;
}

function VideoSlide({ uri, playing }: { uri: string; playing: boolean }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });
  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [playing, player]);
  return (
    <VideoView
      player={player}
      style={{ width: '100%', height: '100%' }}
      nativeControls
      contentFit="contain"
      allowsPictureInPicture
    />
  );
}

function ViewerPageBase({
  file,
  width,
  height,
  active,
  load,
  topInset,
  bottomInset,
  onTap,
  onZoomChange,
  onLocalUri,
}: ViewerPageProps) {
  const channel = useAuthStore((s) => s.channel);
  const ensureFileThumbnail = useDriveStore((s) => s.ensureFileThumbnail);
  const kind = classifyMimeType(file.mime_type, file.file_name);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [thumbUri, setThumbUri] = useState<string | null>(file.thumbnail_path || null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualStart, setManualStart] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const autoAllowed =
    kind === 'image' ? file.file_size <= AUTO_IMAGE_MAX : file.file_size <= AUTO_VIDEO_MAX;
  const shouldDownload = load && (autoAllowed || manualStart);

  // Thumbnail first so something is on screen instantly.
  useEffect(() => {
    let mounted = true;
    if (thumbUri) return;
    void (async () => {
      const t = (await getExistingInlineThumbnailUri(file.id)) ?? null;
      if (mounted && t) setThumbUri(t);
      else if (mounted && channel) {
        const fetched = await ensureFileThumbnail(channel, file);
        if (mounted && fetched) setThumbUri(fetched);
      }
    })();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  const startDownload = useCallback(async () => {
    if (!channel) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    try {
      const cached = await getExistingCachedFileUri(file.id, file.file_name);
      if (cached) {
        setLocalUri(cached);
        onLocalUri(file.id, cached);
        return;
      }
      setProgress(0);
      const dest = await getCachedFilePath(file.id, file.file_name);
      await downloadFileFromChannel({
        channel,
        telegramMessageId: file.telegram_message_id,
        destinationUri: dest,
        abortSignal: controller.signal,
        onProgress: ({ percent }) => setProgress(Math.round(percent)),
      });
      setLocalUri(dest);
      onLocalUri(file.id, dest);
    } catch (err) {
      const msg = (err as { message?: string })?.message || 'Download failed.';
      if (msg !== 'DOWNLOAD_CANCELLED') setError(msg);
    } finally {
      setProgress(null);
      abortRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, file.id, file.telegram_message_id]);

  useEffect(() => {
    if (!shouldDownload || localUri) return;
    void startDownload();
    return () => abortRef.current?.abort();
  }, [shouldDownload, localUri, startDownload]);

  const loading = progress !== null && !localUri;

  return (
    <View style={{ width, height, backgroundColor: '#000' }}>
      {kind === 'image' ? (
        localUri || thumbUri ? (
          <ZoomableImage
            uri={(localUri || thumbUri) as string}
            placeholderUri={localUri ? thumbUri : null}
            width={width}
            height={height}
            onTap={onTap}
            onZoomChange={active ? onZoomChange : () => undefined}
          />
        ) : (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color="#FFFFFF" />
          </View>
        )
      ) : (
        <View style={{ flex: 1, paddingTop: topInset, paddingBottom: bottomInset }}>
          {localUri && active ? (
            <VideoSlide uri={localUri} playing={active} />
          ) : (
            <Pressable onPress={manualStart || autoAllowed ? onTap : () => setManualStart(true)} style={{ flex: 1 }}>
              {thumbUri ? (
                <Image source={{ uri: thumbUri }} contentFit="contain" style={{ width: '100%', height: '100%' }} />
              ) : null}
              {!loading ? (
                <View className="absolute inset-0 items-center justify-center">
                  <View className="w-16 h-16 rounded-full bg-black/60 items-center justify-center">
                    <Play size={28} color="#FFFFFF" fill="#FFFFFF" style={{ marginLeft: 3 }} />
                  </View>
                  {!autoAllowed && !manualStart ? (
                    <Text className="text-xs text-white mt-3">Tap to load video</Text>
                  ) : null}
                </View>
              ) : null}
            </Pressable>
          )}
        </View>
      )}

      {loading ? (
        <View className="absolute left-0 right-0 items-center" style={{ bottom: bottomInset + 12 }}>
          <View className="flex-row items-center px-3 py-1.5 rounded-full bg-black/70">
            <ActivityIndicator size="small" color="#A8C7FA" />
            <Text className="text-[11px] font-semibold text-white ml-2">
              {kind === 'image' ? 'Loading full quality' : 'Loading video'} {progress ?? 0}%
            </Text>
          </View>
        </View>
      ) : null}

      {error && !localUri ? (
        <View className="absolute left-4 right-4 flex-row items-center justify-between px-3 py-2 rounded-xl bg-rose-950/90" style={{ bottom: bottomInset + 12 }}>
          <Text numberOfLines={1} className="text-[11px] text-rose-100 flex-1 mr-2">
            {error}
          </Text>
          <Pressable onPress={() => void startDownload()} className="px-3 py-1.5 rounded-lg bg-rose-600">
            <Text className="text-[11px] font-semibold text-white">Retry</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export const ViewerPage = memo(ViewerPageBase);
