import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  Switch,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  Sun,
  Moon,
  Smartphone,
  Trash2,
  ChevronRight,
  Camera,
  HardDrive,
  BatteryCharging,
  ExternalLink,
} from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { useViewStore } from '../../stores/viewStore';
import { DisconnectedChannelBanner } from '../../components/common/DisconnectedChannelBanner';
import { ConfirmationModal } from '../../components/common/ConfirmationModal';
import { FolderPickerModal } from '../../components/common/FolderPickerModal';
import { FolderScannerModal } from '../../components/common/FolderScannerModal';
import {
  getPlatformBackgroundGuidance,
  openDeviceBackgroundSettings,
} from '../../services/fileSystem/powerThermalService';
import { formatBytes } from '../../utils/formatters';
import { useAppTheme } from '../../theme/tokens';
import type { ThemeMode } from '../../types/domain';

export default function SettingsScreen() {
  const router = useRouter();
  const { themeMode, setThemeMode, colors } = useAppTheme();
  const { user, channel, logout } = useAuthStore();
  const {
    files,
    folders,
    localMetadataLimit,
    lifecycleRules,
    cacheStats,
    autoBackupConfig,
    autoBackupRunning,
    autoBackupStatus,
    syncNotice,
    setLocalMetadataLimit,
    addLifecycleRule,
    toggleLifecycleRule,
    deleteLifecycleRule,
    applyLifecycleRulesNow,
    updateAutoBackupSettings,
    runAutoBackupNow,
    clearCache,
  } = useDriveStore();

  const dateGroupingSource = useViewStore((s) => s.dateGroupingSource);
  const setDateGroupingSource = useViewStore((s) => s.setDateGroupingSource);

  const [confirmLogout, setConfirmLogout] = useState(false);
  const [limitInput, setLimitInput] = useState(String(localMetadataLimit));
  const [scannerOpen, setScannerOpen] = useState(false);
  const [ruleDays, setRuleDays] = useState('30');
  const [ruleFolderId, setRuleFolderId] = useState('all');
  const [ruleFolderName, setRuleFolderName] = useState('All Bucket Prefixes');
  const [rulePickerOpen, setRulePickerOpen] = useState(false);

  useEffect(() => {
    setLimitInput(String(localMetadataLimit));
  }, [localMetadataLimit]);

  const handleSaveLimit = async () => {
    const parsed = Number.parseInt(limitInput, 10);
    if (!Number.isFinite(parsed)) return;
    await setLocalMetadataLimit(parsed);
  };

  const themeOptions: { mode: ThemeMode; label: string; icon: typeof Sun }[] = [
    { mode: 'system', label: 'System', icon: Smartphone },
    { mode: 'light', label: 'Light', icon: Sun },
    { mode: 'dark', label: 'Dark', icon: Moon },
  ];

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50 dark:bg-[#131314]">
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
        <DisconnectedChannelBanner />
        <Text className="text-2xl font-bold text-slate-900 dark:text-slate-50 mb-4">
          Settings
        </Text>

        {syncNotice ? (
          <View className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-3.5 mb-4">
            <Text className="text-xs font-medium text-emerald-900 dark:text-emerald-200">
              {syncNotice}
            </Text>
          </View>
        ) : null}

        <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 mb-4">
          <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            {user?.firstName || 'Telegram Account'} {user?.username ? `(@${user.username})` : ''}
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Channel: {channel?.title || 'Not configured'} · Session stored in SecureStore
          </Text>
        </View>

        <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 mb-4">
          <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50 mb-3">
            Month-Year Date Grouping Source
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Choose whether file sections (e.g. December 2026) group by Photo Click Date (EXIF) or Upload Date.
          </Text>
          <View className="flex-row gap-2">
            {[
              ['photo_date', 'Photo Click Date (Default)'],
              ['upload_date', 'Upload Date'],
            ].map(([sourceKey, label]) => {
              const active = dateGroupingSource === sourceKey;
              return (
                <Pressable
                  key={sourceKey}
                  onPress={() => setDateGroupingSource(sourceKey as any)}
                  className={`flex-1 min-h-[44px] px-3 items-center justify-center rounded-xl border ${
                    active
                      ? 'bg-sky-50 dark:bg-sky-950 border-sky-600 dark:border-sky-400'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold text-center ${
                      active
                        ? 'text-sky-700 dark:text-sky-300'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 mb-4">
          <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50 mb-3">
            Appearance
          </Text>
          <View className="flex-row gap-2">
            {themeOptions.map((opt) => {
              const Icon = opt.icon;
              const active = themeMode === opt.mode;
              return (
                <Pressable
                  key={opt.mode}
                  onPress={() => void setThemeMode(opt.mode)}
                  className={`flex-1 flex-row items-center justify-center min-h-[44px] rounded-xl border ${
                    active
                      ? 'bg-sky-50 dark:bg-sky-950 border-sky-600 dark:border-sky-400'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Icon
                    size={15}
                    color={active ? colors.primary : colors.textSecondary}
                  />
                  <Text
                    className={`text-xs font-semibold ml-1.5 ${
                      active
                        ? 'text-sky-700 dark:text-sky-300'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 mb-4">
          <View className="flex-row items-center mb-2">
            <Camera size={16} color={colors.primary} />
            <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50 ml-2">
              Device Auto-Backup & Sync Folders
            </Text>
          </View>
          <Text className="text-xs text-slate-500 dark:text-slate-400 leading-4 mb-3">
            Select specific device folders and media types to automatically sync to your private Telegram channel.
          </Text>

          <View className="flex-row items-center justify-between py-2 border-t border-slate-100 dark:border-slate-800">
            <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Enable Background Auto-Backup
            </Text>
            <Switch
              value={autoBackupConfig.enabled}
              onValueChange={(val) => void updateAutoBackupSettings({ enabled: val })}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          <View className="flex-row items-center justify-between py-2 border-t border-slate-100 dark:border-slate-800">
            <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Photos
            </Text>
            <Switch
              value={autoBackupConfig.includePhotos !== false}
              onValueChange={(val) => void updateAutoBackupSettings({ includePhotos: val })}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          <View className="flex-row items-center justify-between py-2 border-t border-slate-100 dark:border-slate-800">
            <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Videos
            </Text>
            <Switch
              value={autoBackupConfig.includeVideos}
              onValueChange={(val) => void updateAutoBackupSettings({ includeVideos: val })}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          <View className="flex-row items-center justify-between py-2 border-t border-slate-100 dark:border-slate-800">
            <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Documents & PDFs
            </Text>
            <Switch
              value={autoBackupConfig.includeDocuments}
              onValueChange={(val) => void updateAutoBackupSettings({ includeDocuments: val })}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          <View className="flex-row items-center justify-between py-2 border-t border-slate-100 dark:border-slate-800">
            <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Audio & Music
            </Text>
            <Switch
              value={autoBackupConfig.includeAudio}
              onValueChange={(val) => void updateAutoBackupSettings({ includeAudio: val })}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          <View className="flex-row items-center justify-between py-2 border-t border-slate-100 dark:border-slate-800">
            <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Wi-Fi Only Transfers
            </Text>
            <Switch
              value={autoBackupConfig.wifiOnly}
              onValueChange={(val) => void updateAutoBackupSettings({ wifiOnly: val })}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          <View className="flex-row items-center justify-between py-2 border-t border-slate-100 dark:border-slate-800">
            <View className="flex-1 mr-3">
              <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Protect Battery & Prevent Overheating
              </Text>
              <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                Pause on Low Power Mode or &lt;15% battery and pace uploads cleanly
              </Text>
            </View>
            <Switch
              value={autoBackupConfig.pauseOnLowBattery !== false}
              onValueChange={(val) => void updateAutoBackupSettings({ pauseOnLowBattery: val })}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          {autoBackupConfig.enabled ? (
            <View className="flex-row gap-2 py-2 border-t border-slate-100 dark:border-slate-800">
              {[6, 12, 24].map((hours) => {
                const active = (autoBackupConfig.syncIntervalHours ?? 6) === hours;
                return (
                  <Pressable
                    key={hours}
                    onPress={() => void updateAutoBackupSettings({ syncIntervalHours: hours })}
                    className={`flex-1 min-h-[38px] items-center justify-center rounded-xl border ${
                      active
                        ? 'bg-sky-50 dark:bg-sky-950 border-sky-600 dark:border-sky-400'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        active
                          ? 'text-sky-700 dark:text-sky-300'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Every {hours}h
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <View className="py-2.5 border-t border-slate-100 dark:border-slate-800">
            <Text className="text-xs font-medium text-slate-700 dark:text-slate-300">
              {autoBackupConfig.selectedFolders && autoBackupConfig.selectedFolders.length > 0
                ? `Selected (${autoBackupConfig.selectedFolders.length}): ${autoBackupConfig.selectedFolders
                    .map((f) => f.name)
                    .join(', ')}`
                : 'No phone folders selected yet. Tap below to scan & choose folders.'}
            </Text>
            {autoBackupStatus ? (
              <Text className="text-xs font-medium text-sky-600 dark:text-sky-400 mt-1">
                {autoBackupStatus}
              </Text>
            ) : null}
            {autoBackupConfig.lastBackgroundOutcome ? (
              <Text className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Last background run: {autoBackupConfig.lastBackgroundOutcome}
              </Text>
            ) : null}
          </View>

          {channel ? (
            <Pressable
              onPress={() => setScannerOpen(true)}
              disabled={autoBackupRunning}
              className="mt-2 min-h-[46px] justify-center rounded-xl bg-sky-600 dark:bg-sky-500 items-center px-4"
            >
              <Text className="text-xs font-semibold text-white">
                {autoBackupRunning
                  ? 'Backing Up Selected Folders...'
                  : `Scan & Backup Folders (${autoBackupConfig.totalBackedUpCount} backed up)`}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {(() => {
          const guidance = getPlatformBackgroundGuidance();
          return (
            <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 mb-4">
              <View className="flex-row items-center justify-between mb-1.5">
                <View className="flex-row items-center flex-1 mr-2">
                  <BatteryCharging size={16} color={colors.primary} />
                  <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50 ml-2">
                    {guidance.title}
                  </Text>
                </View>
                <View
                  className={`px-2.5 py-0.5 rounded-full ${
                    guidance.tone === 'warning'
                      ? 'bg-amber-100 dark:bg-amber-950'
                      : 'bg-sky-100 dark:bg-sky-950'
                  }`}
                >
                  <Text
                    className={`text-[10px] font-semibold ${
                      guidance.tone === 'warning'
                        ? 'text-amber-800 dark:text-amber-300'
                        : 'text-sky-700 dark:text-sky-300'
                    }`}
                  >
                    {guidance.badgeText}
                  </Text>
                </View>
              </View>
              <Text className="text-xs text-slate-500 dark:text-slate-400 leading-4 mb-3">
                {guidance.instructions}
              </Text>
              <Pressable
                onPress={() => void openDeviceBackgroundSettings()}
                className="min-h-[44px] flex-row items-center justify-center rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/60 px-4"
              >
                <ExternalLink size={14} color={colors.primary} />
                <Text className="text-xs font-semibold text-sky-700 dark:text-sky-300 ml-1.5">
                  {guidance.buttonLabel}
                </Text>
              </Pressable>
            </View>
          );
        })()}

        <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 mb-4">
          <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Local SQLite Metadata Retention
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-4">
            {files.length} active file records saved · limit {localMetadataLimit}. Extra files fetched via Load More are pruned automatically after inactivity or app background.
          </Text>
          <View className="flex-row items-center gap-2 mt-3">
            <TextInput
              value={limitInput}
              onChangeText={setLimitInput}
              keyboardType="number-pad"
              className="flex-1 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-50"
            />
            <Pressable
              onPress={() => void handleSaveLimit()}
              className="px-4 min-h-[44px] rounded-xl bg-sky-600 dark:bg-sky-500 justify-center"
            >
              <Text className="text-xs font-semibold text-white">Save Limit</Text>
            </Pressable>
          </View>
        </View>

        <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 mb-4">
          <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Object Lifecycle Rules
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Auto-move non-held objects older than N days to Trash ({lifecycleRules.length} configured).
          </Text>

          <Pressable
            onPress={() => setRulePickerOpen(true)}
            className="mt-3 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex-row items-center justify-between"
          >
            <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Target: {ruleFolderName}
            </Text>
            <ChevronRight size={15} color={colors.textMuted} />
          </Pressable>

          <View className="flex-row items-center gap-2 mt-2.5">
            <TextInput
              value={ruleDays}
              onChangeText={setRuleDays}
              keyboardType="number-pad"
              placeholder="Days"
              placeholderTextColor={colors.textMuted}
              className="w-24 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-50"
            />
            <Pressable
              onPress={() => void addLifecycleRule(ruleFolderId, ruleFolderName, Number(ruleDays))}
              className="px-4 min-h-[44px] rounded-xl bg-sky-600 dark:bg-sky-500 justify-center"
            >
              <Text className="text-xs font-semibold text-white">Add Rule</Text>
            </Pressable>
            <Pressable
              onPress={() => channel && void applyLifecycleRulesNow(channel)}
              disabled={lifecycleRules.length === 0 || !channel}
              className="px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 justify-center"
            >
              <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Run Check
              </Text>
            </Pressable>
          </View>

          {lifecycleRules.length > 0 ? (
            <View className="mt-3 border-t border-slate-100 dark:border-slate-800 pt-2">
              {lifecycleRules.map((rule) => (
                <View
                  key={rule.id}
                  className="flex-row items-center justify-between py-2.5 border-b border-slate-100 dark:border-slate-800"
                >
                  <View className="flex-1 mr-2">
                    <Text
                      numberOfLines={1}
                      className="text-xs font-semibold text-slate-900 dark:text-slate-100"
                    >
                      {rule.folder_name}
                    </Text>
                    <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                      Soft-delete after {rule.expire_after_days}d ·{' '}
                      {rule.enabled ? 'Enabled' : 'Paused'}
                    </Text>
                  </View>
                  <View className="flex-row items-center gap-2">
                    <Pressable
                      onPress={() => void toggleLifecycleRule(rule.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                    >
                      <Text className="text-xs text-slate-700 dark:text-slate-200">
                        {rule.enabled ? 'Pause' : 'Enable'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void deleteLifecycleRule(rule.id)}
                      className="p-2 rounded-lg"
                    >
                      <Trash2 size={15} color={colors.danger} />
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden mb-4">
          <Pressable
            onPress={() => router.push('/settings/sync-status')}
            className="px-4 py-4 border-b border-slate-100 dark:border-slate-800 flex-row items-center justify-between"
          >
            <View className="flex-1 mr-3">
              <Text className="text-sm font-medium text-slate-900 dark:text-slate-50">
                Storage & Sync Diagnostics
              </Text>
              <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Channel discovery, PTS cursor, and full SQLite rebuild
              </Text>
            </View>
            <ChevronRight size={18} color={colors.textMuted} />
          </Pressable>

          <Pressable onPress={() => void clearCache()} className="px-4 py-4">
            <View className="flex-row items-center justify-between">
              <View className="flex-1 mr-3">
                <View className="flex-row items-center">
                  <HardDrive size={15} color={colors.textSecondary} />
                  <Text className="text-sm font-medium text-slate-900 dark:text-slate-50 ml-2">
                    Clear Local LRU Cache
                  </Text>
                </View>
                <Text className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {cacheStats.itemCount} cached files · {formatBytes(cacheStats.totalBytes)} of{' '}
                  {formatBytes(cacheStats.maxBytes)} budget
                </Text>
              </View>
              <Text className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                Clear
              </Text>
            </View>
          </Pressable>
        </View>

        <Pressable
          onPress={() => setConfirmLogout(true)}
          className="min-h-[52px] justify-center mb-8 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 items-center"
        >
          <Text className="text-sm font-semibold text-rose-700 dark:text-rose-300">
            Log Out of Telegram
          </Text>
        </Pressable>
      </ScrollView>
      </KeyboardAvoidingView>

      <FolderPickerModal
        visible={rulePickerOpen}
        title="Select Lifecycle Target Folder"
        folders={[
          {
            id: 'all',
            name: 'All Bucket Prefixes',
            parent_id: null,
            telegram_message_id: null,
            created_at: '',
            updated_at: '',
            deleted_at: null,
            sync_status: 'synced',
          },
          ...folders,
        ]}
        onSelect={(folderId) => {
          setRulePickerOpen(false);
          setRuleFolderId(folderId);
          if (folderId === 'all') {
            setRuleFolderName('All Bucket Prefixes');
          } else {
            const match = folders.find((f) => f.id === folderId);
            setRuleFolderName(match?.name || 'Folder');
          }
        }}
        onClose={() => setRulePickerOpen(false)}
      />

      <ConfirmationModal
        visible={confirmLogout}
        title="Log out of Telegram?"
        message="This clears your SecureStore MTProto session on this device. Your files remain safely stored in your private Telegram channel."
        confirmLabel="Log Out"
        destructive
        onCancel={() => setConfirmLogout(false)}
        onConfirm={async () => {
          setConfirmLogout(false);
          await logout();
          router.replace('/(auth)/welcome');
        }}
      />

      <FolderScannerModal
        visible={scannerOpen}
        config={autoBackupConfig}
        running={autoBackupRunning}
        onUpdateConfig={updateAutoBackupSettings}
        onStartBackup={async (selectedFolders) => {
          if (channel) {
            await runAutoBackupNow(channel, selectedFolders);
          }
        }}
        onClose={() => setScannerOpen(false)}
      />
    </SafeAreaView>
  );
}
