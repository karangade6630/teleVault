import React, { memo, useMemo } from 'react';
import { View, Text, Pressable } from 'react-native';
import { Image } from 'expo-image';
import { AlertTriangle, Clock, RotateCcw, UploadCloud } from '../common/icons';
import { useLiveBackupStore } from '../../stores/liveBackupStore';
import { useDriveStore } from '../../stores/driveStore';
import { useAuthStore } from '../../stores/authStore';
import { getFileVisual } from '../drive/fileVisuals';
import { formatBytes } from '../../utils/formatters';
import { useAppTheme } from '../../theme/tokens';

type PendingStatus = 'queued' | 'uploading' | 'failed';

interface PendingRow {
  key: string;
  fileName: string;
  size: number;
  mimeHint: string;
  previewUri: string | null;
  status: PendingStatus;
  progress: number;
  error: string | null;
  transferId?: string;
}

const MAX_VISIBLE = 30;

function mimeFromKind(kind: string): string {
  if (kind === 'photo') return 'image/jpeg';
  if (kind === 'video') return 'video/mp4';
  if (kind === 'audio') return 'audio/mpeg';
  return 'application/octet-stream';
}

/** Everything that is not on Telegram yet for a folder: backup items + manual uploads, merged. */
function usePendingRows(folderId: string | null): PendingRow[] {
  const liveItems = useLiveBackupStore((s) => s.items);
  const transfers = useDriveStore((s) => s.transfers);

  return useMemo(() => {
    const rows: PendingRow[] = [];

    for (const t of transfers) {
      if (folderId !== null && t.folderId !== folderId) continue;
      if (t.status === 'completed' || t.status === 'cancelled') continue;
      const kindOk = t.mimeType.startsWith('image/');
      rows.push({
        key: `tx:${t.id}`,
        fileName: t.fileName,
        size: t.fileSize,
        mimeHint: t.mimeType,
        previewUri: kindOk ? t.localUri : null,
        status: t.status === 'active' ? 'uploading' : t.status === 'failed' ? 'failed' : 'queued',
        progress: t.progress || 0,
        error: t.errorMessage,
        transferId: t.id,
      });
    }

    for (const it of liveItems) {
      if (folderId !== null && it.folderId !== folderId) continue;
      if (it.status === 'completed' || it.status === 'updated') continue;
      rows.push({
        key: `bk:${it.key}`,
        fileName: it.fileName,
        size: it.size,
        mimeHint: mimeFromKind(it.kind),
        previewUri: it.previewUri,
        status: it.status,
        progress: it.progress,
        error: it.error,
      });
    }

    // Uploading first, then pending, then failed.
    const order: Record<PendingStatus, number> = { uploading: 0, queued: 1, failed: 2 };
    return rows.sort((a, b) => order[a.status] - order[b.status]);
  }, [liveItems, transfers, folderId]);
}

function statusLabel(row: PendingRow): string {
  if (row.status === 'uploading') return `Uploading ${Math.round(row.progress)}%`;
  if (row.status === 'failed') return row.error ? `Failed · ${row.error}` : 'Failed';
  return 'Pending';
}

function PendingListRow({ row, onRetry }: { row: PendingRow; onRetry?: () => void }) {
  const { colors } = useAppTheme();
  const { Icon, color, tint } = getFileVisual(row.mimeHint, row.fileName);
  const pct = Math.max(0, Math.min(100, Math.round(row.progress)));

  return (
    <View className="flex-row items-center pl-4 pr-3 min-h-[64px]">
      {row.previewUri ? (
        <View className="w-12 h-12 rounded-lg mr-4 overflow-hidden bg-slate-100 dark:bg-slate-800">
          <Image
            source={{ uri: row.previewUri }}
            contentFit="cover"
            recyclingKey={row.key}
            style={{ width: '100%', height: '100%', opacity: row.status === 'queued' ? 0.5 : 0.85 }}
          />
        </View>
      ) : (
        <View
          className="w-12 h-12 rounded-lg items-center justify-center mr-4"
          style={{ backgroundColor: tint, opacity: row.status === 'queued' ? 0.6 : 1 }}
        >
          <Icon size={22} color={color} />
        </View>
      )}

      <View className="flex-1 mr-2">
        <Text numberOfLines={1} className="text-base text-slate-900 dark:text-slate-50">
          {row.fileName}
        </Text>
        <Text
          numberOfLines={1}
          className={`text-xs mt-0.5 ${
            row.status === 'failed'
              ? 'text-rose-700 dark:text-rose-400'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {formatBytes(row.size)} · {statusLabel(row)}
        </Text>
        {row.status === 'uploading' ? (
          <View className="h-1 mt-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <View className="h-full rounded-full bg-sky-600 dark:bg-sky-400" style={{ width: `${pct}%` }} />
          </View>
        ) : null}
      </View>

      {row.status === 'queued' ? <Clock size={18} color={colors.textMuted} /> : null}
      {row.status === 'uploading' ? <UploadCloud size={18} color={colors.primary} /> : null}
      {row.status === 'failed' ? (
        onRetry ? (
          <Pressable
            onPress={onRetry}
            accessibilityRole="button"
            accessibilityLabel="Retry upload"
            className="w-10 h-10 rounded-full items-center justify-center bg-sky-50 dark:bg-sky-950"
          >
            <RotateCcw size={16} color={colors.primary} />
          </Pressable>
        ) : (
          <AlertTriangle size={18} color={colors.danger} />
        )
      ) : null}
    </View>
  );
}

function PendingGridTile({ row, size, onRetry }: { row: PendingRow; size: number; onRetry?: () => void }) {
  const { Icon, color, tint } = getFileVisual(row.mimeHint, row.fileName);
  const pct = Math.max(0, Math.min(100, Math.round(row.progress)));

  return (
    <View style={{ width: size, height: size, padding: 2 }}>
      <View
        className="flex-1 rounded-lg overflow-hidden items-center justify-center"
        style={{ backgroundColor: row.previewUri ? '#1f2937' : tint }}
      >
        {row.previewUri ? (
          <Image
            source={{ uri: row.previewUri }}
            contentFit="cover"
            recyclingKey={row.key}
            style={{ width: '100%', height: '100%', opacity: row.status === 'queued' ? 0.45 : 0.75 }}
          />
        ) : (
          <Icon size={Math.round(size * 0.3)} color={color} />
        )}

        <View className="absolute inset-0 items-center justify-center">
          {row.status === 'uploading' ? (
            <View className="px-2 py-1 rounded-full bg-black/65">
              <Text className="text-[11px] font-semibold text-white">{pct}%</Text>
            </View>
          ) : row.status === 'queued' ? (
            <View className="w-7 h-7 rounded-full bg-black/55 items-center justify-center">
              <Clock size={14} color="#FFFFFF" />
            </View>
          ) : (
            <Pressable
              onPress={onRetry}
              disabled={!onRetry}
              className="w-9 h-9 rounded-full bg-rose-600 items-center justify-center"
            >
              {onRetry ? <RotateCcw size={16} color="#FFFFFF" /> : <AlertTriangle size={16} color="#FFFFFF" />}
            </Pressable>
          )}
        </View>

        {row.status === 'uploading' ? (
          <View className="absolute bottom-0 left-0 right-0 h-1 bg-black/40">
            <View className="h-full bg-sky-400" style={{ width: `${pct}%` }} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

interface PendingSectionProps {
  /** null = everything that is uploading (used on the Files tab); otherwise just that folder. */
  folderId: string | null;
  mode: 'list' | 'grid';
  /** Tile size in grid mode. */
  tileSize?: number;
}

/**
 * "Uploading…" block shown above the files. Subscribes to the live stores itself, so progress ticks
 * only re-render THIS block, never the (large) file list below it.
 */
function PendingSectionBase({ folderId, mode, tileSize = 110 }: PendingSectionProps) {
  const rows = usePendingRows(folderId);
  const channel = useAuthStore((s) => s.channel);
  const retryOrResumeTransfer = useDriveStore((s) => s.retryOrResumeTransfer);

  if (rows.length === 0) return null;

  const uploading = rows.filter((r) => r.status === 'uploading').length;
  const waiting = rows.filter((r) => r.status === 'queued').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const visible = rows.slice(0, MAX_VISIBLE);
  const hidden = rows.length - visible.length;

  const parts: string[] = [];
  if (uploading) parts.push(`${uploading} uploading`);
  if (waiting) parts.push(`${waiting} waiting`);
  if (failed) parts.push(`${failed} failed`);

  const retryFor = (row: PendingRow) =>
    row.transferId && channel ? () => void retryOrResumeTransfer(channel, row.transferId as string) : undefined;

  return (
    <View className="mb-3">
      <View className="flex-row items-center px-4 mb-1">
        <UploadCloud size={16} color="#0B57D0" />
        <Text className="text-sm font-medium text-slate-700 dark:text-slate-300 ml-2">
          Not uploaded yet · {parts.join(' · ')}
        </Text>
      </View>

      {mode === 'list' ? (
        visible.map((row) => <PendingListRow key={row.key} row={row} onRetry={retryFor(row)} />)
      ) : (
        <View className="flex-row flex-wrap px-1.5">
          {visible.map((row) => (
            <PendingGridTile key={row.key} row={row} size={tileSize} onRetry={retryFor(row)} />
          ))}
        </View>
      )}

      {hidden > 0 ? (
        <Text className="px-4 pt-1 text-xs text-slate-500 dark:text-slate-400">
          + {hidden} more in the queue (see Transfers)
        </Text>
      ) : null}
    </View>
  );
}

export const PendingSection = memo(PendingSectionBase);
