import React from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { RefreshCw, Database } from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { AppHeader } from '../../components/common/AppHeader';
import { useAppTheme } from '../../theme/tokens';

export default function SyncStatusScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { channel } = useAuthStore();
  const {
    folders,
    files,
    trashedFiles,
    syncing,
    lastSyncedMessageId,
    channelPts,
    lastSyncAt,
    syncNotice,
    syncWithChannel,
  } = useDriveStore();

  const directCount = files.filter((f) => f.sourceType === 'telegram_direct').length;

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314]"
    >
      <AppHeader title="Storage & Sync Status" onBack={() => router.back()} />
      <ScrollView className="flex-1 px-4 pt-5" contentContainerStyle={{ paddingBottom: 32 }}>
        {syncNotice ? (
          <View className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-3.5 mb-4">
            <Text className="text-xs font-medium text-emerald-900 dark:text-emerald-200">
              {syncNotice}
            </Text>
          </View>
        ) : null}

        <View className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 mb-3">
          <Text className="text-xs text-slate-500 dark:text-slate-400">
            Incremental Cursor & Channel PTS
          </Text>
          <Text className="text-2xl font-bold font-mono text-slate-900 dark:text-slate-50 mt-1">
            #{lastSyncedMessageId} · PTS {channelPts}
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Last sync: {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : 'Never'}
          </Text>
        </View>

        <View className="flex-row gap-3 mb-4">
          <View className="flex-1 bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800">
            <Text className="text-xs text-slate-500 dark:text-slate-400">Indexed Objects</Text>
            <Text className="text-xl font-bold font-mono text-slate-900 dark:text-slate-50 mt-1">
              {folders.length} / {files.length}
            </Text>
            <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Folders / Files ({directCount} direct TG)
            </Text>
          </View>
          <View className="flex-1 bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800">
            <Text className="text-xs text-slate-500 dark:text-slate-400">Trash Queue</Text>
            <Text className="text-xl font-bold font-mono text-slate-900 dark:text-slate-50 mt-1">
              {trashedFiles.length}
            </Text>
            <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Awaiting restore or purge
            </Text>
          </View>
        </View>

        <View className="gap-3">
          <Pressable
            onPress={() => channel && void syncWithChannel(channel, false)}
            disabled={syncing || !channel}
            className="min-h-[52px] rounded-2xl bg-sky-600 dark:bg-sky-500 flex-row items-center justify-center"
          >
            <RefreshCw size={16} color="#FFFFFF" />
            <Text className="text-sm font-semibold text-white ml-2">
              {syncing ? 'Synchronizing...' : 'Run Incremental Sync'}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => channel && void syncWithChannel(channel, true)}
            disabled={syncing || !channel}
            className="min-h-[52px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex-row items-center justify-center"
          >
            <Database size={16} color={colors.textPrimary} />
            <Text className="text-sm font-medium text-slate-800 dark:text-slate-100 ml-2">
              Rebuild Local SQLite Index (Full Sync)
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
