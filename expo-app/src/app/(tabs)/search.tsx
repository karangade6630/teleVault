import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Search as SearchIcon, X } from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { useViewStore } from '../../stores/viewStore';
import { FileCollection, useOpenFile } from '../../components/files/FileCollection';
import { FileActionsHost, type FileActionStage } from '../../components/files/FileActionsHost';
import { ViewModeToggle } from '../../components/files/ViewModeToggle';
import { EmptyState } from '../../components/common/EmptyState';
import { matchesFileCategory } from '../../utils/formatters';
import { useAppTheme } from '../../theme/tokens';
import type { FileCategoryFilter, VaultFile } from '../../types/domain';

const FILTERS: ReadonlyArray<{ key: FileCategoryFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Photos' },
  { key: 'video', label: 'Videos' },
  { key: 'pdf', label: 'PDFs' },
  { key: 'document', label: 'Docs' },
  { key: 'audio', label: 'Audio' },
];

export default function SearchScreen() {
  const { colors } = useAppTheme();
  const { channel } = useAuthStore();
  const viewMode = useViewStore((s) => s.viewMode);
  const {
    files,
    remoteSearchResults,
    searchingRemote,
    searchCategoryFilter,
    setSearchCategoryFilter,
    searchRemoteFiles,
    includeRemoteFileInSession,
    batchPrefetchThumbnails,
    hasMoreRemote,
    loadingMoreFiles,
    loadMoreError,
    loadMoreFiles,
    retryLoadMoreFiles,
  } = useDriveStore();

  const [query, setQuery] = useState('');
  const [actionFile, setActionFile] = useState<VaultFile | null>(null);
  const [actionStage, setActionStage] = useState<FileActionStage>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((f) => {
      const name = (f.file_name || '').toLowerCase();
      const mime = (f.mime_type || '').toLowerCase();
      if (q && !name.includes(q) && !mime.includes(q)) return false;
      return matchesFileCategory(f, searchCategoryFilter);
    });
  }, [files, query, searchCategoryFilter]);

  const localIds = useMemo(() => new Set(results.map((r) => r.id)), [results]);
  const extraRemoteResults = useMemo(
    () =>
      remoteSearchResults.filter(
        (f) => !localIds.has(f.id) && matchesFileCategory(f, searchCategoryFilter)
      ),
    [remoteSearchResults, localIds, searchCategoryFilter]
  );

  const combinedResults = useMemo(
    () => [...results, ...extraRemoteResults],
    [results, extraRemoteResults]
  );

  const thumbPrefetchKey = useMemo(
    () =>
      combinedResults
        .filter((f) => !f.thumbnail_path && f.telegram_message_id > 0)
        .slice(0, 50)
        .map((f) => f.id)
        .join(','),
    [combinedResults]
  );

  useEffect(() => {
    if (channel && combinedResults.length > 0) {
      void batchPrefetchThumbnails(channel, combinedResults);
    }
  }, [channel, thumbPrefetchKey, batchPrefetchThumbnails]);

  const openCombinedFile = useOpenFile(combinedResults);

  const handleOpenFile = useCallback(
    (item: VaultFile) => {
      if (!localIds.has(item.id)) {
        includeRemoteFileInSession(item);
      }
      openCombinedFile(item);
    },
    [includeRemoteFileInSession, localIds, openCombinedFile]
  );

  const handleMoreFile = useCallback(
    (item: VaultFile) => {
      if (!localIds.has(item.id)) {
        includeRemoteFileInSession(item);
      }
      setActionFile(item);
      setActionStage('menu');
    },
    [includeRemoteFileInSession, localIds]
  );

  const handleEndReached = useCallback(() => {
    if (!hasMoreRemote || loadingMoreFiles || Boolean(loadMoreError) || !channel) return;
    void loadMoreFiles(channel);
  }, [hasMoreRemote, loadingMoreFiles, loadMoreError, channel, loadMoreFiles]);

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50 dark:bg-[#131314]">
      <View className="px-4 pt-4 pb-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <View className="flex-row items-center justify-between mb-3">
          <Text className="text-2xl font-bold text-slate-900 dark:text-slate-50">
            Search
          </Text>
          <ViewModeToggle />
        </View>
        <View className="flex-row items-center bg-slate-100 dark:bg-slate-800 rounded-xl px-3.5 min-h-[48px]">
          <SearchIcon size={18} color={colors.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search files, extensions, or MIME types..."
            placeholderTextColor={colors.textMuted}
            className="flex-1 px-2.5 py-2.5 text-sm text-slate-900 dark:text-slate-50"
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery('')} className="p-1.5">
              <X size={16} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>

        {channel ? (
          <Pressable
            disabled={searchingRemote || !query.trim()}
            onPress={() => void searchRemoteFiles(channel, query)}
            className="mt-2.5 min-h-[42px] justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 items-center"
          >
            <Text className="text-xs font-semibold text-sky-700 dark:text-sky-400">
              {searchingRemote
                ? 'Searching Telegram channel...'
                : 'Search Older Files in Telegram'}
            </Text>
          </Pressable>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-3">
          <View className="flex-row gap-2">
            {FILTERS.map((f) => {
              const active = searchCategoryFilter === f.key;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => setSearchCategoryFilter(f.key)}
                  className={`px-3.5 min-h-[36px] justify-center rounded-lg ${
                    active
                      ? 'bg-sky-600 dark:bg-sky-500'
                      : 'bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      active ? 'text-white' : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {f.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </View>

      <FileCollection
        files={combinedResults}
        viewMode={viewMode}
        selectionActive={false}
        selectedIds={[]}
        onOpen={handleOpenFile}
        onToggleSelect={() => undefined}
        onMore={handleMoreFile}
        onEndReached={handleEndReached}
        empty={
          <EmptyState
            icon={<SearchIcon size={22} color={colors.textSecondary} />}
            title="No Matching Files"
            description="Try a different filename, category filter, or search older messages in your Telegram channel."
          />
        }
        footer={
          channel && (loadingMoreFiles || Boolean(loadMoreError) || hasMoreRemote) ? (
            <View className="px-4 pt-3 pb-6">
              {loadingMoreFiles ? (
                <View className="min-h-[48px] flex-row items-center justify-center rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4">
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200 ml-2.5">
                    Fetching next 50 items from Telegram...
                  </Text>
                </View>
              ) : loadMoreError ? (
                <View className="rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-3 flex-row items-center justify-between">
                  <Text numberOfLines={2} className="text-xs text-rose-800 dark:text-rose-200 flex-1 mr-3">
                    {loadMoreError}
                  </Text>
                  <Pressable
                    onPress={() => void retryLoadMoreFiles(channel)}
                    className="px-3.5 min-h-[40px] justify-center rounded-xl bg-rose-600"
                  >
                    <Text className="text-xs font-semibold text-white">Retry</Text>
                  </Pressable>
                </View>
              ) : hasMoreRemote ? (
                <Pressable
                  onPress={() => void loadMoreFiles(channel)}
                  className="min-h-[48px] justify-center rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 items-center"
                >
                  <Text className="text-xs font-semibold text-sky-700 dark:text-sky-400">
                    Load Next 50 from Telegram
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null
        }
      />

      <FileActionsHost
        file={actionFile}
        stage={actionStage}
        onStageChange={setActionStage}
        onOpen={handleOpenFile}
      />
    </SafeAreaView>
  );
}


