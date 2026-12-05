import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  CheckSquare,
  FileText,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Music,
  RefreshCw,
  RotateCcw,
  Square,
  Video,
  Wifi,
  X,
} from './icons';
import type {
  AutoBackupConfig,
  BackupFolderSource,
  FailedBackupItem,
  FolderBackupStats,
} from '../../types/domain';
import {
  importDocumentsIntoFolder,
  pickCustomBackupFolderAndroid,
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
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [scanning, setScanning] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [discoveredFolders, setDiscoveredFolders] = useState<BackupFolderSource[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [iosFolderName, setIosFolderName] = useState('Documents Backup');
  const [scanError, setScanError] = useState<string | null>(null);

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
        if (!merged.some((m) => m.id === saved.id)) {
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
    const savedIds = (config.selectedFolders || []).map((f) => f.id);
    setSelectedIds(savedIds);
    void runScan(config.selectedFolders);
  }, [visible]);

  const toggleFolder = (folderId: string) => {
    setSelectedIds((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId]
    );
  };

  const handleAddSafFolder = async (replaceRevokedId?: string) => {
    try {
      const picked = await pickCustomBackupFolderAndroid();
      if (!picked) return;
      setDiscoveredFolders((prev) => {
        const filtered = prev.filter((f) => f.id !== picked.id && f.id !== replaceRevokedId);
        return [picked, ...filtered];
      });
      setSelectedIds((prev) => {
        const cleaned = replaceRevokedId ? prev.filter((id) => id !== replaceRevokedId) : prev;
        return cleaned.includes(picked.id) ? cleaned : [...cleaned, picked.id];
      });
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to add device folder.');
    }
  };

  const handleImportDocuments = async () => {
    try {
      const picked = await importDocumentsIntoFolder(iosFolderName);
      if (!picked) return;
      setDiscoveredFolders((prev) => {
        const filtered = prev.filter((f) => f.id !== picked.id);
        return [picked, ...filtered];
      });
      setSelectedIds((prev) => (prev.includes(picked.id) ? prev : [...prev, picked.id]));
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to import documents.');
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
        className="flex-1 bg-slate-950/65 justify-end"
        style={{ paddingTop: Math.max(16, insets.top) }}
      >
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
                Pick folders & file types to mirror into Telegram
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
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <RefreshCw size={18} color={colors.primary} />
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
          >
            <Text className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              File Types to Back Up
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
                        ? 'bg-sky-600 border-sky-600'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                    }`}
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
                  <Wifi size={14} color={colors.primary} />
                  <Text className="text-xs font-medium text-slate-800 dark:text-slate-200 ml-2">
                    Wi-Fi Only Transfers
                  </Text>
                </View>
                <Switch
                  value={config.wifiOnly}
                  onValueChange={(val) => void onUpdateConfig({ wifiOnly: val })}
                  trackColor={{ false: colors.border, true: colors.primary }}
                />
              </View>
              <View className="flex-row items-center justify-between py-1 border-t border-slate-200 dark:border-slate-700">
                <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Keep Background Auto-Sync Active
                </Text>
                <Switch
                  value={config.enabled}
                  onValueChange={(val) => void onUpdateConfig({ enabled: val })}
                  trackColor={{ false: colors.border, true: colors.primary }}
                />
              </View>
              <View className="flex-row items-center justify-between py-1 border-t border-slate-200 dark:border-slate-700">
                <Text className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Anti-Overheat & Low-Battery Guard
                </Text>
                <Switch
                  value={config.pauseOnLowBattery !== false}
                  onValueChange={(val) => void onUpdateConfig({ pauseOnLowBattery: val })}
                  trackColor={{ false: colors.border, true: colors.primary }}
                />
              </View>
            </View>

            <View className="flex-row gap-2 mb-3">
              {Platform.OS === 'android' ? (
                <Pressable
                  onPress={() => void handleAddSafFolder()}
                  className="flex-1 flex-row items-center justify-center min-h-[44px] px-3 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800"
                >
                  <FolderPlus size={16} color={colors.primary} />
                  <Text className="text-xs font-semibold text-sky-700 dark:text-sky-300 ml-1.5">
                    Add Device Folder (Docs / Custom)
                  </Text>
                </Pressable>
              ) : (
                <View className="flex-1 bg-slate-50 dark:bg-slate-800/70 rounded-2xl p-3 border border-slate-200 dark:border-slate-700">
                  <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                    Add Docs / PDFs / Audio to iOS Backup Folder
                  </Text>
                  <View className="flex-row gap-2">
                    <TextInput
                      value={iosFolderName}
                      onChangeText={setIosFolderName}
                      placeholder="Folder Name"
                      placeholderTextColor={colors.textMuted}
                      className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-50"
                    />
                    <Pressable
                      onPress={() => void handleImportDocuments()}
                      className="px-3.5 min-h-[40px] flex-row items-center justify-center rounded-xl bg-sky-600"
                    >
                      <FolderPlus size={14} color="#FFFFFF" />
                      <Text className="text-xs font-semibold text-white ml-1.5">Pick Files</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>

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
                  Media permission was denied. Allow photo/video access or add a custom folder above.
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
                  <Text className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                    {selectedIds.length === discoveredFolders.length ? 'Clear All' : 'Select All'}
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {scanning && discoveredFolders.length === 0 ? (
              <View className="py-10 items-center">
                <ActivityIndicator size="large" color={colors.primary} />
                <Text className="text-xs text-slate-500 dark:text-slate-400 mt-3">
                  Scanning device folders...
                </Text>
              </View>
            ) : discoveredFolders.length === 0 ? (
              <View className="py-8 items-center bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-200 dark:border-slate-800 px-4">
                <Folder size={24} color={colors.textMuted} />
                <Text className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2">
                  No folders found yet. Tap Re-scan or add a custom folder above.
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
                const sourceTag =
                  folder.kind === 'saf_directory'
                    ? 'Device Folder (SAF)'
                    : folder.kind === 'ios_files_dir'
                    ? 'iOS Files Folder'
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
                        ? 'bg-sky-50/70 dark:bg-sky-950/40 border-sky-300 dark:border-sky-700'
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <View className="flex-row items-center">
                      <View className="mr-3">
                        {isSelected ? (
                          <CheckSquare size={20} color={colors.primary} />
                        ) : (
                          <Square size={20} color={colors.textMuted} />
                        )}
                      </View>
                      <View className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 items-center justify-center mr-3 border border-slate-200/70 dark:border-slate-700">
                        <Folder
                          size={17}
                          color={
                            needsPermission
                              ? colors.warning
                              : folder.kind === 'media_album'
                              ? colors.primary
                              : colors.warning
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
                      {needsPermission && folder.kind === 'saf_directory' && Platform.OS === 'android' ? (
                        <Pressable
                          onPress={() => void handleAddSafFolder(folder.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-600 ml-2"
                        >
                          <Text className="text-[11px] font-semibold text-white">Re-grant</Text>
                        </Pressable>
                      ) : null}
                    </View>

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
                        {(folderFailedCount > 0 || (folderStat?.failedCount ?? 0) > 0) ? (
                          <View className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/70">
                            <Text className="text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                              {Math.max(folderFailedCount, folderStat?.failedCount ?? 0)} failed
                            </Text>
                          </View>
                        ) : null}
                        {(folder.lastError || folderStat?.lastError) ? (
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

          <View className="px-4 pt-3 border-t border-slate-200 dark:border-slate-800">
            <Pressable
              onPress={() => void handleConfirmBackup()}
              disabled={running || selectedFolderObjects.length === 0}
              className={`min-h-[48px] rounded-2xl items-center justify-center ${
                running || selectedFolderObjects.length === 0
                  ? 'bg-slate-300 dark:bg-slate-700'
                  : 'bg-sky-600 dark:bg-sky-500'
              }`}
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
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
