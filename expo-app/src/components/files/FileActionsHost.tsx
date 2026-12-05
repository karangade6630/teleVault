import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Download,
  Edit3,
  FolderInput,
  ImageDown,
  Info,
  Share2,
  Shield,
  ShieldOff,
  Trash2,
  ExternalLink,
  CheckSquare,
} from '../common/icons';
import { ActionSheet, type SheetAction } from '../common/ActionSheet';
import { FileInfoSheet } from './FileInfoSheet';
import { FolderPickerModal } from '../common/FolderPickerModal';
import { ConfirmationModal } from '../common/ConfirmationModal';
import { RenameModal } from '../common/RenameModal';
import { useDriveStore } from '../../stores/driveStore';
import { useAuthStore } from '../../stores/authStore';
import type { VaultFile } from '../../types/domain';
import { classifyMimeType, formatBytes } from '../../utils/formatters';
import { getCachedFilePath, getExistingCachedFileUri } from '../../services/cache/lruCache';
import {
  downloadFileFromChannel,
  saveLocalMediaToGallery,
  shareLocalFile,
} from '../../services/telegram/telegramDownload';

export type FileActionStage = 'menu' | 'edit' | 'info' | 'move' | 'rename' | 'delete' | null;

interface FileActionsHostProps {
  file: VaultFile | null;
  stage: FileActionStage;
  onStageChange: (stage: FileActionStage) => void;
  /** Called after the file was moved to Trash (viewer uses it to slide to the next photo). */
  onDeleted?: (file: VaultFile) => void;
  onOpen?: (file: VaultFile) => void;
  /** Adds a "Select" row (enters multi-select with this file ticked). */
  onSelect?: (file: VaultFile) => void;
  /** Downloaded copy of the file, when available. Enables instant Share / Save to gallery. */
  localUri?: string | null;
  onRedownload?: () => void;
}

// RN Modals on iOS dislike being swapped in the same frame; give the closing one time to finish.
const MODAL_SWAP_MS = 320;

/**
 * One place that owns every file action UI (3-dot menu, Edit menu, Details, Move, Delete) so the
 * list view, grid long-press and the gallery viewer all behave identically.
 */
export function FileActionsHost({
  file,
  stage,
  onStageChange,
  onDeleted,
  onOpen,
  onSelect,
  localUri,
  onRedownload,
}: FileActionsHostProps) {
  const router = useRouter();
  const channel = useAuthStore((s) => s.channel);
  const folders = useDriveStore((s) => s.folders);
  const deleteFile = useDriveStore((s) => s.deleteFile);
  const batchMoveFiles = useDriveStore((s) => s.batchMoveFiles);
  const renameFile = useDriveStore((s) => s.renameFile);
  const updateObjectMetadata = useDriveStore((s) => s.updateObjectMetadata);
  const [message, setMessage] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
    },
    []
  );

  const goTo = useCallback(
    (next: FileActionStage) => {
      onStageChange(null);
      timers.current.push(setTimeout(() => onStageChange(next), MODAL_SWAP_MS));
    },
    [onStageChange]
  );

  const close = useCallback(() => {
    setMessage(null);
    setBusyAction(false);
    onStageChange(null);
  }, [onStageChange]);

  const resolveLocalFileUri = useCallback(async (): Promise<string> => {
    if (!file) throw new Error('File unavailable.');
    if (localUri) return localUri;
    const cached = await getExistingCachedFileUri(file.id, file.file_name);
    if (cached) return cached;
    if (!channel || !file.telegram_message_id) {
      throw new Error('Connect your Telegram channel to download this file.');
    }
    const dest = await getCachedFilePath(file.id, file.file_name);
    await downloadFileFromChannel({
      channel,
      telegramMessageId: file.telegram_message_id,
      destinationUri: dest,
    });
    return dest;
  }, [channel, file, localUri]);

  if (!file) return null;

  const isHeld = Boolean(file.temporaryHold);
  const kind = classifyMimeType(file.mime_type, file.file_name);
  const isMedia = kind === 'image' || kind === 'video';
  const canFetchOrCached = Boolean(localUri) || Boolean(channel && file.telegram_message_id);

  const toggleHold = () => {
    if (!channel) return;
    void updateObjectMetadata(channel, file.id, { temporaryHold: !isHeld });
    close();
  };

  const handleShareAction = async () => {
    if (busyAction) return;
    setBusyAction(true);
    setMessage('Preparing file to share...');
    try {
      const uri = await resolveLocalFileUri();
      close();
      await shareLocalFile(uri, file.mime_type);
    } catch (err) {
      setMessage((err as { message?: string })?.message || 'Could not share file.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDownloadAction = async () => {
    if (busyAction) return;
    setBusyAction(true);
    setMessage('Downloading file...');
    try {
      const uri = await resolveLocalFileUri();
      if (isMedia) {
        await saveLocalMediaToGallery(uri);
        setMessage('Saved to your device gallery.');
      } else {
        close();
        await shareLocalFile(uri, file.mime_type);
      }
    } catch (err) {
      setMessage((err as { message?: string })?.message || 'Could not download file.');
    } finally {
      setBusyAction(false);
    }
  };

  const deleteAction: SheetAction = {
    key: 'delete',
    label: 'Move to Trash',
    Icon: Trash2,
    destructive: true,
    separated: true,
    disabled: isHeld,
    hint: isHeld ? 'Release Temporary Hold first' : undefined,
    onPress: () => goTo('delete'),
  };

  const menuActions: SheetAction[] = [
    ...(onOpen
      ? [{ key: 'open', label: 'Open & Preview', Icon: ExternalLink, onPress: () => { close(); onOpen(file); } }]
      : []),
    { key: 'info', label: 'Details & Info', Icon: Info, onPress: () => goTo('info') },
    { key: 'move', label: 'Move to…', Icon: FolderInput, onPress: () => goTo('move') },
    { key: 'rename', label: 'Rename', Icon: Edit3, onPress: () => goTo('rename') },
    {
      key: 'share',
      label: 'Share',
      Icon: Share2,
      disabled: !canFetchOrCached || busyAction,
      onPress: () => void handleShareAction(),
    },
    {
      key: 'download',
      label: isMedia ? 'Download to Gallery' : 'Download / Export',
      Icon: isMedia ? ImageDown : Download,
      disabled: !canFetchOrCached || busyAction,
      onPress: () => void handleDownloadAction(),
    },
    {
      key: 'hold',
      label: isHeld ? 'Release Temporary Hold' : 'Apply Temporary Hold',
      Icon: isHeld ? ShieldOff : Shield,
      onPress: toggleHold,
    },
    {
      key: 'edit-details',
      label: 'Edit details & metadata',
      Icon: Edit3,
      onPress: () => {
        close();
        router.push(`/files/${file.id}`);
      },
    },
    deleteAction,
  ];

  const editActions: SheetAction[] = [
    { key: 'move', label: 'Move to folder', Icon: FolderInput, onPress: () => goTo('move') },
    { key: 'rename', label: 'Rename', Icon: Edit3, onPress: () => goTo('rename') },
    {
      key: 'hold',
      label: isHeld ? 'Release Temporary Hold' : 'Apply Temporary Hold',
      Icon: isHeld ? ShieldOff : Shield,
      hint: isHeld ? 'This file is protected from deletion' : 'Protect this file from deletion',
      onPress: toggleHold,
    },
    {
      key: 'edit-details',
      label: 'Edit details & metadata',
      Icon: Edit3,
      onPress: () => {
        close();
        router.push(`/files/${file.id}`);
      },
    },
    ...(onSelect
      ? [
          {
            key: 'select',
            label: 'Select',
            Icon: CheckSquare,
            onPress: () => {
              close();
              onSelect(file);
            },
          } satisfies SheetAction,
        ]
      : []),
    {
      key: 'share',
      label: 'Share',
      Icon: Share2,
      disabled: !canFetchOrCached || busyAction,
      separated: true,
      onPress: () => void handleShareAction(),
    },
    {
      key: 'save',
      label: isMedia ? 'Save copy to device gallery' : 'Download / Export',
      Icon: isMedia ? ImageDown : Download,
      disabled: !canFetchOrCached || busyAction,
      onPress: () => void handleDownloadAction(),
    },
    ...(onRedownload
      ? [
          {
            key: 'redownload',
            label: 'Reload original from Telegram',
            Icon: Download,
            onPress: () => {
              close();
              onRedownload();
            },
          } satisfies SheetAction,
        ]
      : []),
    deleteAction,
  ];

  return (
    <>
      <ActionSheet
        visible={stage === 'menu' || stage === 'edit'}
        title={file.file_name}
        subtitle={`${formatBytes(file.file_size)} · ${file.mime_type}`}
        actions={stage === 'edit' ? editActions : menuActions}
        onClose={close}
      >
        {message ? (
          <MessageLine text={message} />
        ) : null}
      </ActionSheet>

      <FileInfoSheet visible={stage === 'info'} file={file} folders={folders} onClose={close} />

      <FolderPickerModal
        visible={stage === 'move'}
        title={`Move “${file.file_name}”`}
        folders={folders}
        excludeFolderId={file.folder_id}
        onSelect={async (targetFolderId) => {
          close();
          if (channel) await batchMoveFiles(channel, [file.id], targetFolderId);
        }}
        onClose={close}
      />

      <RenameModal
        visible={stage === 'rename'}
        title="Rename file"
        initialValue={file.file_name}
        onCancel={close}
        onSubmit={async (name) => {
          if (!channel) return close();
          const ok = await renameFile(channel, file.id, name);
          if (ok) close();
          else setMessage('Could not rename the file. Check your connection and try again.');
        }}
      />

      <ConfirmationModal
        visible={stage === 'delete'}
        title="Move to Trash?"
        message={`“${file.file_name}” will be moved to Trash in your Telegram channel. You can restore it from Files › Trash.`}
        confirmLabel="Move to Trash"
        destructive
        onCancel={close}
        onConfirm={async () => {
          close();
          if (!channel) return;
          const ok = await deleteFile(channel, file.id);
          if (ok) onDeleted?.(file);
        }}
      />
    </>
  );
}

function MessageLine({ text }: { text: string }) {
  return (
    <View className="px-6 py-3">
      <Text className="text-xs font-medium text-sky-700 dark:text-sky-400">{text}</Text>
    </View>
  );
}
