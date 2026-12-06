import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Download,
  Edit3,
  FolderInput,
  ImageDown,
  Lock,
  Plus,
  Share2,
  Shield,
  ShieldOff,
  Trash2,
  X,
} from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { AppHeader } from '../../components/common/AppHeader';
import { DisconnectedChannelBanner } from '../../components/common/DisconnectedChannelBanner';
import { MediaPreviewPanel } from '../../components/files/MediaPreviewPanel';
import { FolderPickerModal } from '../../components/common/FolderPickerModal';
import { ConfirmationModal } from '../../components/common/ConfirmationModal';
import { RenameModal } from '../../components/common/RenameModal';
import {
  downloadFileFromChannel,
  saveLocalMediaToGallery,
  shareLocalFile,
} from '../../services/telegram/telegramDownload';
import {
  getCachedFilePath,
  getExistingCachedFileUri,
} from '../../services/cache/lruCache';
import { getExistingInlineThumbnailUri } from '../../services/thumbnails/thumbnailService';
import { classifyMimeType, formatBytes } from '../../utils/formatters';
import { useAppTheme } from '../../theme/tokens';

interface MetadataPair {
  id: string;
  key: string;
  value: string;
}

export default function FilePreviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useAppTheme();
  const { channel } = useAuthStore();
  const {
    folders,
    files,
    trashedFiles,
    deleteFile,
    purgeFile,
    batchMoveFiles,
    renameFile,
    updateObjectMetadata,
    refreshCacheStats,
    ensureFileThumbnail,
  } = useDriveStore();

  const file =
    files.find((f) => f.id === id) || trashedFiles.find((f) => f.id === id);

  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [previewFallbackUri, setPreviewFallbackUri] = useState<string | null>(
    file?.thumbnail_path || null
  );
  const [mimeInput, setMimeInput] = useState('');
  const [cacheControlInput, setCacheControlInput] = useState('');
  const [pairs, setPairs] = useState<MetadataPair[]>([]);
  const [metaStatus, setMetaStatus] = useState<string | null>(null);
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!file) return;
    setMimeInput(file.mime_type || '');
    setCacheControlInput(file.cacheControl || '');
    const entries = Object.entries(file.customMetadata || {});
    setPairs(entries.map(([key, value], idx) => ({ id: `${idx}-${key}`, key, value })));
    setLocalUri(null);
    setDownloadError(null);
    setDownloadProgress(null);
    setPreviewFallbackUri(file.thumbnail_path || null);

    let mounted = true;
    const kind = classifyMimeType(file.mime_type, file.file_name);

    void (async () => {
      const [existingCache, existingInlineThumb] = await Promise.all([
        getExistingCachedFileUri(file.id, file.file_name),
        file.thumbnail_path
          ? Promise.resolve(file.thumbnail_path)
          : getExistingInlineThumbnailUri(file.id),
      ]);

      if (!mounted) return;
      if (existingInlineThumb) {
        setPreviewFallbackUri(existingInlineThumb);
      }

      if (existingCache) {
        setLocalUri(existingCache);
      } else if (channel) {
        if ((kind === 'image' || kind === 'video') && !existingInlineThumb) {
          void ensureFileThumbnail(channel, file).then((fetchedThumb) => {
            if (mounted && fetchedThumb) {
              setPreviewFallbackUri(fetchedThumb);
            }
          });
        }
        if (file.file_size < 25 * 1024 * 1024) {
          // Auto-prefetch small/medium files via parallel MTProto chunks
          void handleDownload();
        }
      }
    })();

    return () => {
      mounted = false;
      abortRef.current?.abort();
    };
  }, [file?.id]);

  if (!file) {
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        className="flex-1 bg-slate-50 dark:bg-[#131314]"
      >
        <AppHeader title="Object Not Found" onBack={() => router.back()} />
      </SafeAreaView>
    );
  }

  const isHeld = Boolean(file.temporaryHold);
  const mediaKind = classifyMimeType(file.mime_type, file.file_name);
  const isGalleryExportable = mediaKind === 'image' || mediaKind === 'video';

  const handleDownload = async () => {
    if (!channel || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    setDownloadProgress(0);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const dest = await getCachedFilePath(file.id, file.file_name);
      await downloadFileFromChannel({
        channel,
        telegramMessageId: file.telegram_message_id,
        destinationUri: dest,
        abortSignal: controller.signal,
        onProgress: ({ percent }) => setDownloadProgress(Math.round(percent)),
      });
      setLocalUri(dest);
      await refreshCacheStats();
    } catch (err) {
      const msg = (err as { message?: string })?.message || 'Failed to download from Telegram.';
      if (msg !== 'DOWNLOAD_CANCELLED') {
        setDownloadError(msg);
      }
    } finally {
      setDownloading(false);
      abortRef.current = null;
    }
  };

  const handleSaveToGallery = async () => {
    if (!localUri) return;
    try {
      await saveLocalMediaToGallery(localUri);
      setMetaStatus('Saved copy to device photo gallery.');
    } catch (err) {
      setMetaStatus((err as { message?: string })?.message || 'Could not export to gallery.');
    }
  };

  const handleSaveMeta = async () => {
    if (!channel) return;
    const customMetadata: Record<string, string> = {};
    for (const pair of pairs) {
      if (pair.key.trim()) customMetadata[pair.key.trim()] = pair.value.trim();
    }
    try {
      await updateObjectMetadata(channel, file.id, {
        mimeType: mimeInput.trim() || file.mime_type,
        cacheControl: cacheControlInput.trim(),
        customMetadata,
      });
      setMetaStatus('Metadata synced to Telegram.');
    } catch (err) {
      setMetaStatus((err as { message?: string })?.message || 'Failed to update metadata.');
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314]"
    >
      <AppHeader
        title={file.file_name}
        subtitle={`${formatBytes(file.file_size)} · ${file.mime_type}`}
        onBack={() => router.back()}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 24}
        className="flex-1"
      >
        <ScrollView
          className="flex-1 px-4 pt-4"
          contentContainerStyle={{ paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
        <DisconnectedChannelBanner compact />
        <MediaPreviewPanel
          file={file}
          localUri={localUri}
          previewFallbackUri={previewFallbackUri}
          downloading={downloading}
          downloadProgress={downloadProgress}
          error={downloadError}
          onRequestDownload={() => void handleDownload()}
          onShare={
            localUri
              ? () => void shareLocalFile(localUri, file.mime_type)
              : undefined
          }
        />

        <View className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 mt-4 mb-4">
          <Text className="text-base font-bold text-slate-900 dark:text-slate-50">
            {file.file_name}
          </Text>
          <Text className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1">
            Msg #{file.telegram_message_id} · SHA-256 {String(file.checksum || '').slice(0, 14)}…
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Source: {file.sourceType === 'telegram_direct' ? 'Telegram Direct' : 'TeleVault App'}
          </Text>
          <View className="flex-row items-center mt-2">
            <Lock size={14} color={isHeld ? colors.warning : colors.textMuted} />
            <Text
              className={`text-xs ml-1.5 font-medium ${
                isHeld
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Temporary Hold: {isHeld ? 'Active (Protected)' : 'Inactive'}
            </Text>
          </View>

          <View className="flex-row flex-wrap gap-2.5 mt-4">
            <Pressable
              onPress={() => void handleDownload()}
              disabled={downloading}
              className="flex-1 min-w-[130px] min-h-[46px] rounded-xl bg-sky-600 dark:bg-sky-500 flex-row items-center justify-center px-3"
            >
              <Download size={16} color="#FFFFFF" />
              <Text className="text-xs font-semibold text-white ml-2">
                {localUri ? 'Re-Download' : 'Download'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() =>
                channel && void updateObjectMetadata(channel, file.id, { temporaryHold: !isHeld })
              }
              className="flex-1 min-w-[130px] min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex-row items-center justify-center px-3"
            >
              {isHeld ? (
                <ShieldOff size={16} color={colors.warning} />
              ) : (
                <Shield size={16} color={colors.textPrimary} />
              )}
              <Text className="text-xs font-semibold text-slate-800 dark:text-slate-100 ml-1.5">
                {isHeld ? 'Release Hold' : 'Apply Hold'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setMoveModalOpen(true)}
              className="flex-1 min-w-[130px] min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex-row items-center justify-center px-3"
            >
              <FolderInput size={16} color={colors.primary} />
              <Text className="text-xs font-semibold text-slate-800 dark:text-slate-100 ml-1.5">
                Move Folder
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setRenameModalOpen(true)}
              className="flex-1 min-w-[130px] min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex-row items-center justify-center px-3"
            >
              <Edit3 size={16} color={colors.textPrimary} />
              <Text className="text-xs font-semibold text-slate-800 dark:text-slate-100 ml-1.5">
                Rename
              </Text>
            </Pressable>

            {localUri ? (
              <Pressable
                onPress={() => void shareLocalFile(localUri, file.mime_type)}
                className="flex-1 min-w-[130px] min-h-[46px] rounded-xl bg-slate-100 dark:bg-slate-800 flex-row items-center justify-center px-3"
              >
                <Share2 size={16} color={colors.textPrimary} />
                <Text className="text-xs font-semibold text-slate-900 dark:text-slate-100 ml-2">
                  Share
                </Text>
              </Pressable>
            ) : null}

            {localUri && isGalleryExportable ? (
              <Pressable
                onPress={() => void handleSaveToGallery()}
                className="w-full min-h-[46px] rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex-row items-center justify-center px-3"
              >
                <ImageDown size={16} color={colors.success} />
                <Text className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 ml-2">
                  Save Copy to Device Gallery
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 mb-4">
          <Text className="text-sm font-bold text-slate-900 dark:text-slate-50 mb-3">
            Object Metadata Inspector
          </Text>
          {metaStatus ? (
            <Text className="text-xs font-medium text-sky-700 dark:text-sky-400 mb-3">
              {metaStatus}
            </Text>
          ) : null}

          <Text className="text-xs text-slate-500 dark:text-slate-400 mb-1">Content-Type</Text>
          <TextInput
            value={mimeInput}
            onChangeText={setMimeInput}
            placeholderTextColor={colors.textMuted}
            className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-50 mb-3"
          />

          <Text className="text-xs text-slate-500 dark:text-slate-400 mb-1">Cache-Control</Text>
          <TextInput
            value={cacheControlInput}
            onChangeText={setCacheControlInput}
            placeholder="private, max-age=86400"
            placeholderTextColor={colors.textMuted}
            className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-50 mb-3"
          />

          <View className="flex-row items-center justify-between mb-2">
            <Text className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Custom Key-Value Pairs
            </Text>
            <Pressable
              onPress={() =>
                setPairs((prev) => [...prev, { id: String(Date.now()), key: '', value: '' }])
              }
              className="flex-row items-center py-1 px-2"
            >
              <Plus size={14} color={colors.primary} />
              <Text className="text-xs font-semibold text-sky-700 dark:text-sky-400 ml-1">
                Add Entry
              </Text>
            </Pressable>
          </View>

          {pairs.map((p) => (
            <View key={p.id} className="flex-row items-center gap-2 mb-2">
              <TextInput
                value={p.key}
                onChangeText={(v) =>
                  setPairs((prev) => prev.map((x) => (x.id === p.id ? { ...x, key: v } : x)))
                }
                placeholder="Key"
                placeholderTextColor={colors.textMuted}
                className="w-2/5 px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-50"
              />
              <TextInput
                value={p.value}
                onChangeText={(v) =>
                  setPairs((prev) => prev.map((x) => (x.id === p.id ? { ...x, value: v } : x)))
                }
                placeholder="Value"
                placeholderTextColor={colors.textMuted}
                className="flex-1 px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-50"
              />
              <Pressable
                onPress={() => setPairs((prev) => prev.filter((x) => x.id !== p.id))}
                className="p-2"
              >
                <X size={16} color={colors.textMuted} />
              </Pressable>
            </View>
          ))}

          <Pressable
            onPress={() => void handleSaveMeta()}
            className="mt-2 min-h-[46px] justify-center rounded-xl bg-sky-600 dark:bg-sky-500 items-center"
          >
            <Text className="text-xs font-semibold text-white">Save Metadata to Telegram</Text>
          </Pressable>
        </View>

        <Pressable
          disabled={isHeld}
          onPress={() => setConfirmTrash(true)}
          className={`mb-3 min-h-[48px] justify-center rounded-2xl border flex-row items-center ${
            isHeld
              ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/50'
              : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40'
          }`}
        >
          <Trash2 size={16} color={isHeld ? colors.textMuted : colors.danger} />
          <Text
            className={`text-xs font-semibold ml-2 ${
              isHeld ? 'text-slate-400' : 'text-rose-700 dark:text-rose-300'
            }`}
          >
            {isHeld ? 'Release Temporary Hold to Delete' : 'Move Object to Trash'}
          </Text>
        </Pressable>

        <Pressable
          disabled={isHeld}
          onPress={() => setConfirmPurge(true)}
          className={`mb-8 min-h-[48px] justify-center rounded-2xl border flex-row items-center ${
            isHeld
              ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/50'
              : 'border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900'
          }`}
        >
          <Trash2 size={16} color={isHeld ? colors.textMuted : colors.danger} />
          <Text
            className={`text-xs font-semibold ml-2 ${
              isHeld ? 'text-slate-400' : 'text-rose-700 dark:text-rose-300'
            }`}
          >
            Purge Permanently from Telegram
          </Text>
        </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>

      <FolderPickerModal
        visible={moveModalOpen}
        title="Move File to Folder"
        folders={folders}
        excludeFolderId={file.folder_id}
        onSelect={async (targetFolderId) => {
          setMoveModalOpen(false);
          if (channel) {
            await batchMoveFiles(channel, [file.id], targetFolderId);
            setMetaStatus('Moved object to target folder.');
          }
        }}
        onClose={() => setMoveModalOpen(false)}
      />

      <RenameModal
        visible={renameModalOpen}
        title="Rename File"
        initialValue={file.file_name}
        onCancel={() => setRenameModalOpen(false)}
        onSubmit={async (newName) => {
          setRenameModalOpen(false);
          if (channel) {
            const ok = await renameFile(channel, file.id, newName);
            setMetaStatus(
              ok ? `Renamed to "${newName}".` : 'Failed to rename object.'
            );
          }
        }}
      />

      <ConfirmationModal
        visible={confirmTrash}
        title="Move to Trash?"
        message={`"${file.file_name}" will be moved to Trash. You can restore it anytime from Files › Trash.`}
        confirmLabel="Move to Trash"
        destructive
        onCancel={() => setConfirmTrash(false)}
        onConfirm={async () => {
          setConfirmTrash(false);
          if (!channel) return;
          const ok = await deleteFile(channel, file.id);
          if (ok) router.back();
        }}
      />

      <ConfirmationModal
        visible={confirmPurge}
        title="Purge Object Permanently?"
        message="This deletes the file message from your Telegram channel and removes it from your local index permanently."
        confirmLabel="Purge Forever"
        destructive
        onCancel={() => setConfirmPurge(false)}
        onConfirm={async () => {
          setConfirmPurge(false);
          await purgeFile(channel, file.id);
          router.back();
        }}
      />
    </SafeAreaView>
  );
}
