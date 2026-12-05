import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { X, RotateCcw, CheckCircle2 } from '../common/icons';
import type { TransferJob } from '../../types/domain';
import { formatBytes, formatSpeed } from '../../utils/formatters';
import { useAppTheme } from '../../theme/tokens';

interface UploadProgressCardProps {
  transfer: TransferJob;
  onCancel?: (transfer: TransferJob) => void;
  onRetry?: (transfer: TransferJob) => void;
  onDismiss?: (transfer: TransferJob) => void;
}

export function UploadProgressCard({
  transfer,
  onCancel,
  onRetry,
  onDismiss,
}: UploadProgressCardProps) {
  const { colors } = useAppTheme();
  const pct = Math.min(100, Math.max(0, Math.round(transfer.progress || 0)));
  const isResumable =
    transfer.status === 'failed' ||
    transfer.status === 'cancelled' ||
    transfer.status === 'paused';
  const checkpointInfo = transfer.checkpoint
    ? `Part ${transfer.checkpoint.partCompleted}/${transfer.checkpoint.totalParts}`
    : null;

  return (
    <View className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 mb-3">
      <View className="flex-row items-center justify-between">
        <View className="flex-1 mr-3">
          <Text
            numberOfLines={1}
            className="text-sm font-semibold text-slate-900 dark:text-slate-50"
          >
            {transfer.fileName}
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {formatBytes(transfer.fileSize)} · {pct}% · {transfer.status}
            {transfer.status === 'active' && transfer.speedBytesPerSec > 0
              ? ` · ${formatSpeed(transfer.speedBytesPerSec)}`
              : ''}
            {checkpointInfo && transfer.status !== 'completed' ? ` · ${checkpointInfo}` : ''}
          </Text>
        </View>

        <View className="flex-row items-center gap-2">
          {transfer.status === 'completed' ? (
            <View className="w-11 h-11 items-center justify-center">
              <CheckCircle2 size={20} color={colors.success} />
            </View>
          ) : null}

          {transfer.status === 'active' && onCancel ? (
            <Pressable
              onPress={() => onCancel(transfer)}
              accessibilityRole="button"
              accessibilityLabel="Cancel upload"
              className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 items-center justify-center"
            >
              <X size={16} color={colors.textPrimary} />
            </Pressable>
          ) : null}

          {isResumable && onRetry ? (
            <Pressable
              onPress={() => onRetry(transfer)}
              accessibilityRole="button"
              accessibilityLabel="Resume upload"
              className="w-11 h-11 rounded-xl bg-sky-50 dark:bg-sky-950 items-center justify-center"
            >
              <RotateCcw size={16} color={colors.primary} />
            </Pressable>
          ) : null}

          {(isResumable || transfer.status === 'completed') && onDismiss ? (
            <Pressable
              onPress={() => onDismiss(transfer)}
              accessibilityRole="button"
              accessibilityLabel="Dismiss transfer"
              className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 items-center justify-center"
            >
              <X size={16} color={colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <View className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden mt-3">
        <View
          className={`h-full rounded-full ${
            transfer.status === 'completed'
              ? 'bg-emerald-500'
              : transfer.status === 'failed'
                ? 'bg-rose-500'
                : 'bg-sky-600 dark:bg-sky-400'
          }`}
          style={{ width: `${pct}%` }}
        />
      </View>

      {transfer.errorMessage ? (
        <Text className="text-xs text-rose-700 dark:text-rose-400 mt-2">
          {transfer.errorMessage}
        </Text>
      ) : null}
    </View>
  );
}
