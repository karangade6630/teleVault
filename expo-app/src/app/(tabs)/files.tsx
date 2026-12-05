import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  Folder as FolderIcon,
  FolderInput,
  RotateCcw,
  Trash2,
  Shield,
  ShieldOff,
  CheckSquare,
  X,
} from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { FolderCard } from '../../components/folders/FolderCard';
import { FileCollection, useOpenFile } from '../../components/files/FileCollection';
import { FileActionsHost, type FileActionStage } from '../../components/files/FileActionsHost';
import { ViewModeToggle } from '../../components/files/ViewModeToggle';
import { PendingSection } from '../../components/uploads/PendingSection';
import { useViewStore } from '../../stores/viewStore';
import type { FileCategoryFilter, VaultFile } from '../../types/domain';
import { matchesFileCategory } from '../../utils/formatters';
import { EmptyState } from '../../components/common/EmptyState';
import { FolderPickerModal } from '../../components/common/FolderPickerModal';
import { ConfirmationModal } from '../../components/common/ConfirmationModal';
import { UploadSourceSheet } from '../../components/common/UploadSourceSheet';
import { NewFab } from '../../components/drive/NewFab';
import {
  enqueuePickedAssets,
  pickDocumentAssets,
  pickVisualMediaAssets,
} from '../../utils/mediaPickers';
import { useAppTheme } from '../../theme/tokens';

const CATEGORY_CHIPS: ReadonlyArray<{ key: FileCategoryFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Photos' },
  { key: 'video', label: 'Videos' },
  { key: 'pdf', label: 'PDFs' },
  { key: 'document', label: 'Docs' },
  { key: 'audio', label: 'Audio' },
];

export default function FilesScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { channel } = useAuthStore();
  const {
    folders,
    files,
    trashedFiles,
    selectedFileIds,
    syncing,
    toggleSelectFile,
    selectAllFiles,
    clearSelection,
    createFolder,
    batchMoveFiles,
    batchSetHold,
    batchDeleteFiles,
    restoreFile,
    purgeFile,
    hasMoreRemote,
    loadingMoreFiles,
    loadMoreError,
    loadMoreFiles,
    retryLoadMoreFiles,
    syncWithChannel,
    queueAndUploadFile,
    batchPrefetchThumbnails,
    syncNotice,
  } = useDriveStore();

  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [subView, setSubView] = useState<'all' | 'trash'>('all');
  const isAllView: boolean = subView !== 'trash';
  const [categoryFilter, setCategoryFilter] = useState<FileCategoryFilter>('all');
  const [prefixFilter, setPrefixFilter] = useState('');
  const [suffixFilter, setSuffixFilter] = useState('');
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [uploadSheetOpen, setUploadSheetOpen] = useState(false);
  const [purgeTargetId, setPurgeTargetId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [actionFile, setActionFile] = useState<VaultFile | null>(null);
  const [actionStage, setActionStage] = useState<FileActionStage>(null);
  const viewMode = useViewStore((st) => st.viewMode);
  const { width: screenWidth } = useWindowDimensions();
  const gridColumns = screenWidth >= 900 ? 6 : screenWidth >= 600 ? 5 : 3;
  const tileSize = Math.floor((screenWidth - 4) / gridColumns);

  const rootFolders = useMemo(
    () => folders.filter((f) => f.id !== 'root' && (!f.parent_id || f.parent_id === 'root')),
    [folders]
  );

  const rootFileCount = useMemo(
    () => files.filter((f) => !f.folder_id || f.folder_id === 'root').length,
    [files]
  );

  const hasActiveFilter =
    categoryFilter !== 'all' || prefixFilter.trim().length > 0 || suffixFilter.trim().length > 0;

  const filteredActiveFiles = useMemo(() => {
    const pfx = prefixFilter.trim().toLowerCase();
    const sfx = suffixFilter.trim().toLowerCase();
    return files.filter((f) => {
      if (!hasActiveFilter && f.folder_id && f.folder_id !== 'root') {
        return false;
      }
      if (!matchesFileCategory(f, categoryFilter)) return false;
      const name = (f.file_name || '').toLowerCase();
      if (pfx && !name.startsWith(pfx) && !name.includes(pfx)) return false;
      if (sfx && !name.endsWith(sfx)) return false;
      return true;
    });
  }, [files, hasActiveFilter, categoryFilter, prefixFilter, suffixFilter]);

  const allFilteredSelected =
    filteredActiveFiles.length > 0 &&
    filteredActiveFiles.every((f) => selectedFileIds.includes(f.id));

  const exitSelectionMode = () => {
    setSelectionMode(false);
    clearSelection();
  };

  const prefetchTargetKey = useMemo(
    () =>
      filteredActiveFiles
        .filter((f) => !f.thumbnail_path && f.telegram_message_id > 0)
        .slice(0, 50)
        .map((f) => f.id)
        .join(','),
    [filteredActiveFiles]
  );

  useEffect(() => {
    if (channel && isAllView && filteredActiveFiles.length > 0) {
      void batchPrefetchThumbnails(channel, filteredActiveFiles);
    }
  }, [channel, isAllView, prefetchTargetKey, batchPrefetchThumbnails]);

  const handleCreateFolder = async () => {
    if (!newFolderName.trim() || !channel) return;
    await createFolder(channel, newFolderName.trim(), 'root');
    setNewFolderName('');
    setShowNewFolder(false);
  };

  const openFile = useOpenFile(filteredActiveFiles);
  const handleToggleSelect = useCallback(
    (f: VaultFile) => {
      setSelectionMode(true);
      toggleSelectFile(f.id);
    },
    [toggleSelectFile]
  );
  const handleMore = useCallback((f: VaultFile) => {
    setActionFile(f);
    setActionStage('menu');
  }, []);
  const handleEndReached = useCallback(() => {
    if (subView !== 'all' || !hasMoreRemote || loadingMoreFiles || Boolean(loadMoreError) || !channel) {
      return;
    }
    void loadMoreFiles(channel);
  }, [subView, hasMoreRemote, loadingMoreFiles, loadMoreError, channel, loadMoreFiles]);

  const handlePickDocuments = async () => {
    if (!channel) return;
    const assets = await pickDocumentAssets();
    if (assets.length > 0) {
      await enqueuePickedAssets({ assets, channel, folderId: 'root', queueAndUploadFile });
    }
  };

  const handlePickMedia = async () => {
    if (!channel) return;
    const assets = await pickVisualMediaAssets();
    if (assets.length > 0) {
      await enqueuePickedAssets({ assets, channel, folderId: 'root', queueAndUploadFile });
    }
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50 dark:bg-[#131314]">
      {isAllView ? (
        <FileCollection
          files={filteredActiveFiles}
          viewMode={viewMode}
          selectionActive={selectionMode || selectedFileIds.length > 0}
          selectedIds={selectedFileIds}
          onOpen={openFile}
          onToggleSelect={handleToggleSelect}
          onMore={handleMore}
          onEndReached={handleEndReached}
          refreshControl={
            <RefreshControl
              refreshing={syncing}
              onRefresh={() => {
                if (channel) void syncWithChannel(channel);
              }}
              tintColor={colors.primary}
            />
          }
          header={
            <View>
              <View className="px-4 pt-4">
        <View className="flex-row items-center justify-between mb-1 px-1">
          <Text className="text-[22px] font-medium text-slate-900 dark:text-slate-50">Files</Text>
          <View className="flex-row items-center">
          {isAllView ? <ViewModeToggle /> : null}
          {isAllView && filteredActiveFiles.length > 0 ? (
            <Pressable
              onPress={() => {
                if (selectionMode) {
                  exitSelectionMode();
                } else {
                  setSelectionMode(true);
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={selectionMode ? 'Done selecting' : 'Select files'}
              className="flex-row items-center px-3 min-h-[44px] rounded-full active:bg-slate-200 dark:active:bg-slate-800"
            >
              {selectionMode ? (
                <X size={18} color={colors.primary} />
              ) : (
                <CheckSquare size={18} color={colors.textSecondary} />
              )}
              <Text className="text-sm font-medium ml-2 text-slate-700 dark:text-slate-200">
                {selectionMode ? 'Done' : 'Select'}
              </Text>
            </Pressable>
          ) : null}
          </View>
        </View>

        <View className="flex-row gap-2 my-2">
          {(
            [
              ['all', `All (${hasActiveFilter ? filteredActiveFiles.length : rootFileCount})`],
              ['trash', `Trash (${trashedFiles.length})`],
            ] as const
          ).map(([key, label]) => {
            const active = subView === key;
            return (
              <Pressable
                key={key}
                onPress={() => {
                  setSubView(key);
                  exitSelectionMode();
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                className={`px-4 h-9 justify-center rounded-lg border ${
                  active
                    ? 'bg-sky-100 dark:bg-sky-950 border-sky-100 dark:border-sky-950'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              >
                <Text
                  className={`text-sm font-medium ${
                    active ? 'text-sky-900 dark:text-sky-100' : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-2.5">
          <View className="flex-row gap-2 py-0.5">
            {CATEGORY_CHIPS.map((chip) => {
              const active = categoryFilter === chip.key;
              return (
                <Pressable
                  key={chip.key}
                  onPress={() => setCategoryFilter(chip.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  className={`px-3.5 min-h-[36px] justify-center rounded-xl border ${
                    active
                      ? 'bg-sky-600 border-sky-600'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      active ? 'text-white' : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>

        {syncNotice ? (
          <View className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 mb-3">
            <Text className="text-xs text-slate-700 dark:text-slate-300">{syncNotice}</Text>
          </View>
        ) : null}

        {isAllView ? (
          <View className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 mb-4 gap-2">
            <TextInput
              value={prefixFilter}
              onChangeText={setPrefixFilter}
              placeholder="Prefix filter (e.g. report_)"
              placeholderTextColor={colors.textMuted}
              className="text-xs text-slate-900 dark:text-slate-50 px-3 py-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl"
            />
            <TextInput
              value={suffixFilter}
              onChangeText={setSuffixFilter}
              placeholder="Suffix filter (e.g. .pdf, .jpg)"
              placeholderTextColor={colors.textMuted}
              className="text-xs text-slate-900 dark:text-slate-50 px-3 py-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl"
            />
          </View>
        ) : null}

        {(selectionMode || selectedFileIds.length > 0) && isAllView ? (
          <View className="bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-2xl p-3 mb-4 flex-row flex-wrap items-center gap-2">
            <Text className="text-xs font-semibold text-sky-900 dark:text-sky-200 mr-1">
              {selectedFileIds.length} selected
            </Text>
            <Pressable
              onPress={() => {
                if (allFilteredSelected) {
                  clearSelection();
                } else {
                  selectAllFiles(filteredActiveFiles.map((f) => f.id));
                }
              }}
              className="flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800"
            >
              <CheckSquare size={14} color={colors.primary} />
              <Text className="text-xs font-semibold text-sky-800 dark:text-sky-300 ml-1">
                {allFilteredSelected ? 'Deselect All' : 'Select All'}
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedFileIds.length === 0}
              onPress={() => setMoveModalOpen(true)}
              className={`flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 ${
                selectedFileIds.length === 0 ? 'opacity-45' : ''
              }`}
            >
              <FolderInput size={14} color={colors.primary} />
              <Text className="text-xs font-semibold text-sky-800 dark:text-sky-300 ml-1">
                Move
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedFileIds.length === 0}
              onPress={() => channel && void batchSetHold(channel, selectedFileIds, true)}
              className={`flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 ${
                selectedFileIds.length === 0 ? 'opacity-45' : ''
              }`}
            >
              <Shield size={14} color={colors.warning} />
              <Text className="text-xs font-semibold text-amber-900 dark:text-amber-300 ml-1">
                Hold
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedFileIds.length === 0}
              onPress={() => channel && void batchSetHold(channel, selectedFileIds, false)}
              className={`flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 ${
                selectedFileIds.length === 0 ? 'opacity-45' : ''
              }`}
            >
              <ShieldOff size={14} color={colors.textSecondary} />
              <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200 ml-1">
                Unhold
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedFileIds.length === 0}
              onPress={() => setConfirmBulkDelete(true)}
              className={`flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 ${
                selectedFileIds.length === 0 ? 'opacity-45' : ''
              }`}
            >
              <Trash2 size={14} color={colors.danger} />
              <Text className="text-xs font-semibold text-rose-700 dark:text-rose-300 ml-1">
                Delete
              </Text>
            </Pressable>
            <Pressable onPress={exitSelectionMode} className="px-2 min-h-[40px] justify-center">
              <Text className="text-xs text-slate-600 dark:text-slate-400">Clear</Text>
            </Pressable>
          </View>
        ) : null}

        {showNewFolder ? (
          <View className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 border border-slate-200 dark:border-slate-800 mb-4 flex-row items-center gap-2">
            <TextInput
              value={newFolderName}
              onChangeText={setNewFolderName}
              placeholder="Folder name"
              placeholderTextColor={colors.textMuted}
              className="flex-1 text-sm text-slate-900 dark:text-slate-50 px-3 py-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl"
            />
            <Pressable
              onPress={handleCreateFolder}
              className="px-4 min-h-[44px] justify-center rounded-xl bg-sky-600 dark:bg-sky-500"
            >
              <Text className="text-xs font-semibold text-white">Create</Text>
            </Pressable>
          </View>
        ) : null}


            {!hasActiveFilter && rootFolders.length > 0 ? (
              <View className="mb-4">
                <Text className="text-sm font-medium text-slate-600 dark:text-slate-400 mb-2 px-1">Folders</Text>
                <View className="flex-row flex-wrap" style={{ marginHorizontal: -4 }}>
                  {rootFolders.map((folder) => (
                    <View key={folder.id} style={{ width: '50%', padding: 4 }}>
                      <FolderCard
                        folder={folder}
                        itemCount={files.filter((f) => f.folder_id === folder.id).length}
                        onPress={(f) => router.push(`/folders/${f.id}`)}
                      />
                    </View>
                  ))}
                </View>
              </View>
            ) : null}

              </View>
              <PendingSection folderId={null} mode={viewMode} tileSize={tileSize} />
              {filteredActiveFiles.length > 0 ? (
                <Text className="text-sm font-medium text-slate-600 dark:text-slate-400 mb-1 px-4">
                  {hasActiveFilter ? 'Matching Files' : 'Root Files'}
                </Text>
              ) : null}
            </View>
          }
          empty={
            hasActiveFilter || rootFolders.length === 0 ? (
              <EmptyState
                icon={<FolderIcon size={22} color={colors.textSecondary} />}
                title={hasActiveFilter ? 'No Matching Files' : 'Your Cloud Drive is Empty'}
                description={
                  hasActiveFilter
                    ? 'No files across your folders match this category or text filter.'
                    : 'Create a folder or upload documents, photos, and videos directly to your private Telegram channel.'
                }
              />
            ) : null
          }
          footer={
            channel && (hasMoreRemote || loadingMoreFiles || Boolean(loadMoreError)) ? (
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
      ) : (
        <ScrollView className="flex-1 px-4 pt-4" contentContainerStyle={{ paddingBottom: 104 }}>
        <View className="flex-row items-center justify-between mb-1 px-1">
          <Text className="text-[22px] font-medium text-slate-900 dark:text-slate-50">Files</Text>
          <View className="flex-row items-center">
          {isAllView ? <ViewModeToggle /> : null}
          {isAllView && filteredActiveFiles.length > 0 ? (
            <Pressable
              onPress={() => {
                if (selectionMode) {
                  exitSelectionMode();
                } else {
                  setSelectionMode(true);
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={selectionMode ? 'Done selecting' : 'Select files'}
              className="flex-row items-center px-3 min-h-[44px] rounded-full active:bg-slate-200 dark:active:bg-slate-800"
            >
              {selectionMode ? (
                <X size={18} color={colors.primary} />
              ) : (
                <CheckSquare size={18} color={colors.textSecondary} />
              )}
              <Text className="text-sm font-medium ml-2 text-slate-700 dark:text-slate-200">
                {selectionMode ? 'Done' : 'Select'}
              </Text>
            </Pressable>
          ) : null}
          </View>
        </View>

        <View className="flex-row gap-2 my-2">
          {(
            [
              ['all', `All (${hasActiveFilter ? filteredActiveFiles.length : rootFileCount})`],
              ['trash', `Trash (${trashedFiles.length})`],
            ] as const
          ).map(([key, label]) => {
            const active = subView === key;
            return (
              <Pressable
                key={key}
                onPress={() => {
                  setSubView(key);
                  exitSelectionMode();
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                className={`px-4 h-9 justify-center rounded-lg border ${
                  active
                    ? 'bg-sky-100 dark:bg-sky-950 border-sky-100 dark:border-sky-950'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              >
                <Text
                  className={`text-sm font-medium ${
                    active ? 'text-sky-900 dark:text-sky-100' : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {syncNotice ? (
          <View className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 mb-3">
            <Text className="text-xs text-slate-700 dark:text-slate-300">{syncNotice}</Text>
          </View>
        ) : null}

        {isAllView ? (
          <View className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 mb-4 gap-2">
            <TextInput
              value={prefixFilter}
              onChangeText={setPrefixFilter}
              placeholder="Prefix filter (e.g. report_)"
              placeholderTextColor={colors.textMuted}
              className="text-xs text-slate-900 dark:text-slate-50 px-3 py-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl"
            />
            <TextInput
              value={suffixFilter}
              onChangeText={setSuffixFilter}
              placeholder="Suffix filter (e.g. .pdf, .jpg)"
              placeholderTextColor={colors.textMuted}
              className="text-xs text-slate-900 dark:text-slate-50 px-3 py-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl"
            />
          </View>
        ) : null}

        {(selectionMode || selectedFileIds.length > 0) && isAllView ? (
          <View className="bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-2xl p-3 mb-4 flex-row flex-wrap items-center gap-2">
            <Text className="text-xs font-semibold text-sky-900 dark:text-sky-200 mr-1">
              {selectedFileIds.length} selected
            </Text>
            <Pressable
              onPress={() => {
                if (allFilteredSelected) {
                  clearSelection();
                } else {
                  selectAllFiles(filteredActiveFiles.map((f) => f.id));
                }
              }}
              className="flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800"
            >
              <CheckSquare size={14} color={colors.primary} />
              <Text className="text-xs font-semibold text-sky-800 dark:text-sky-300 ml-1">
                {allFilteredSelected ? 'Deselect All' : 'Select All'}
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedFileIds.length === 0}
              onPress={() => setMoveModalOpen(true)}
              className={`flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 ${
                selectedFileIds.length === 0 ? 'opacity-45' : ''
              }`}
            >
              <FolderInput size={14} color={colors.primary} />
              <Text className="text-xs font-semibold text-sky-800 dark:text-sky-300 ml-1">
                Move
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedFileIds.length === 0}
              onPress={() => channel && void batchSetHold(channel, selectedFileIds, true)}
              className={`flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 ${
                selectedFileIds.length === 0 ? 'opacity-45' : ''
              }`}
            >
              <Shield size={14} color={colors.warning} />
              <Text className="text-xs font-semibold text-amber-900 dark:text-amber-300 ml-1">
                Hold
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedFileIds.length === 0}
              onPress={() => channel && void batchSetHold(channel, selectedFileIds, false)}
              className={`flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 ${
                selectedFileIds.length === 0 ? 'opacity-45' : ''
              }`}
            >
              <ShieldOff size={14} color={colors.textSecondary} />
              <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200 ml-1">
                Unhold
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedFileIds.length === 0}
              onPress={() => setConfirmBulkDelete(true)}
              className={`flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 ${
                selectedFileIds.length === 0 ? 'opacity-45' : ''
              }`}
            >
              <Trash2 size={14} color={colors.danger} />
              <Text className="text-xs font-semibold text-rose-700 dark:text-rose-300 ml-1">
                Delete
              </Text>
            </Pressable>
            <Pressable onPress={exitSelectionMode} className="px-2 min-h-[40px] justify-center">
              <Text className="text-xs text-slate-600 dark:text-slate-400">Clear</Text>
            </Pressable>
          </View>
        ) : null}

        {showNewFolder ? (
          <View className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 border border-slate-200 dark:border-slate-800 mb-4 flex-row items-center gap-2">
            <TextInput
              value={newFolderName}
              onChangeText={setNewFolderName}
              placeholder="Folder name"
              placeholderTextColor={colors.textMuted}
              className="flex-1 text-sm text-slate-900 dark:text-slate-50 px-3 py-2.5 bg-slate-50 dark:bg-slate-800 rounded-xl"
            />
            <Pressable
              onPress={handleCreateFolder}
              className="px-4 min-h-[44px] justify-center rounded-xl bg-sky-600 dark:bg-sky-500"
            >
              <Text className="text-xs font-semibold text-white">Create</Text>
            </Pressable>
          </View>
        ) : null}


                {trashedFiles.length === 0 ? (
          <EmptyState
            icon={<Trash2 size={22} color={colors.textSecondary} />}
            title="Trash is Empty"
            description="Deleted objects appear here so you can restore or permanently purge them."
          />
        ) : (
          <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden mb-8">
            {trashedFiles.map((file) => (
              <View
                key={file.id}
                className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex-row items-center justify-between"
              >
                <View className="flex-1 mr-3">
                  <Text
                    numberOfLines={1}
                    className="text-sm font-semibold text-slate-900 dark:text-slate-50"
                  >
                    {file.file_name}
                  </Text>
                  <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Deleted {new Date(file.deleted_at || file.updated_at).toLocaleDateString()}
                  </Text>
                </View>
                <View className="flex-row gap-2">
                  <Pressable
                    onPress={() => channel && void restoreFile(channel, file.id)}
                    className="px-3 min-h-[42px] rounded-xl bg-sky-600 dark:bg-sky-500 flex-row items-center"
                  >
                    <RotateCcw size={14} color="#FFFFFF" />
                    <Text className="text-xs font-semibold text-white ml-1">Restore</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setPurgeTargetId(file.id)}
                    className="px-3 min-h-[42px] rounded-xl border border-rose-200 dark:border-rose-800 flex-row items-center"
                  >
                    <Trash2 size={14} color={colors.danger} />
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        )}

        </ScrollView>
      )}

      <FolderPickerModal
        visible={moveModalOpen}
        title={`Move ${selectedFileIds.length} Object(s)`}
        folders={folders}
        onSelect={async (targetFolderId) => {
          setMoveModalOpen(false);
          if (channel && selectedFileIds.length > 0) {
            await batchMoveFiles(channel, selectedFileIds, targetFolderId);
            setSelectionMode(false);
          }
        }}
        onClose={() => setMoveModalOpen(false)}
      />

      {channel && isAllView && !selectionMode ? <NewFab onPress={() => setUploadSheetOpen(true)} /> : null}

      <FileActionsHost
        file={actionFile}
        stage={actionStage}
        onStageChange={setActionStage}
        onOpen={openFile}
      />

      <UploadSourceSheet
        onNewFolder={() => setShowNewFolder(true)}
        visible={uploadSheetOpen}
        onPickDocuments={handlePickDocuments}
        onPickMedia={handlePickMedia}
        onClose={() => setUploadSheetOpen(false)}
      />

      <ConfirmationModal
        visible={confirmBulkDelete}
        title={`Delete ${selectedFileIds.length} File(s)?`}
        message="Selected files will be moved to Trash in your Telegram channel. Any objects with Temporary Hold will remain protected."
        confirmLabel="Move to Trash"
        destructive
        onCancel={() => setConfirmBulkDelete(false)}
        onConfirm={async () => {
          setConfirmBulkDelete(false);
          if (channel && selectedFileIds.length > 0) {
            await batchDeleteFiles(channel, selectedFileIds);
            setSelectionMode(false);
          }
        }}
      />

      <ConfirmationModal
        visible={Boolean(purgeTargetId)}
        title="Purge Permanently?"
        message="This removes the message from your Telegram storage channel and deletes its local SQLite record. This action cannot be undone."
        confirmLabel="Purge Forever"
        destructive
        onCancel={() => setPurgeTargetId(null)}
        onConfirm={async () => {
          const target = purgeTargetId;
          setPurgeTargetId(null);
          if (target) {
            await purgeFile(channel, target);
          }
        }}
      />
    </SafeAreaView>
  );
}
