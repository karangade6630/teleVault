import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  FlatList,
  Pressable,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ImageDown,
  Info,
  Pencil,
  Share2,
  Trash2,
  X,
} from '../components/common/icons';
import { ViewerPage } from '../components/viewer/ViewerPage';
import { FileActionsHost, type FileActionStage } from '../components/files/FileActionsHost';
import { useAuthStore } from '../stores/authStore';
import { useDriveStore } from '../stores/driveStore';
import { useViewStore } from '../stores/viewStore';
import {
  downloadFileFromChannel,
  saveLocalMediaToGallery,
  shareLocalFile,
} from '../services/telegram/telegramDownload';
import { getCachedFilePath, getExistingCachedFileUri } from '../services/cache/lruCache';
import type { VaultFile } from '../types/domain';

const TOP_BAR = 56;
const BOTTOM_BAR = 72;

/** Full-screen gallery: swipe left/right through every photo/video of the list you came from. */
export default function ViewerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const channel = useAuthStore((s) => s.channel);
  const ids = useViewStore((s) => s.viewerIds);
  const startId = useViewStore((s) => s.viewerStartId);
  const files = useDriveStore((s) => s.files);

  const byId = useMemo(() => new Map(files.map((f) => [f.id, f])), [files]);
  const data = useMemo(() => ids.filter((id) => byId.has(id)), [ids, byId]);

  const listRef = useRef<FlatList<string>>(null);
  const [index, setIndex] = useState(() => {
    const pos = data.indexOf(startId ?? '');
    return pos >= 0 ? pos : 0;
  });
  const [zoomed, setZoomed] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [stage, setStage] = useState<FileActionStage>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [localUris, setLocalUris] = useState<Record<string, string>>({});
  const fade = useRef(new Animated.Value(1)).current;

  const safeIndex = Math.min(index, Math.max(0, data.length - 1));
  const currentId = data[safeIndex];
  const currentFile = currentId ? byId.get(currentId) ?? null : null;

  const syncedStartRef = useRef<string | null>(null);

  useEffect(() => {
    if (!startId || data.length === 0) return;
    if (syncedStartRef.current === startId) return;
    const targetIdx = data.indexOf(startId);
    if (targetIdx >= 0) {
      syncedStartRef.current = startId;
      setIndex(targetIdx);
      setTimeout(() => {
        listRef.current?.scrollToIndex({ index: targetIdx, animated: false });
      }, 0);
    }
  }, [startId, data]);

  useEffect(() => {
    if (data.length === 0) router.back();
  }, [data.length, router]);

  // After a delete the list shrinks: keep the slider on a valid page.
  useEffect(() => {
    if (data.length > 0 && index > data.length - 1) {
      setIndex(data.length - 1);
      listRef.current?.scrollToIndex({ index: data.length - 1, animated: false });
    }
  }, [data.length, index]);

  useEffect(() => {
    Animated.timing(fade, { toValue: chrome ? 1 : 0, duration: 160, useNativeDriver: true }).start();
  }, [chrome, fade]);

  const toggleSelectFile = useDriveStore((s) => s.toggleSelectFile);
  const clearSelection = useDriveStore((s) => s.clearSelection);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const ensureLocalUri = useCallback(
    async (file: VaultFile): Promise<string> => {
      const tracked = localUris[file.id];
      if (tracked) return tracked;
      const cached = await getExistingCachedFileUri(file.id, file.file_name);
      if (cached) {
        setLocalUris((prev) => ({ ...prev, [file.id]: cached }));
        return cached;
      }
      if (!channel || !file.telegram_message_id) {
        throw new Error('Connect your Telegram channel to download this file.');
      }
      const dest = await getCachedFilePath(file.id, file.file_name);
      await downloadFileFromChannel({
        channel,
        telegramMessageId: file.telegram_message_id,
        destinationUri: dest,
      });
      setLocalUris((prev) => ({ ...prev, [file.id]: dest }));
      return dest;
    },
    [channel, localUris]
  );

  const handleShare = useCallback(async () => {
    if (!currentFile || sharing) return;
    setSharing(true);
    try {
      if (!localUris[currentFile.id]) {
        setToast('Downloading file to share...');
      }
      const uri = await ensureLocalUri(currentFile);
      await shareLocalFile(uri, currentFile.mime_type);
    } catch (err) {
      setToast((err as { message?: string })?.message || 'Could not share this file.');
    } finally {
      setSharing(false);
    }
  }, [currentFile, ensureLocalUri, localUris, sharing]);

  const handleDownload = useCallback(async () => {
    if (!currentFile || saving) return;
    setSaving(true);
    try {
      if (!localUris[currentFile.id]) {
        setToast('Downloading file to save...');
      }
      const uri = await ensureLocalUri(currentFile);
      await saveLocalMediaToGallery(uri);
      setToast('Saved to your device gallery.');
    } catch (err) {
      setToast((err as { message?: string })?.message || 'Could not save the file.');
    } finally {
      setSaving(false);
    }
  }, [currentFile, ensureLocalUri, localUris, saving]);

  // Select: leave the gallery with this file ticked so the list/grid is already in multi-select mode.
  const handleSelect = useCallback(
    (file: VaultFile) => {
      clearSelection();
      toggleSelectFile(file.id);
      router.back();
    },
    [clearSelection, toggleSelectFile, router]
  );

  const goToPage = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= data.length) return;
      setIndex(nextIndex);
      listRef.current?.scrollToIndex({ index: nextIndex, animated: true });
    },
    [data.length]
  );

  const toggleChrome = useCallback(() => setChrome((v) => !v), []);
  const handleLocalUri = useCallback((fileId: string, uri: string) => {
    setLocalUris((prev) => (prev[fileId] === uri ? prev : { ...prev, [fileId]: uri }));
  }, []);

  const onMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(e.nativeEvent.contentOffset.x / width);
    setIndex(next);
  };

  const localUri = currentId ? localUris[currentId] ?? null : null;
  const iconColor = '#FFFFFF';

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar style="light" hidden={!chrome} />
      <FlatList
        ref={listRef}
        data={data}
        keyExtractor={(id) => id}
        horizontal
        pagingEnabled
        scrollEnabled={!zoomed}
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={safeIndex}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        onScrollToIndexFailed={({ index: targetIdx }) => {
          listRef.current?.scrollToOffset({ offset: targetIdx * width, animated: false });
        }}
        initialNumToRender={1}
        windowSize={3}
        maxToRenderPerBatch={2}
        removeClippedSubviews
        decelerationRate="fast"
        onMomentumScrollEnd={onMomentumEnd}
        renderItem={({ item, index: i }) => {
          const file = byId.get(item);
          if (!file) return <View style={{ width, height }} />;
          return (
            <ViewerPage
              file={file}
              width={width}
              height={height}
              active={i === safeIndex}
              load={Math.abs(i - safeIndex) <= 1}
              topInset={insets.top + TOP_BAR}
              bottomInset={insets.bottom + BOTTOM_BAR}
              onTap={toggleChrome}
              onZoomChange={setZoomed}
              onLocalUri={handleLocalUri}
            />
          );
        }}
      />

      {/* Previous / Next slide chevrons */}
      {chrome && !zoomed && data.length > 1 && safeIndex > 0 ? (
        <Pressable
          onPress={() => goToPage(safeIndex - 1)}
          accessibilityRole="button"
          accessibilityLabel="Previous image"
          style={{
            position: 'absolute',
            left: 10,
            top: height / 2 - 24,
          }}
          className="w-12 h-12 rounded-full bg-black/50 items-center justify-center active:opacity-75"
        >
          <ChevronLeft size={24} color={iconColor} />
        </Pressable>
      ) : null}

      {chrome && !zoomed && data.length > 1 && safeIndex < data.length - 1 ? (
        <Pressable
          onPress={() => goToPage(safeIndex + 1)}
          accessibilityRole="button"
          accessibilityLabel="Next image"
          style={{
            position: 'absolute',
            right: 10,
            top: height / 2 - 24,
          }}
          className="w-12 h-12 rounded-full bg-black/50 items-center justify-center active:opacity-75"
        >
          <ChevronRight size={24} color={iconColor} />
        </Pressable>
      ) : null}

      {/* Top bar */}
      <Animated.View
        pointerEvents={chrome ? 'box-none' : 'none'}
        style={{
          opacity: fade,
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          paddingTop: insets.top,
          height: insets.top + TOP_BAR,
          backgroundColor: 'rgba(0,0,0,0.55)',
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 8,
        }}
      >
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Close"
          className="w-12 h-12 items-center justify-center rounded-full"
        >
          <X size={24} color={iconColor} />
        </Pressable>
        <View className="flex-1 mx-2">
          <Text numberOfLines={1} className="text-sm font-medium text-white">
            {currentFile?.file_name ?? ''}
          </Text>
          <Text className="text-xs text-white/70">
            {data.length > 0 ? `${safeIndex + 1} of ${data.length}` : ''}
          </Text>
        </View>
      </Animated.View>

      {/* Bottom bar: Share · Download · Select · Info · Edit · Delete */}
      <Animated.View
        pointerEvents={chrome ? 'box-none' : 'none'}
        style={{
          opacity: fade,
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          paddingBottom: insets.bottom,
          height: insets.bottom + BOTTOM_BAR,
          backgroundColor: 'rgba(0,0,0,0.55)',
          flexDirection: 'row',
          justifyContent: 'space-around',
          alignItems: 'center',
        }}
      >
        <BarButton
          label={sharing ? 'Sharing' : 'Share'}
          disabled={!currentFile || sharing}
          onPress={() => void handleShare()}
          icon={<Share2 size={21} color={iconColor} />}
        />
        <BarButton
          label={saving ? 'Saving' : 'Download'}
          disabled={!currentFile || saving}
          onPress={() => void handleDownload()}
          icon={<ImageDown size={21} color={iconColor} />}
        />
        <BarButton
          label="Select"
          disabled={!currentFile}
          onPress={() => currentFile && handleSelect(currentFile)}
          icon={<CheckSquare size={21} color={iconColor} />}
        />
        <BarButton label="Info" onPress={() => setStage('info')} icon={<Info size={21} color={iconColor} />} />
        <BarButton label="Edit" onPress={() => setStage('edit')} icon={<Pencil size={21} color={iconColor} />} />
        <BarButton
          label="Delete"
          onPress={() => setStage('delete')}
          icon={<Trash2 size={21} color="#F2B8B5" />}
        />
      </Animated.View>

      {toast ? (
        <View
          pointerEvents="none"
          style={{ position: 'absolute', left: 16, right: 16, bottom: insets.bottom + BOTTOM_BAR + 12 }}
          className="items-center"
        >
          <View className="px-4 py-2 rounded-full bg-white/90">
            <Text className="text-xs font-medium text-slate-900">{toast}</Text>
          </View>
        </View>
      ) : null}

      <FileActionsHost
        file={currentFile}
        stage={stage}
        onStageChange={setStage}
        localUri={localUri}
        onSelect={handleSelect}
        onDeleted={() => setToast('Moved to Trash.')}
      />
    </View>
  );
}

function BarButton({
  label,
  icon,
  onPress,
  disabled,
}: {
  label: string;
  icon: React.ReactNode;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={`items-center justify-center min-w-[50px] min-h-[56px] ${disabled ? 'opacity-40' : ''}`}
    >
      {icon}
      <Text className="text-[11px] text-white mt-1">{label}</Text>
    </Pressable>
  );
}

