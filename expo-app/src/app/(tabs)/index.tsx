import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  Image as ImageIcon,
  Film,
  FileText,
  Music,
  FolderOpen,
  ArrowUpRight,
} from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { StorageChannelCard } from '../../components/common/StorageChannelCard';
import { FileListItem } from '../../components/files/FileListItem';
import { useOpenFile } from '../../components/files/FileCollection';
import { FileActionsHost, type FileActionStage } from '../../components/files/FileActionsHost';
import { UploadSourceSheet } from '../../components/common/UploadSourceSheet';
import { EmptyState } from '../../components/common/EmptyState';
import { DriveSearchBar } from '../../components/drive/DriveSearchBar';
import { NewFab } from '../../components/drive/NewFab';
import { classifyMimeType, formatBytes } from '../../utils/formatters';
import {
  enqueuePickedAssets,
  pickDocumentAssets,
  pickVisualMediaAssets,
} from '../../utils/mediaPickers';
import { useAppTheme } from '../../theme/tokens';
import type { MediaCategory, VaultFile } from '../../types/domain';

export default function DashboardScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { user, channel, channelStatus, channelStatusMessage } = useAuthStore();
  const {
    files,
    transfers,
    accountLimits,
    cacheStats,
    syncing,
    initDrive,
    syncWithChannel,
    queueAndUploadFile,
    setSearchCategoryFilter,
    batchPrefetchThumbnails,
  } = useDriveStore();

  const [uploadSheetOpen, setUploadSheetOpen] = useState(false);
  const [actionFile, setActionFile] = useState<VaultFile | null>(null);
  const [actionStage, setActionStage] = useState<FileActionStage>(null);
  const openFile = useOpenFile(files);

  useEffect(() => {
    void initDrive(Boolean(user?.isPremium));
  }, [initDrive, user?.isPremium]);

  useEffect(() => {
    if (channel && files.length > 0) {
      void batchPrefetchThumbnails(channel, files.slice(0, 6));
    }
  }, [channel, files.length, batchPrefetchThumbnails]);

  const totalBytes = files.reduce((acc, f) => acc + (f.file_size || 0), 0);
  const imageFiles = files.filter((f) => classifyMimeType(f.mime_type, f.file_name) === 'image');
  const videoFiles = files.filter((f) => classifyMimeType(f.mime_type, f.file_name) === 'video');
  const docFiles = files.filter((f) => classifyMimeType(f.mime_type, f.file_name) === 'document');
  const audioFiles = files.filter((f) => classifyMimeType(f.mime_type, f.file_name) === 'audio');

  const imageCount = imageFiles.length;
  const videoCount = videoFiles.length;
  const docCount = docFiles.length;
  const musicCount = audioFiles.length;

  const imageBytes = imageFiles.reduce((acc, f) => acc + (f.file_size || 0), 0);
  const videoBytes = videoFiles.reduce((acc, f) => acc + (f.file_size || 0), 0);
  const docBytes = docFiles.reduce((acc, f) => acc + (f.file_size || 0), 0);
  const audioBytes = audioFiles.reduce((acc, f) => acc + (f.file_size || 0), 0);
  const safeTotalBytes = Math.max(1, totalBytes);
  const maxFileBytes =
    accountLimits?.maxUploadBytes ??
    (user?.isPremium ? 4 * 1024 * 1024 * 1024 : 2 * 1024 * 1024 * 1024);
  const perFileLimitLabel = `${formatBytes(maxFileBytes)} (${user?.isPremium ? 'Premium' : 'Standard'})`;

  const activeTransfers = transfers.filter(
    (t) => t.status === 'active' || t.status === 'queued'
  );

  const openCategory = (cat: MediaCategory) => {
    setSearchCategoryFilter(cat);
    router.push('/(tabs)/search');
  };

  const handlePickDocuments = async () => {
    if (!channel) return;
    const assets = await pickDocumentAssets();
    if (assets.length > 0) {
      router.push('/(tabs)/uploads');
      await enqueuePickedAssets({ assets, channel, folderId: 'root', queueAndUploadFile });
    }
  };

  const handlePickMedia = async () => {
    if (!channel) return;
    const assets = await pickVisualMediaAssets();
    if (assets.length > 0) {
      router.push('/(tabs)/uploads');
      await enqueuePickedAssets({ assets, channel, folderId: 'root', queueAndUploadFile });
    }
  };

  const categoryChips: { key: MediaCategory; label: string; count: number; Icon: typeof ImageIcon; color: string }[] = [
    { key: 'image', label: 'Images', count: imageCount, Icon: ImageIcon, color: '#D93025' },
    { key: 'video', label: 'Videos', count: videoCount, Icon: Film, color: '#D93025' },
    { key: 'document', label: 'Documents', count: docCount, Icon: FileText, color: '#1A73E8' },
    { key: 'audio', label: 'Audio', count: musicCount, Icon: Music, color: '#E37400' },
  ];

  const openNewMenu = () => {
    if (!channel) {
      router.push('/(onboarding)/create-channel');
    } else {
      setUploadSheetOpen(true);
    }
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50 dark:bg-[#131314]">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingBottom: 96 }}
        refreshControl={
          <RefreshControl
            refreshing={syncing}
            onRefresh={() => {
              if (channel) void syncWithChannel(channel);
            }}
            tintColor={colors.primary}
          />
        }
      >
        <View className="px-4 pt-2">
          <DriveSearchBar
            initial={user?.firstName || user?.username || 'T'}
            onPress={() => router.push('/(tabs)/search')}
            onAvatarPress={() => router.push('/(tabs)/settings')}
          />
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 14, gap: 8 }}
        >
          {categoryChips.map(({ key, label, count, Icon, color }) => (
            <Pressable
              key={key}
              onPress={() => openCategory(key)}
              accessibilityRole="button"
              accessibilityLabel={`${label}, ${count}`}
              className="flex-row items-center h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 active:bg-slate-100 dark:active:bg-slate-800"
            >
              <Icon size={18} color={color} />
              <Text className="ml-2 text-sm font-medium text-slate-900 dark:text-slate-50">{label}</Text>
              <Text className="ml-1.5 text-sm text-slate-500 dark:text-slate-400">{count}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <View className="px-4">
          <StorageChannelCard
            channel={channel}
            channelStatus={channelStatus}
            channelStatusMessage={channelStatusMessage}
            syncing={syncing}
            onSync={() => channel && void syncWithChannel(channel)}
            onSetupChannel={() => router.push('/(onboarding)/create-channel')}
          />

          {activeTransfers.length > 0 ? (
            <Pressable
              onPress={() => router.push('/(tabs)/uploads')}
              accessibilityRole="button"
              className="mt-3 bg-sky-100 dark:bg-sky-950 rounded-2xl px-4 py-3 flex-row items-center justify-between active:opacity-80"
            >
              <View className="flex-1 mr-2">
                <Text className="text-sm font-medium text-sky-900 dark:text-sky-100">
                  {activeTransfers.length} upload{activeTransfers.length === 1 ? '' : 's'} in progress
                </Text>
                <Text numberOfLines={1} className="text-xs text-sky-800 dark:text-sky-200 mt-0.5">
                  {activeTransfers[0]?.fileName} · {Math.round(activeTransfers[0]?.progress ?? 0)}%
                </Text>
              </View>
              <ArrowUpRight size={20} color={colors.primaryText} />
            </Pressable>
          ) : null}

          <View className="mt-3 rounded-3xl bg-slate-100 dark:bg-slate-900 p-4">
            <Text className="text-sm font-medium text-slate-900 dark:text-slate-50">Storage</Text>
            <Text className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              {formatBytes(totalBytes)} used · {files.length} {files.length === 1 ? 'file' : 'files'} · unlimited channel space
            </Text>
            <View
              className="h-2 rounded-full overflow-hidden flex-row bg-slate-300 dark:bg-slate-700 my-3"
              accessibilityRole="progressbar"
              accessibilityLabel={`Storage used ${formatBytes(totalBytes)}`}
            >
              {totalBytes > 0 ? (
                <>
                  {imageBytes > 0 ? <View style={{ flex: imageBytes / safeTotalBytes, backgroundColor: '#D93025' }} /> : null}
                  {videoBytes > 0 ? <View style={{ flex: videoBytes / safeTotalBytes, backgroundColor: '#1A73E8' }} /> : null}
                  {docBytes > 0 ? <View style={{ flex: docBytes / safeTotalBytes, backgroundColor: '#F9AB00' }} /> : null}
                  {audioBytes > 0 ? <View style={{ flex: audioBytes / safeTotalBytes, backgroundColor: '#188038' }} /> : null}
                </>
              ) : null}
            </View>
            <View className="flex-row flex-wrap gap-x-4 gap-y-1">
              {[
                ['Images', imageBytes, '#D93025'],
                ['Videos', videoBytes, '#1A73E8'],
                ['Docs', docBytes, '#F9AB00'],
                ['Audio', audioBytes, '#188038'],
              ].map(([label, bytes, color]) => (
                <View key={String(label)} className="flex-row items-center">
                  <View className="w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: String(color) }} />
                  <Text className="text-xs text-slate-600 dark:text-slate-300">
                    {String(label)} {formatBytes(Number(bytes))}
                  </Text>
                </View>
              ))}
            </View>
            <Text className="text-[11px] text-slate-500 dark:text-slate-400 mt-3">
              Max file size: {perFileLimitLabel} · Cache: {formatBytes(cacheStats.totalBytes)}
            </Text>
          </View>
        </View>

        <View className="flex-row items-center justify-between mt-5 px-4">
          <Text className="text-base font-medium text-slate-900 dark:text-slate-50">Suggested</Text>
          <Pressable
            onPress={() => router.push('/(tabs)/files')}
            accessibilityRole="button"
            className="min-h-[44px] px-2 justify-center"
          >
            <Text className="text-sm font-medium text-sky-600 dark:text-sky-300">See all files</Text>
          </Pressable>
        </View>

        {files.length === 0 ? (
          <View className="px-4">
            <EmptyState
              icon={<FolderOpen size={22} color={colors.textSecondary} />}
              title="Nothing here yet"
              description="Tap New to upload documents, photos, or videos to your private Telegram channel."
              actionLabel="Upload a file"
              onAction={openNewMenu}
            />
          </View>
        ) : (
          <View>
            {files.slice(0, 6).map((file) => (
              <FileListItem
                key={file.id}
                file={file}
                onPress={openFile}
                onMore={(f) => {
                  setActionFile(f);
                  setActionStage('menu');
                }}
              />
            ))}
          </View>
        )}
      </ScrollView>

      <NewFab onPress={openNewMenu} />

      <UploadSourceSheet
        visible={uploadSheetOpen}
        onPickDocuments={handlePickDocuments}
        onPickMedia={handlePickMedia}
        onClose={() => setUploadSheetOpen(false)}
      />

      <FileActionsHost
        file={actionFile}
        stage={actionStage}
        onStageChange={setActionStage}
        onOpen={openFile}
      />
    </SafeAreaView>
  );
}
