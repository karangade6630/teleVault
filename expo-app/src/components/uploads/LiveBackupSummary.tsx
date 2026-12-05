import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useLiveBackupStore } from '../../stores/liveBackupStore';
import { useAppTheme } from '../../theme/tokens';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  RefreshCw,
  RotateCcw,
  UploadCloud,
  X,
} from '../common/icons';

interface LiveBackupSummaryProps {
  onRetryFailed?: () => void;
}

/** Realtime overall progress & expandable per-file breakdown for active/recent uploads & backups. */
export function LiveBackupSummary({ onRetryFailed }: LiveBackupSummaryProps) {
  const { colors } = useAppTheme();
  const [expanded, setExpanded] = useState(false);

  const running = useLiveBackupStore((s) => s.running);
  const batchLabel = useLiveBackupStore((s) => s.batchLabel);
  const total = useLiveBackupStore((s) => s.total);
  const done = useLiveBackupStore((s) => s.doneCount);
  const updated = useLiveBackupStore((s) => s.updatedCount);
  const failed = useLiveBackupStore((s) => s.failedCount);
  const items = useLiveBackupStore((s) => s.items);
  const pace = useLiveBackupStore((s) => s.paceLabel);
  const clearSummary = useLiveBackupStore((s) => s.clearSummary);

  if (total === 0) return null;

  const uploadingCount = items.filter((i) => i.status === 'uploading').length;
  const pendingCount = items.filter((i) => i.status === 'queued').length;
  const pct = total > 0 ? Math.min(100, Math.round(((done + failed) / total) * 100)) : 0;

  return (
    <View className="bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 rounded-2xl p-4 mt-4">
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center flex-1 mr-2">
          {running ? (
            <UploadCloud size={18} color={colors.primary} />
          ) : failed > 0 ? (
            <AlertTriangle size={18} color={colors.danger} />
          ) : (
            <CheckCircle2 size={18} color={colors.success} />
          )}
          <Text numberOfLines={1} className="text-sm font-semibold text-sky-900 dark:text-sky-100 ml-2 flex-1">
            {running
              ? `${batchLabel} · ${done} of ${total}`
              : `${batchLabel} Complete · ${done}/${total}`}
          </Text>
        </View>
        <View className="flex-row items-center gap-2">
          <Text className="text-xs font-semibold text-sky-800 dark:text-sky-200">{pct}%</Text>
          {!running ? (
            <Pressable
              onPress={clearSummary}
              accessibilityLabel="Dismiss summary"
              className="p-1"
            >
              <X size={15} color={colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <View className="h-1.5 rounded-full bg-sky-100 dark:bg-sky-900 overflow-hidden mt-3">
        <View className="h-full rounded-full bg-sky-600 dark:bg-sky-400" style={{ width: `${pct}%` }} />
      </View>

      <View className="flex-row flex-wrap items-center gap-1.5 mt-2.5">
        <View className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/80">
          <Text className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
            Total {total}
          </Text>
        </View>
        <View className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70">
          <Text className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
            Uploaded {done}
          </Text>
        </View>
        {updated > 0 ? (
          <View className="px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-900/80">
            <Text className="text-[11px] font-medium text-sky-800 dark:text-sky-300">
              Updated {updated}
            </Text>
          </View>
        ) : null}
        {uploadingCount > 0 ? (
          <View className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70">
            <Text className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
              Uploading {uploadingCount}
            </Text>
          </View>
        ) : null}
        {pendingCount > 0 ? (
          <View className="px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-800">
            <Text className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
              Pending {pendingCount}
            </Text>
          </View>
        ) : null}
        {failed > 0 ? (
          <View className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/70">
            <Text className="text-[11px] font-medium text-rose-800 dark:text-rose-300">
              Failed {failed}
            </Text>
          </View>
        ) : null}
      </View>

      {pace ? (
        <Text className="text-[11px] text-sky-800/80 dark:text-sky-200/80 mt-1.5">{pace}</Text>
      ) : null}

      <View className="flex-row items-center justify-between mt-3 pt-2.5 border-t border-sky-200/70 dark:border-sky-800/70">
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          accessibilityRole="button"
          className="flex-row items-center py-1"
        >
          <ChevronRight
            size={14}
            color={colors.primary}
            style={{ transform: [{ rotate: expanded ? '90deg' : '0deg' }] }}
          />
          <Text className="text-xs font-semibold text-sky-800 dark:text-sky-300 ml-1">
            {expanded ? 'Hide file statuses' : `Inspect ${items.length} file(s)`}
          </Text>
        </Pressable>

        {failed > 0 && onRetryFailed && !running ? (
          <Pressable
            onPress={onRetryFailed}
            className="flex-row items-center px-2.5 py-1 rounded-lg bg-rose-600"
          >
            <RotateCcw size={12} color="#FFFFFF" />
            <Text className="text-[11px] font-semibold text-white ml-1">Retry Failed</Text>
          </Pressable>
        ) : null}
      </View>

      {expanded && items.length > 0 ? (
        <View className="mt-2 gap-1.5">
          {items.slice(0, 25).map((item) => (
            <View
              key={item.key}
              className="flex-row items-center justify-between bg-white/80 dark:bg-slate-900/80 px-2.5 py-1.5 rounded-lg"
            >
              <View className="flex-row items-center flex-1 mr-2">
                {item.status === 'uploading' ? (
                  <UploadCloud size={13} color={colors.primary} />
                ) : item.status === 'updated' ? (
                  <RefreshCw size={13} color={colors.primary} />
                ) : item.status === 'completed' ? (
                  <CheckCircle2 size={13} color={colors.success} />
                ) : item.status === 'failed' ? (
                  <AlertTriangle size={13} color={colors.danger} />
                ) : (
                  <Clock size={13} color={colors.textMuted} />
                )}
                <Text
                  numberOfLines={1}
                  className="text-xs text-slate-800 dark:text-slate-100 ml-2 flex-1"
                >
                  {item.fileName}
                </Text>
              </View>
              <Text
                className={`text-[11px] font-semibold ${
                  item.status === 'failed'
                    ? 'text-rose-700 dark:text-rose-300'
                    : item.status === 'updated'
                    ? 'text-sky-700 dark:text-sky-300'
                    : item.status === 'completed'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {item.status === 'uploading'
                  ? `${Math.round(item.progress)}%`
                  : item.status === 'updated'
                  ? 'Updated'
                  : item.status === 'completed'
                  ? 'Uploaded'
                  : item.status === 'failed'
                  ? 'Failed'
                  : 'Pending'}
              </Text>
            </View>
          ))}
          {items.length > 25 ? (
            <Text className="text-[11px] text-slate-600 dark:text-slate-400 px-1">
              +{items.length - 25} more item(s) in batch
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
