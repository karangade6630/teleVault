import React, { useState } from 'react';
import { View, Text, ScrollView, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Plus,
  RotateCcw,
  UploadCloud,
  X,
} from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { DisconnectedChannelBanner } from '../../components/common/DisconnectedChannelBanner';
import { LiveBackupSummary } from '../../components/uploads/LiveBackupSummary';
import { UploadProgressCard } from '../../components/uploads/UploadProgressCard';
import { EmptyState } from '../../components/common/EmptyState';
import { UploadSourceSheet } from '../../components/common/UploadSourceSheet';
import { FolderScannerModal } from '../../components/common/FolderScannerModal';
import { getPlatformBackgroundTransferNote } from '../../services/fileSystem/backgroundTransfers';
import { formatBytes } from '../../utils/formatters';
import {
  enqueuePickedAssets,
  pickDocumentAssets,
  pickVisualMediaAssets,
} from '../../utils/mediaPickers';
import { useAppTheme } from '../../theme/tokens';

export default function UploadsScreen() {
  const { colors } = useAppTheme();
  const { channel } = useAuthStore();
  const {
    transfers,
    accountLimits,
    uploadNotice,
    autoBackupConfig,
    autoBackupRunning,
    autoBackupStatus,
    folderBackupStats,
    failedBackupItems,
    cancelTransfer,
    dismissTransfer,
    clearCompletedTransfers,
    retryOrResumeTransfer,
    clearUploadNotice,
    queueAndUploadFile,
    updateAutoBackupSettings,
    runAutoBackupNow,
    retryFailedBackups,
    clearFailedBackups,
  } = useDriveStore();

  const [uploadSheetOpen, setUploadSheetOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const hasFinished = transfers.some(
    (t) => t.status === 'completed' || t.status === 'cancelled'
  );
  const displayStats =
    folderBackupStats.length > 0 ? folderBackupStats : autoBackupConfig.lastFolderStats || [];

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
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 24}
        className="flex-1"
      >
        <ScrollView
          className="flex-1 px-4 pt-4"
          contentContainerStyle={{ paddingBottom: 32 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          <DisconnectedChannelBanner />
          <View className="flex-row items-center justify-between">
          <View className="flex-1 mr-3">
            <Text className="text-2xl font-bold text-slate-900 dark:text-slate-50">
              Upload Manager
            </Text>
            <Text className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {accountLimits
                ? `Max file size: ${formatBytes(accountLimits.maxUploadBytes)} (${accountLimits.maxFileParts} parts)`
                : 'Dynamic Telegram account limits load upon connection.'}
            </Text>
          </View>
          {channel ? (
            <Pressable
              onPress={() => setUploadSheetOpen(true)}
              className="flex-row items-center px-3.5 min-h-[44px] rounded-xl bg-sky-600 dark:bg-sky-500"
            >
              <Plus size={16} color="#FFFFFF" />
              <Text className="text-xs font-semibold text-white ml-1.5">Queue</Text>
            </Pressable>
          ) : null}
        </View>

        {uploadNotice ? (
          <View className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-3.5 mt-4 flex-row items-center justify-between">
            <View className="flex-row items-center flex-1 mr-2">
              <CheckCircle2 size={16} color={colors.success} />
              <Text className="text-xs font-medium text-emerald-900 dark:text-emerald-200 ml-2 flex-1">
                {uploadNotice}
              </Text>
            </View>
            <Pressable onPress={clearUploadNotice} className="p-2">
              <X size={14} color={colors.success} />
            </Pressable>
          </View>
        ) : null}

        <LiveBackupSummary
          onRetryFailed={
            channel ? () => void retryFailedBackups(channel) : undefined
          }
        />

        <View className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 mt-4">
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center flex-1 mr-3">
              <View className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950 items-center justify-center mr-3">
                <Camera size={18} color={colors.primary} />
              </View>
              <View className="flex-1">
                <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Phone Folder Auto-Backup
                </Text>
                <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {autoBackupStatus
                    ? autoBackupStatus
                    : autoBackupConfig.selectedFolders && autoBackupConfig.selectedFolders.length > 0
                    ? `${autoBackupConfig.selectedFolders.length} folder(s) · ${autoBackupConfig.totalBackedUpCount} backed up`
                    : 'Tap Backup to scan & select phone folders'}
                </Text>
              </View>
            </View>
            {channel ? (
              <Pressable
                onPress={() => setScannerOpen(true)}
                disabled={autoBackupRunning}
                className="px-3.5 min-h-[42px] justify-center rounded-xl bg-sky-600 dark:bg-sky-500"
              >
                {autoBackupRunning ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text className="text-xs font-semibold text-white">Scan & Backup</Text>
                )}
              </Pressable>
            ) : null}
          </View>

          {displayStats.length > 0 ? (
            <View className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 gap-2">
              {displayStats.map((st) => (
                <View
                  key={`${st.kind}:${st.folderId}`}
                  className="bg-slate-50 dark:bg-slate-800/60 rounded-xl px-3 py-2 border border-slate-200/70 dark:border-slate-700/70"
                >
                  <View className="flex-row items-center justify-between">
                    <Text
                      numberOfLines={1}
                      className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex-1 mr-2"
                    >
                      {st.folderName}
                    </Text>
                    <View className="flex-row items-center gap-1.5">
                      <View className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/80">
                        <Text className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                          {st.uploadedCount} up
                        </Text>
                      </View>
                      {st.updatedCount && st.updatedCount > 0 ? (
                        <View className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/80">
                          <Text className="text-[10px] font-semibold text-sky-800 dark:text-sky-300">
                            {st.updatedCount} upd
                          </Text>
                        </View>
                      ) : null}
                      <View className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700">
                        <Text className="text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                          {st.skippedCount} skip
                        </Text>
                      </View>
                      {st.failedCount > 0 ? (
                        <View className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/80">
                          <Text className="text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                            {st.failedCount} fail
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                  {st.lastError ? (
                    <Text className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                      {st.lastError}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {failedBackupItems.length > 0 ? (
          <View className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-2xl p-3.5 mt-3">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center flex-1 mr-2">
                <AlertTriangle size={16} color={colors.danger} />
                <Text className="text-xs font-bold text-rose-900 dark:text-rose-200 ml-1.5">
                  {failedBackupItems.length} Failed Backup Item
                  {failedBackupItems.length === 1 ? '' : 's'}
                </Text>
              </View>
              <View className="flex-row items-center gap-2">
                <Pressable
                  onPress={() => void clearFailedBackups()}
                  disabled={autoBackupRunning}
                  className="px-2.5 min-h-[34px] justify-center rounded-lg border border-rose-300 dark:border-rose-700"
                >
                  <Text className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                    Clear
                  </Text>
                </Pressable>
                {channel ? (
                  <Pressable
                    onPress={() => void retryFailedBackups(channel)}
                    disabled={autoBackupRunning}
                    className="px-3 min-h-[34px] flex-row items-center justify-center rounded-lg bg-rose-600"
                  >
                    <RotateCcw size={13} color="#FFFFFF" />
                    <Text className="text-xs font-semibold text-white ml-1.5">
                      Retry Failed ({failedBackupItems.length})
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
            <View className="mt-2 gap-1">
              {failedBackupItems.slice(0, 3).map((item) => (
                <Text
                  key={item.dedupKey}
                  numberOfLines={2}
                  className="text-[11px] text-rose-800 dark:text-rose-300"
                >
                  • {item.fileName} ({item.folderName}): {item.errorReason}
                </Text>
              ))}
              {failedBackupItems.length > 3 ? (
                <Text className="text-[11px] text-rose-700 dark:text-rose-400">
                  +{failedBackupItems.length - 3} more failed item(s)
                </Text>
              ) : null}
            </View>
          </View>
        ) : null}

        <View className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 mt-3 mb-4">
          <Text className="text-xs text-slate-600 dark:text-slate-400 leading-4">
            {getPlatformBackgroundTransferNote()}
          </Text>
        </View>

        {hasFinished ? (
          <View className="flex-row justify-end mb-2">
            <Pressable onPress={() => void clearCompletedTransfers()} className="py-1.5 px-2">
              <Text className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                Clear Finished
              </Text>
            </Pressable>
          </View>
        ) : null}

        {transfers.length === 0 ? (
          <EmptyState
            icon={<UploadCloud size={22} color={colors.textSecondary} />}
            title="No Active Transfers"
            description="Queued, active, paused, and resumable chunked uploads appear here with persistent SQLite checkpoints."
          />
        ) : (
          transfers.map((tx) => (
            <UploadProgressCard
              key={tx.id}
              transfer={tx}
              onCancel={(item) => void cancelTransfer(item.id)}
              onRetry={(item) => channel && void retryOrResumeTransfer(channel, item.id)}
              onDismiss={(item) => void dismissTransfer(item.id)}
            />
          ))
        )}
      </ScrollView>

      <UploadSourceSheet
        visible={uploadSheetOpen}
        onPickDocuments={handlePickDocuments}
        onPickMedia={handlePickMedia}
        onClose={() => setUploadSheetOpen(false)}
      />

      <FolderScannerModal
        visible={scannerOpen}
        config={autoBackupConfig}
        running={autoBackupRunning}
        folderStats={displayStats}
        failedItems={failedBackupItems}
        onUpdateConfig={updateAutoBackupSettings}
        onStartBackup={async (selectedFolders) => {
          if (channel) {
            await runAutoBackupNow(channel, selectedFolders);
          }
        }}
        onRetryFailed={
          channel
            ? async () => {
                await retryFailedBackups(channel);
              }
            : undefined
        }
        onClose={() => setScannerOpen(false)}
      />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
