import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Upload,
  FolderPlus,
  Edit3,
  Trash2,
  FolderInput,
  Shield,
  ShieldOff,
  Folder as FolderIcon,
  CheckSquare,
  X,
} from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { AppHeader } from '../../components/common/AppHeader';
import { FileCollection, useOpenFile } from '../../components/files/FileCollection';
import { FileActionsHost, type FileActionStage } from '../../components/files/FileActionsHost';
import { ViewModeToggle } from '../../components/files/ViewModeToggle';
import { PendingSection } from '../../components/uploads/PendingSection';
import { useViewStore } from '../../stores/viewStore';
import type { VaultFile } from '../../types/domain';
import { FolderCard } from '../../components/folders/FolderCard';
import { EmptyState } from '../../components/common/EmptyState';
import { FolderPickerModal } from '../../components/common/FolderPickerModal';
import { ConfirmationModal } from '../../components/common/ConfirmationModal';
import { UploadSourceSheet } from '../../components/common/UploadSourceSheet';
import { buildFolderBreadcrumbs } from '../../utils/formatters';
import {
  enqueuePickedAssets,
  pickDocumentAssets,
  pickVisualMediaAssets,
} from '../../utils/mediaPickers';
import { useAppTheme } from '../../theme/tokens';

export default function FolderDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useAppTheme();
  const { channel } = useAuthStore();
  const {
    folders,
    files,
    selectedFileIds,
    toggleSelectFile,
    selectAllFiles,
    clearSelection,
    createFolder,
    renameFolder,
    deleteFolder,
    batchMoveFiles,
    batchSetHold,
    batchDeleteFiles,
    queueAndUploadFile,
    batchPrefetchThumbnails,
    hasMoreRemote,
    loadingMoreFiles,
    loadMoreError,
    loadMoreFiles,
    retryLoadMoreFiles,
  } = useDriveStore();

  const folderId = String(id || 'root');
  const currentFolder = folders.find((f) => f.id === folderId);
  const breadcrumbs = buildFolderBreadcrumbs(folders, folderId);
  const childFolders = folders.filter((f) => f.parent_id === folderId);
  const folderFiles = useMemo(
    () => files.filter((f) => f.folder_id === folderId),
    [files, folderId]
  );

  const thumbPrefetchKey = useMemo(
    () =>
      folderFiles
        .filter((f) => !f.thumbnail_path && f.telegram_message_id > 0)
        .slice(0, 50)
        .map((f) => f.id)
        .join(','),
    [folderFiles]
  );

  useEffect(() => {
    if (channel && folderFiles.length > 0) {
      void batchPrefetchThumbnails(channel, folderFiles);
    }
  }, [channel, folderId, thumbPrefetchKey, batchPrefetchThumbnails]);

  const handleEndReached = useCallback(() => {
    if (!hasMoreRemote || loadingMoreFiles || Boolean(loadMoreError) || !channel) return;
    void loadMoreFiles(channel);
  }, [hasMoreRemote, loadingMoreFiles, loadMoreError, channel, loadMoreFiles]);

  const [showSubfolderInput, setShowSubfolderInput] = useState(false);
  const [subfolderName, setSubfolderName] = useState('');
  const [showRenameInput, setShowRenameInput] = useState(false);
  const [renameValue, setRenameValue] = useState(currentFolder?.name || '');
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState(false);
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [uploadSheetOpen, setUploadSheetOpen] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [actionFile, setActionFile] = useState<VaultFile | null>(null);
  const [actionStage, setActionStage] = useState<FileActionStage>(null);
  const viewMode = useViewStore((st) => st.viewMode);
  const { width: screenWidth } = useWindowDimensions();
  const openFile = useOpenFile(folderFiles);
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

  const allFolderFilesSelected =
    folderFiles.length > 0 && folderFiles.every((f) => selectedFileIds.includes(f.id));

  const exitSelectionMode = () => {
    setSelectionMode(false);
    clearSelection();
  };

  const handleCreateSubfolder = async () => {
    if (!channel || !subfolderName.trim()) return;
    await createFolder(channel, subfolderName.trim(), folderId);
    setSubfolderName('');
    setShowSubfolderInput(false);
  };

  const handleRenameFolder = async () => {
    if (!channel || !currentFolder || !renameValue.trim()) return;
    await renameFolder(channel, currentFolder, renameValue.trim());
    setShowRenameInput(false);
  };

  const handlePickDocuments = async () => {
    if (!channel) return;
    const assets = await pickDocumentAssets();
    if (assets.length > 0) {
      await enqueuePickedAssets({ assets, channel, folderId, queueAndUploadFile });
    }
  };

  const handlePickMedia = async () => {
    if (!channel) return;
    const assets = await pickVisualMediaAssets();
    if (assets.length > 0) {
      await enqueuePickedAssets({ assets, channel, folderId, queueAndUploadFile });
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314]"
    >
      <AppHeader
        title={currentFolder?.name || 'Folder'}
        subtitle={`${childFolders.length} folders · ${folderFiles.length} files`}
        onBack={() => router.back()}
        rightAction={
          <View className="flex-row items-center">
            <ViewModeToggle />
            {channel ? (
            <Pressable
              onPress={() => setUploadSheetOpen(true)}
              className="px-3.5 min-h-[40px] rounded-xl bg-sky-600 dark:bg-sky-500 flex-row items-center"
            >
              <Upload size={14} color="#FFFFFF" />
              <Text className="text-xs font-semibold text-white ml-1.5">Upload</Text>
            </Pressable>
            ) : null}
          </View>
        }
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        className="flex-1"
      >
        <FileCollection
          files={folderFiles}
          viewMode={viewMode}
          selectionActive={selectionMode || selectedFileIds.length > 0}
          selectedIds={selectedFileIds}
          onOpen={openFile}
          onToggleSelect={handleToggleSelect}
          onMore={handleMore}
          onEndReached={handleEndReached}
          contentContainerStyle={{ paddingBottom: 32 }}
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
          header={
            <View>
              <View className="px-4 pt-3">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-3">
          <View className="flex-row items-center gap-1.5 py-1">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={crumb.id}>
                  <Pressable
                    disabled={isLast}
                    onPress={() => {
                      if (crumb.id === 'root') {
                        router.replace('/(tabs)/files');
                      } else {
                        router.replace(`/folders/${crumb.id}`);
                      }
                    }}
                    className={`px-2.5 py-1.5 rounded-lg ${
                      isLast
                        ? 'bg-sky-100 dark:bg-sky-950'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        isLast
                          ? 'text-sky-800 dark:text-sky-300'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {crumb.id === 'root' ? 'My Cloud' : crumb.name}
                    </Text>
                  </Pressable>
                  {!isLast ? (
                    <Text className="text-xs text-slate-400">/</Text>
                  ) : null}
                </React.Fragment>
              );
            })}
          </View>
        </ScrollView>

        <View className="flex-row flex-wrap gap-2 mb-4">
          {folderFiles.length > 0 ? (
            <Pressable
              onPress={() => {
                if (selectionMode) {
                  exitSelectionMode();
                } else {
                  setSelectionMode(true);
                }
              }}
              className={`flex-row items-center px-3 min-h-[40px] rounded-xl border ${
                selectionMode
                  ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-300 dark:border-sky-700'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
              }`}
            >
              {selectionMode ? (
                <X size={14} color={colors.primary} />
              ) : (
                <CheckSquare size={14} color={colors.textPrimary} />
              )}
              <Text
                className={`text-xs font-semibold ml-1.5 ${
                  selectionMode
                    ? 'text-sky-700 dark:text-sky-300'
                    : 'text-slate-800 dark:text-slate-200'
                }`}
              >
                {selectionMode ? 'Done' : 'Select'}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => setShowSubfolderInput((v) => !v)}
            className="flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            <FolderPlus size={14} color={colors.primary} />
            <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200 ml-1.5">
              Subfolder
            </Text>
          </Pressable>

          {currentFolder && currentFolder.id !== 'root' ? (
            <>
              <Pressable
                onPress={() => {
                  setRenameValue(currentFolder.name);
                  setShowRenameInput((v) => !v);
                }}
                className="flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              >
                <Edit3 size={14} color={colors.textSecondary} />
                <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200 ml-1.5">
                  Rename
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setConfirmDeleteFolder(true)}
                className="flex-row items-center px-3 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900"
              >
                <Trash2 size={14} color={colors.danger} />
                <Text className="text-xs font-semibold text-rose-700 dark:text-rose-400 ml-1.5">
                  Delete Folder
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>

        {showSubfolderInput ? (
          <View className="bg-white dark:bg-slate-900 rounded-2xl p-3 border border-slate-200 dark:border-slate-800 mb-4 flex-row items-center gap-2">
            <TextInput
              value={subfolderName}
              onChangeText={setSubfolderName}
              placeholder="Subfolder name"
              placeholderTextColor={colors.textMuted}
              className="flex-1 text-sm text-slate-900 dark:text-slate-50 px-3 py-2 bg-slate-50 dark:bg-slate-800 rounded-xl"
            />
            <Pressable
              onPress={() => void handleCreateSubfolder()}
              className="px-4 min-h-[42px] justify-center rounded-xl bg-sky-600 dark:bg-sky-500"
            >
              <Text className="text-xs font-semibold text-white">Create</Text>
            </Pressable>
          </View>
        ) : null}

        {showRenameInput ? (
          <View className="bg-white dark:bg-slate-900 rounded-2xl p-3 border border-slate-200 dark:border-slate-800 mb-4 flex-row items-center gap-2">
            <TextInput
              value={renameValue}
              onChangeText={setRenameValue}
              placeholder="New folder name"
              placeholderTextColor={colors.textMuted}
              className="flex-1 text-sm text-slate-900 dark:text-slate-50 px-3 py-2 bg-slate-50 dark:bg-slate-800 rounded-xl"
            />
            <Pressable
              onPress={() => void handleRenameFolder()}
              className="px-4 min-h-[42px] justify-center rounded-xl bg-sky-600 dark:bg-sky-500"
            >
              <Text className="text-xs font-semibold text-white">Save</Text>
            </Pressable>
          </View>
        ) : null}

        {selectionMode || selectedFileIds.length > 0 ? (
          <View className="bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-2xl p-3 mb-4 flex-row flex-wrap items-center gap-2">
            <Text className="text-xs font-semibold text-sky-900 dark:text-sky-200 mr-1">
              {selectedFileIds.length} selected
            </Text>
            <Pressable
              onPress={() => {
                if (allFolderFilesSelected) {
                  clearSelection();
                } else {
                  selectAllFiles(folderFiles.map((f) => f.id));
                }
              }}
              className="flex-row items-center px-3 min-h-[38px] rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800"
            >
              <CheckSquare size={14} color={colors.primary} />
              <Text className="text-xs font-semibold text-sky-800 dark:text-sky-300 ml-1">
                {allFolderFilesSelected ? 'Deselect All' : 'Select All'}
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedFileIds.length === 0}
              onPress={() => setMoveModalOpen(true)}
              className={`flex-row items-center px-3 min-h-[38px] rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 ${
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
              className={`flex-row items-center px-3 min-h-[38px] rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 ${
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
              className={`flex-row items-center px-3 min-h-[38px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 ${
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
              className={`flex-row items-center px-3 min-h-[38px] rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 ${
                selectedFileIds.length === 0 ? 'opacity-45' : ''
              }`}
            >
              <Trash2 size={14} color={colors.danger} />
              <Text className="text-xs font-semibold text-rose-700 dark:text-rose-300 ml-1">
                Delete
              </Text>
            </Pressable>
            <Pressable onPress={exitSelectionMode} className="px-2">
              <Text className="text-xs text-slate-600 dark:text-slate-400">Clear</Text>
            </Pressable>
          </View>
        ) : null}

        {childFolders.length > 0 ? (
          <View className="gap-2.5 mb-4">
            {childFolders.map((sub) => (
              <FolderCard
                key={sub.id}
                folder={sub}
                itemCount={files.filter((f) => f.folder_id === sub.id).length}
                onPress={(item) => router.push(`/folders/${item.id}`)}
              />
            ))}
          </View>
        ) : null}

              </View>
              <PendingSection folderId={folderId} mode={viewMode} tileSize={Math.floor((screenWidth - 4) / (screenWidth >= 900 ? 6 : screenWidth >= 600 ? 5 : 3))} />
            </View>
          }
          empty={
            childFolders.length === 0 ? (
              <EmptyState
                icon={<FolderIcon size={22} color={colors.textSecondary} />}
                title="This Folder is Empty"
                description="Upload files or create subfolders inside this virtual folder."
              />
            ) : null
          }
        />
      </KeyboardAvoidingView>

      <FolderPickerModal
        visible={moveModalOpen}
        title="Move Selected Files"
        folders={folders}
        excludeFolderId={folderId}
        onSelect={async (targetFolderId) => {
          setMoveModalOpen(false);
          if (channel && selectedFileIds.length > 0) {
            await batchMoveFiles(channel, selectedFileIds, targetFolderId);
            setSelectionMode(false);
          }
        }}
        onClose={() => setMoveModalOpen(false)}
      />

      <FileActionsHost
        file={actionFile}
        stage={actionStage}
        onStageChange={setActionStage}
        onOpen={openFile}
      />

      <UploadSourceSheet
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
        visible={confirmDeleteFolder}
        title="Delete this folder?"
        message="This publishes a folder deletion tombstone to your Telegram channel. Files inside remain accessible in All Objects or Trash."
        confirmLabel="Delete Folder"
        destructive
        onCancel={() => setConfirmDeleteFolder(false)}
        onConfirm={async () => {
          setConfirmDeleteFolder(false);
          if (channel && currentFolder) {
            await deleteFolder(channel, currentFolder.id);
            router.back();
          }
        }}
      />
    </SafeAreaView>
  );
}
