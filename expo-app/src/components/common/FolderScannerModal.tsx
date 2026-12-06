import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  FileText,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Music,
  RefreshCw,
  RotateCcw,
  Video,
  Wifi,
  X,
} from './icons';
import type {
  AutoBackupConfig,
  BackupFolderSource,
  FailedBackupItem,
  FolderBackupStats,
  FolderTypeFilters,
} from '../../types/domain';
import {
  DEFAULT_FOLDER_FILTERS,
  commitPickedCollectionFolder,
  ensureAppBackupFolderSource,
  pickCustomBackupFolderAndroidWithOutcome,
  pickDocumentsCollectionDraft,
  pickExternalDirectoryIos,
  pickVisualMediaCollectionDraft,
  presentIosLimitedPhotoPicker,
  resolveFolderFilters,
  scanDeviceFoldersForBackup,
} from '../../services/fileSystem/autoBackupService';
import { useAppTheme } from '../../theme/tokens';

interface FolderScannerModalProps {
  visible: boolean;
  config: AutoBackupConfig;
  running: boolean;
  folderStats?: FolderBackupStats[];
  failedItems?: FailedBackupItem[];
  onUpdateConfig: (patch: Partial<AutoBackupConfig>) => Promise<boolean>;
  onStartBackup: (selectedFolders: BackupFolderSource[]) => Promise<void>;
  onRetryFailed?: () => Promise<void>;
  onClose: () => void;
}

const DARK_SKY_BLUE = '#075985';

const PER_FOLDER_FILTER_KEYS: {
  key: keyof FolderTypeFilters;
  label: string;
}[] = [
  { key: 'photos', label: 'Photos' },
  { key: 'videos', label: 'Videos' },
  { key: 'pdfs', label: 'PDFs' },
  { key: 'docs', label: 'Docs' },
  { key: 'audio', label: 'Audio' },
  { key: 'other', label: 'Other' },
];

export function FolderScannerModal({
  visible,
  config,
  running,
  folderStats = [],
  failedItems = [],
  onUpdateConfig,
  onStartBackup,
  onRetryFailed,
  onClose,
}: FolderScannerModalProps) {
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [scanning, setScanning] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [discoveredFolders, setDiscoveredFolders] = useState<BackupFolderSource[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedFilterId, setExpandedFilterId] = useState<string | null>(null);
  const [collectionLabel, setCollectionLabel] = useState('Downloads');
  const [scanError, setScanError] = useState<string | null>(null);
  const [blockedGuidance, setBlockedGuidance] = useState<string | null>(null);

  const statsMap = new Map<string, FolderBackupStats>();
  for (const st of folderStats.length > 0 ? folderStats : config.lastFolderStats || []) {
    statsMap.set(st.folderId, st);
  }

  const runScan = async (seedFolders?: BackupFolderSource[]) => {
    setScanning(true);
    setScanError(null);
    setPermissionDenied(false);
    try {
      const existing = seedFolders ?? config.selectedFolders ?? [];
      const res = await scanDeviceFoldersForBackup(existing);
      setPermissionDenied(!res.permissionGranted && res.folders.length === 0);

      const merged = [...res.folders];
      for (const saved of existing) {
        const existingIdx = merged.findIndex((m) => m.id === saved.id);
        if (existingIdx >= 0) {
          if (saved.filters && !merged[existingIdx]?.filters) {
            merged[existingIdx] = { ...merged[existingIdx]!, filters: saved.filters };
          }
        } else {
          merged.push(saved);
        }
      }
      setDiscoveredFolders(merged);
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Unable to scan device folders.');
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (!visible) return;
    setBlockedGuidance(null);
    setScanError(null);
    const savedIds = (config.selectedFolders || []).map((f) => f.id);
    setSelectedIds(savedIds);
    void runScan(config.selectedFolders);
  }, [visible]);

  const upsertAndSelectFolder = (picked: BackupFolderSource, replaceId?: string) => {
    setBlockedGuidance(null);
    setScanError(null);
    setDiscoveredFolders((prev) => {
      const filtered = prev.filter((f) => f.id !== picked.id && f.id !== replaceId);
      return [picked, ...filtered];
    });
    setSelectedIds((prev) => {
      const cleaned = replaceId ? prev.filter((id) => id !== replaceId) : prev;
      return cleaned.includes(picked.id) ? cleaned : [...cleaned, picked.id];
    });
  };

  const toggleFolder = (folderId: string) => {
    setSelectedIds((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId]
    );
  };

  const updateSingleFolderFilters = (
    folder: BackupFolderSource,
    updater: (curr: FolderTypeFilters) => FolderTypeFilters
  ) => {
    const current = resolveFolderFilters(folder, config);
    const nextFilters = updater(current);
    const nextList = discoveredFolders.map((f) =>
      f.id === folder.id ? { ...f, filters: nextFilters } : f
    );
    setDiscoveredFolders(nextList);
    const selectedUpdated = nextList.filter((f) => selectedIds.includes(f.id));
    void onUpdateConfig({
      selectedFolders: selectedUpdated,
    });
  };

  const handleAddSafFolder = async (replaceRevokedId?: string) => {
    setScanError(null);
    try {
      const outcome = await pickCustomBackupFolderAndroidWithOutcome();
      if (outcome.blockedBySystem) {
        setBlockedGuidance(
          outcome.error ||
            'Android blocks selecting root internal storage or top-level Download folders. Choose a subfolder, use App Backup Folder, or pick files directly.'
        );
        return;
      }
      if (outcome.cancelled || !outcome.folder) return;
      upsertAndSelectFolder(outcome.folder, replaceRevokedId);
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to add device folder.');
    }
  };

  const handleAddIosDirectory = async (replaceId?: string) => {
    setScanError(null);
    try {
      const outcome = await pickExternalDirectoryIos();
      if (outcome.error) {
        setScanError(outcome.error);
        return;
      }
      if (outcome.cancelled || !outcome.folder) return;
      upsertAndSelectFolder(outcome.folder, replaceId);
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to open iOS folder.');
    }
  };

  const handleUseAppBackupFolder = async () => {
    setScanError(null);
    try {
      const folder = await ensureAppBackupFolderSource();
      upsertAndSelectFolder(folder);
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to initialize App Backup Folder.');
    }
  };

  const handlePickDocumentsCollection = async (existing?: BackupFolderSource) => {
    setScanError(null);
    try {
      const targetName = existing?.name || collectionLabel.trim() || 'Downloads';
      const draft = await pickDocumentsCollectionDraft(targetName);
      if (!draft) return;
      const folder = await commitPickedCollectionFolder(
        draft.folderName,
        draft.assets,
        existing?.filters,
        existing
      );
      upsertAndSelectFolder(folder, existing?.id);
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to pick files.');
    }
  };

  const handlePickMediaCollection = async (existing?: BackupFolderSource) => {
    setScanError(null);
    try {
      const targetName = existing?.name || collectionLabel.trim() || 'Phone Media';
      const draft = await pickVisualMediaCollectionDraft(targetName);
      if (!draft) return;
      const folder = await commitPickedCollectionFolder(
        draft.folderName,
        draft.assets,
        existing?.filters,
        existing
      );
      upsertAndSelectFolder(folder, existing?.id);
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to pick photos/videos.');
    }
  };

  const selectedFolderObjects = discoveredFolders.filter((f) => selectedIds.includes(f.id));

  const handleConfirmBackup = async () => {
    await onUpdateConfig({
      selectedFolders: selectedFolderObjects,
      selectedAlbums: selectedFolderObjects
        .filter((f) => f.kind === 'media_album')
        .map((f) => f.id),
    });
    onClose();
    await onStartBackup(selectedFolderObjects);
  };

  const typeChips = [
    {
      key: 'includePhotos' as const,
      label: 'Photos',
      active: config.includePhotos !== false,
      icon: ImageIcon,
    },
    {
      key: 'includeVideos' as const,
      label: 'Videos',
      active: Boolean(config.includeVideos),
      icon: Video,
    },
    {
      key: 'includeDocuments' as const,
      label: 'Docs & PDFs',
      active: Boolean(config.includeDocuments),
      icon: FileText,
    },
    {
      key: 'includeAudio' as const,
      label: 'Audio',
      active: Boolean(config.includeAudio),
      icon: Music,
    },
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        className="flex-1 justify-end"
        style={{ paddingTop: Math.max(16, insets.top) }}
      >
        {/* Backdrop press always closes the modal, even while a backup is running */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss scanner modal"
          onPress={onClose}
          style={[StyleSheet.absoluteFillObject, { backgroundColor: 'rgba(2, 6, 23, 0.65)' }]}
        />

        <View
          className="bg-white dark:bg-slate-900 rounded-t-3xl border-t border-slate-200 dark:border-slate-800 max-h-full"
          style={{ paddingBottom: Math.max(20, insets.bottom) }}
        >
          <View className="flex-row items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <View className="flex-1 mr-2">
              <Text className="text-base font-bold text-slate-900 dark:text-slate-50">
                Scan & Select Phone Folders
              </Text>
              <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Pick folders & per-folder file types to mirror into Telegram
              </Text>
            </View>
            <Pressable
              onPress={() => void runScan()}
              disabled={scanning}
              accessibilityRole="button"
              accessibilityLabel="Rescan device folders"
              className="w-11 h-11 items-center justify-center rounded-xl mr-1"
            >
              {scanning ? (
                <ActivityIndicator size="small" color={DARK_SKY_BLUE} />
              ) : (
                <RefreshCw size={18} color={DARK_SKY_BLUE} />
              )}
            </Pressable>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close folder scanner"
              className="w-11 h-11 items-center justify-center rounded-xl"
            >
              <X size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView
            className="px-4 pt-3"
            contentContainerStyle={{ paddingBottom: 16 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            automaticallyAdjustKeyboardInsets
          >
            <Text className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Default File Types
            </Text>
            <View className="flex-row flex-wrap gap-2 mb-3">
              {typeChips.map((chip) => {
                const ChipIcon = chip.icon;
                return (
                  <Pressable
                    key={chip.key}
                    onPress={() => void onUpdateConfig({ [chip.key]: !chip.active })}
                    className={`flex-row items-center px-3 min-h-[40px] rounded-xl border ${
                      chip.active
                        ? ''
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                    }`}
                    style={
                      chip.active
                        ? { backgroundColor: DARK_SKY_BLUE, borderColor: DARK_SKY_BLUE }
                        : undefined
                    }
                  >
                    <ChipIcon size={14} color={chip.active ? '#FFFFFF' : colors.textSecondary} />
                    <Text
                      className={`text-xs font-semibold ml-1.5 ${
                        chip.active ? 'text-white' : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {chip.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View className="bg-slate-50 dark:bg-slate-800/70 rounded-2xl px-3.5 py-2 border border-slate-200 dark:border-slate-700 mb-3">
              <View className="flex-row items-center justify-between py-1">
                <View className="flex-row items-center">
                  <Wifi size={14} color={DARK_SKY_BLUE} />
                  <Text className="text-xs font-medium text-slate-800 dark:text-slate-200 ml-2">
                    Wi-Fi Only Transfers
                  </Text>
                </View>
                <Switch
                  value={config.wifiOnly}
                  onValueChange={(val) => void onUpdateConfig({ wifiOnly: val })}
                  trackColor={{ false: colors.border, true: DARK_SKY_BLUE }}
                />
              </View>
              <View className="flex-row items-center justify-between py-1 border-t border-slate-200 dark:border-slate-700">
                <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Keep Background Auto-Sync Active
                </Text>
                <Switch
                  value={config.enabled}
                  onValueChange={(val) => void onUpdateConfig({ enabled: val })}
                  trackColor={{ false: colors.border, true: DARK_SKY_BLUE }}
                />
              </View>
              <View className="flex-row items-center justify-between py-1 border-t border-slate-200 dark:border-slate-700">
                <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Anti-Overheat & Low-Battery Guard
                </Text>
                <Switch
                  value={config.pauseOnLowBattery !== false}
                  onValueChange={(val) => void onUpdateConfig({ pauseOnLowBattery: val })}
                  trackColor={{ false: colors.border, true: DARK_SKY_BLUE }}
                />
              </View>
            </View>

            {/* Folder / File Addition Actions */}
            <View className="bg-slate-50 dark:bg-slate-800/70 rounded-2xl p-3 border border-slate-200 dark:border-slate-700 mb-3 gap-2">
              <View className="flex-row gap-2">
                {Platform.OS === 'android' ? (
                  <Pressable
                    onPress={() => void handleAddSafFolder()}
                    className="flex-1 flex-row items-center justify-center min-h-[44px] px-3 rounded-xl border border-sky-800/40"
                    style={{ backgroundColor: isDark ? 'rgba(7,89,133,0.3)' : 'rgba(7,89,133,0.1)' }}
                  >
                    <FolderPlus size={15} color={isDark ? '#BAE6FD' : DARK_SKY_BLUE} />
                    <Text
                      className="text-xs font-semibold ml-1.5"
                      style={{ color: isDark ? '#BAE6FD' : DARK_SKY_BLUE }}
                    >
                      Add Subfolder (SAF)
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => void handleAddIosDirectory()}
                    className="flex-1 flex-row items-center justify-center min-h-[44px] px-3 rounded-xl border border-sky-800/40"
                    style={{ backgroundColor: isDark ? 'rgba(7,89,133,0.3)' : 'rgba(7,89,133,0.1)' }}
                  >
                    <FolderPlus size={15} color={isDark ? '#BAE6FD' : DARK_SKY_BLUE} />
                    <Text
                      className="text-xs font-semibold ml-1.5"
                      style={{ color: isDark ? '#BAE6FD' : DARK_SKY_BLUE }}
                    >
                      Pick iOS Folder
                    </Text>
                  </Pressable>
                )}

                <Pressable
                  onPress={() => void handleUseAppBackupFolder()}
                  className="flex-1 flex-row items-center justify-center min-h-[44px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                >
                  <Folder size={15} color={colors.textSecondary} />
                  <Text className="text-xs font-semibold text-slate-800 dark:text-slate-100 ml-1.5">
                    App Backup Folder
                  </Text>
                </Pressable>
              </View>

              <View className="flex-row items-center gap-2">
                <TextInput
                  value={collectionLabel}
                  onChangeText={setCollectionLabel}
                  placeholder="Collection Folder Name"
                  placeholderTextColor={colors.textMuted}
                  className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-50"
                />
                <Pressable
                  onPress={() => void handlePickMediaCollection()}
                  className="px-3 min-h-[40px] flex-row items-center justify-center rounded-xl"
                  style={{ backgroundColor: DARK_SKY_BLUE }}
                >
                  <ImageIcon size={13} color="#FFFFFF" />
                  <Text className="text-xs font-semibold text-white ml-1">Media</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handlePickDocumentsCollection()}
                  className="px-3 min-h-[40px] flex-row items-center justify-center rounded-xl bg-slate-800 dark:bg-slate-700"
                >
                  <FileText size={13} color="#FFFFFF" />
                  <Text className="text-xs font-semibold text-white ml-1">Files</Text>
                </Pressable>
              </View>
            </View>

            {blockedGuidance ? (
              <View className="bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 rounded-2xl p-3.5 mb-3">
                <View className="flex-row items-center">
                  <AlertTriangle size={15} color="#B45309" />
                  <Text className="text-xs font-bold text-amber-950 dark:text-amber-200 ml-1.5">
                    Restricted System Folder
                  </Text>
                </View>
                <Text className="text-xs text-amber-900 dark:text-amber-300 mt-1 leading-4">
                  {blockedGuidance}
                </Text>
                <View className="flex-row flex-wrap gap-2 mt-2.5">
                  <Pressable
                    onPress={() => void handleAddSafFolder()}
                    className="px-3 min-h-[36px] justify-center rounded-lg"
                    style={{ backgroundColor: DARK_SKY_BLUE }}
                  >
                    <Text className="text-xs font-semibold text-white">Pick Subfolder</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void handleUseAppBackupFolder()}
                    className="px-3 min-h-[36px] justify-center rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700"
                  >
                    <Text className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                      Use App Backup Folder
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void handlePickDocumentsCollection()}
                    className="px-3 min-h-[36px] justify-center rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700"
                  >
                    <Text className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                      Pick Files
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {failedItems.length > 0 && onRetryFailed ? (
              <View className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-2xl p-3 mb-3 flex-row items-center justify-between">
                <View className="flex-1 mr-2">
                  <View className="flex-row items-center">
                    <AlertTriangle size={14} color={colors.danger} />
                    <Text className="text-xs font-bold text-rose-800 dark:text-rose-200 ml-1.5">
                      {failedItems.length} Failed File{failedItems.length === 1 ? '' : 's'} Pending Retry
                    </Text>
                  </View>
                  <Text
                    numberOfLines={2}
                    className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5"
                  >
                    {failedItems[0]?.fileName}: {failedItems[0]?.errorReason}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    onClose();
                    void onRetryFailed();
                  }}
                  disabled={running}
                  className="px-3 min-h-[38px] rounded-xl bg-rose-600 flex-row items-center justify-center"
                >
                  <RotateCcw size={13} color="#FFFFFF" />
                  <Text className="text-xs font-semibold text-white ml-1">Retry</Text>
                </Pressable>
              </View>
            ) : null}

            {scanError ? (
              <View className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl p-3 mb-3">
                <Text className="text-xs text-rose-700 dark:text-rose-300">{scanError}</Text>
              </View>
            ) : null}

            {permissionDenied ? (
              <View className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-3 mb-3">
                <Text className="text-xs text-amber-900 dark:text-amber-200">
                  Media library access is limited or denied. Add a custom subfolder or use Pick Files above.
                </Text>
              </View>
            ) : null}

            <View className="flex-row items-center justify-between mb-2">
              <Text className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Scanned Phone Folders ({discoveredFolders.length})
              </Text>
              {discoveredFolders.length > 0 ? (
                <Pressable
                  onPress={() => {
                    if (selectedIds.length === discoveredFolders.length) {
                      setSelectedIds([]);
                    } else {
                      setSelectedIds(discoveredFolders.map((f) => f.id));
                    }
                  }}
                  className="py-1 px-2"
                >
                  <Text className="text-xs font-semibold" style={{ color: isDark ? '#7DD3FC' : DARK_SKY_BLUE }}>
                    {selectedIds.length === discoveredFolders.length ? 'Clear All' : 'Select All'}
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {scanning && discoveredFolders.length === 0 ? (
              <View className="py-10 items-center">
                <ActivityIndicator size="large" color={DARK_SKY_BLUE} />
                <Text className="text-xs text-slate-500 dark:text-slate-400 mt-3">
                  Scanning device folders...
                </Text>
              </View>
            ) : discoveredFolders.length === 0 ? (
              <View className="py-8 items-center bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-200 dark:border-slate-800 px-4">
                <Folder size={24} color={colors.textMuted} />
                <Text className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2">
                  No folders found yet. Tap Re-scan or add a subfolder / file collection above.
                </Text>
              </View>
            ) : (
              discoveredFolders.map((folder) => {
                const isSelected = selectedIds.includes(folder.id);
                const folderStat = statsMap.get(folder.id);
                const folderFailedCount = failedItems.filter(
                  (f) => f.folderId === folder.id
                ).length;
                const needsPermission = Boolean(
                  folder.permissionMissing || folderStat?.permissionMissing
                );
                const filtersExpanded = expandedFilterId === folder.id;
                const resolvedFilters = resolveFolderFilters(folder, config);

                const sourceTag =
                  folder.kind === 'saf_directory'
                    ? 'Device Folder (SAF)'
                    : folder.kind === 'ios_files_dir'
                    ? 'iOS Files Folder'
                    : folder.kind === 'ios_picked_dir'
                    ? 'iOS External Folder'
                    : folder.kind === 'app_backup_dir'
                    ? 'App Backup Folder'
                    : folder.kind === 'picked_collection'
                    ? 'Picked Collection'
                    : 'Media Album';

                return (
                  <Pressable
                    key={folder.id}
                    onPress={() => toggleFolder(folder.id)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isSelected }}
                    className={`px-3.5 py-3 min-h-[56px] rounded-2xl mb-2 border ${
                      needsPermission
                        ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700'
                        : isSelected
                        ? ''
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800'
                    }`}
                    style={
                      !needsPermission && isSelected
                        ? {
                            backgroundColor: isDark
                              ? 'rgba(7, 89, 133, 0.28)'
                              : 'rgba(7, 89, 133, 0.12)',
                            borderColor: DARK_SKY_BLUE,
                            borderWidth: 1.5,
                          }
                        : undefined
                    }
                  >
                    <View className="flex-row items-center">
                      <View className="mr-3">
                        <View
                          className="w-6 h-6 rounded-md items-center justify-center border-2"
                          style={{
                            backgroundColor: isSelected ? DARK_SKY_BLUE : 'transparent',
                            borderColor: isSelected ? DARK_SKY_BLUE : colors.textMuted,
                          }}
                        >
                          {isSelected ? <Check size={14} color="#FFFFFF" /> : null}
                        </View>
                      </View>
                      <View className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 items-center justify-center mr-3 border border-slate-200/70 dark:border-slate-700">
                        <Folder
                          size={17}
                          color={
                            needsPermission
                              ? colors.warning
                              : isSelected
                              ? DARK_SKY_BLUE
                              : colors.primary
                          }
                        />
                      </View>
                      <View className="flex-1">
                        <Text
                          numberOfLines={1}
                          className="text-sm font-semibold text-slate-900 dark:text-slate-50"
                        >
                          {folder.name}
                        </Text>
                        <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {sourceTag}
                          {typeof folder.assetCount === 'number'
                            ? ` · ${folder.assetCount} items`
                            : ''}
                        </Text>
                      </View>

                      <Pressable
                        onPress={() =>
                          setExpandedFilterId((curr) => (curr === folder.id ? null : folder.id))
                        }
                        hitSlop={6}
                        accessibilityLabel={`Configure filters for ${folder.name}`}
                        className="p-2 rounded-lg"
                      >
                        <ChevronRight
                          size={16}
                          color={colors.textSecondary}
                          style={{ transform: [{ rotate: filtersExpanded ? '90deg' : '0deg' }] }}
                        />
                      </Pressable>

                      {needsPermission ? (
                        <Pressable
                          onPress={() => {
                            if (folder.kind === 'saf_directory' && Platform.OS === 'android') {
                              void handleAddSafFolder(folder.id);
                            } else if (folder.kind === 'ios_picked_dir' && Platform.OS === 'ios') {
                              void handleAddIosDirectory(folder.id);
                            } else if (folder.kind === 'picked_collection') {
                              void handlePickDocumentsCollection(folder);
                            } else {
                              void presentIosLimitedPhotoPicker();
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-600 ml-1"
                        >
                          <Text className="text-[11px] font-semibold text-white">Re-grant</Text>
                        </Pressable>
                      ) : null}
                    </View>

                    {filtersExpanded ? (
                      <View className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 pl-8">
                        <View className="flex-row items-center justify-between mb-2">
                          <Text className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Folder File Filters
                          </Text>
                          <View className="flex-row gap-3">
                            <Pressable
                              onPress={() =>
                                updateSingleFolderFilters(folder, () => ({
                                  photos: true,
                                  videos: true,
                                  pdfs: true,
                                  docs: true,
                                  audio: true,
                                  other: true,
                                }))
                              }
                            >
                              <Text
                                className="text-[11px] font-semibold"
                                style={{ color: isDark ? '#7DD3FC' : DARK_SKY_BLUE }}
                              >
                                Select All
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() =>
                                updateSingleFolderFilters(folder, () => ({
                                  ...DEFAULT_FOLDER_FILTERS,
                                  photos: false,
                                  videos: false,
                                  pdfs: false,
                                  docs: false,
                                  audio: false,
                                  other: false,
                                }))
                              }
                            >
                              <Text className="text-[11px] font-semibold text-slate-500">
                                Clear All
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                        <View className="flex-row flex-wrap gap-1.5">
                          {PER_FOLDER_FILTER_KEYS.map(({ key, label }) => {
                            const active = resolvedFilters[key];
                            return (
                              <Pressable
                                key={key}
                                onPress={() =>
                                  updateSingleFolderFilters(folder, (curr) => ({
                                    ...curr,
                                    [key]: !curr[key],
                                  }))
                                }
                                className={`flex-row items-center px-2.5 py-1 rounded-lg border ${
                                  active
                                    ? ''
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                                }`}
                                style={
                                  active
                                    ? {
                                        backgroundColor: DARK_SKY_BLUE,
                                        borderColor: DARK_SKY_BLUE,
                                      }
                                    : undefined
                                }
                              >
                                {active ? <Check size={11} color="#FFFFFF" /> : null}
                                <Text
                                  className={`text-[11px] font-semibold ${
                                    active
                                      ? 'text-white ml-1'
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
                    ) : null}

                    {folderStat || folderFailedCount > 0 || folder.lastError ? (
                      <View className="flex-row flex-wrap gap-1.5 mt-2 pl-8">
                        {folderStat ? (
                          <>
                            <View className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70">
                              <Text className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                                {folderStat.uploadedCount} uploaded
                              </Text>
                            </View>
                            <View className="px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-700">
                              <Text className="text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                                {folderStat.skippedCount} skipped
                              </Text>
                            </View>
                          </>
                        ) : null}
                        {folderFailedCount > 0 || (folderStat?.failedCount ?? 0) > 0 ? (
                          <View className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/70">
                            <Text className="text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                              {Math.max(folderFailedCount, folderStat?.failedCount ?? 0)} failed
                            </Text>
                          </View>
                        ) : null}
                        {folder.lastError || folderStat?.lastError ? (
                          <Text className="text-[11px] text-amber-800 dark:text-amber-300 w-full mt-0.5">
                            {folder.lastError || folderStat?.lastError}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </ScrollView>

          <View className="px-4 pt-3 border-t border-slate-200 dark:border-slate-800 flex-row gap-2">
            <Pressable
              onPress={() => void handleConfirmBackup()}
              disabled={running || selectedFolderObjects.length === 0}
              className={`flex-1 min-h-[48px] rounded-2xl items-center justify-center ${
                running || selectedFolderObjects.length === 0
                  ? 'bg-slate-300 dark:bg-slate-700'
                  : ''
              }`}
              style={
                !running && selectedFolderObjects.length > 0
                  ? { backgroundColor: DARK_SKY_BLUE }
                  : undefined
              }
            >
              <Text className="text-sm font-semibold text-white">
                {running
                  ? 'Backing Up...'
                  : selectedFolderObjects.length === 0
                  ? 'Select at Least 1 Folder'
                  : `Start Backup (${selectedFolderObjects.length} folder${
                      selectedFolderObjects.length === 1 ? '' : 's'
                    })`}
              </Text>
            </Pressable>

            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              className="px-4 min-h-[48px] rounded-2xl border border-slate-300 dark:border-slate-700 items-center justify-center bg-white dark:bg-slate-800"
            >
              <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {running ? 'Hide' : 'Cancel'}
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
