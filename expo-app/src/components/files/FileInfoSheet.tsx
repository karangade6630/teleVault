import React from 'react';
import { Text, View } from 'react-native';
import { ActionSheet } from '../common/ActionSheet';
import type { VaultFile, VaultFolder } from '../../types/domain';
import { buildFolderPathMap, classifyMimeType, formatBytes } from '../../utils/formatters';

interface FileInfoSheetProps {
  visible: boolean;
  file: VaultFile | null;
  folders: VaultFolder[];
  onClose: () => void;
}

function formatFullDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View className="px-6 py-2.5">
      <Text className="text-xs text-slate-500 dark:text-slate-400">{label}</Text>
      <Text
        selectable
        className={`text-sm mt-0.5 text-slate-900 dark:text-slate-50 ${mono ? 'font-mono' : ''}`}
      >
        {value}
      </Text>
    </View>
  );
}

/** The "(i)" panel: every detail about the file in one place. */
export function FileInfoSheet({ visible, file, folders, onClose }: FileInfoSheetProps) {
  if (!file) return null;
  const pathMap = buildFolderPathMap(folders);
  const location = file.folder_id === 'root' ? 'My Cloud' : pathMap.get(file.folder_id) || 'My Cloud';
  const kind = classifyMimeType(file.mime_type, file.file_name);
  const kindLabel = kind === 'image' ? 'Photo' : kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'Document';
  const meta = Object.entries(file.customMetadata || {});

  return (
    <ActionSheet visible={visible} title="Details" subtitle={file.file_name} onClose={onClose} maxHeightPercent={85}>
      <Row label="Name" value={file.file_name} />
      <Row label="Type" value={`${kindLabel} · ${file.mime_type || 'unknown'}`} />
      <Row
        label="Size"
        value={`${formatBytes(file.file_size)} (${Number(file.file_size || 0).toLocaleString()} bytes)`}
      />
      <Row label="Location" value={location} />
      <Row label="Uploaded" value={formatFullDate(file.uploaded_at)} />
      <Row label="Modified" value={formatFullDate(file.updated_at)} />
      <Row
        label="Source"
        value={file.sourceType === 'telegram_direct' ? 'Sent directly in Telegram' : 'Uploaded from TeleVault'}
      />
      <Row label="Temporary hold" value={file.temporaryHold ? 'On — protected from deletion' : 'Off'} />
      <Row label="Telegram message" value={`#${file.telegram_message_id}`} mono />
      <Row label="Checksum (SHA-256)" value={String(file.checksum || '—')} mono />
      {file.cacheControl ? <Row label="Cache-Control" value={file.cacheControl} mono /> : null}
      {meta.length > 0 ? (
        <View className="pb-2">
          <Text className="px-6 pt-2 text-xs text-slate-500 dark:text-slate-400">Custom metadata</Text>
          {meta.map(([k, v]) => (
            <Row key={k} label={k} value={v} />
          ))}
        </View>
      ) : null}
    </ActionSheet>
  );
}
