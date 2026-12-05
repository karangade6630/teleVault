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
  Check,
  CheckSquare,
  File,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  ImagePlus,
  Music,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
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
  FolderTypeFilters,
} from '../../types/domain';
import {
  DEFAULT_FOLDER_FILTERS,
  commitPickedCollectionFolder,
  commitPickedDocumentsFolder,
  getMediaLibraryAccessStatus,
  openSystemAppSettings,
  pickCustomBackupFolderAndroidWithOutcome,
  pickDocumentsCollectionDraft,
  pickDocumentsDraft,
  pickExternalDirectoryIos,
  pickVisualMediaCollectionDraft,
  presentIosLimitedPhotoPicker,
  requestAutoBackupPermission,
  scanDeviceFoldersForBackup,
  type MediaLibraryAccessStatus,
  type PendingCollectionImportDraft,
  type PendingDocumentImportDraft,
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

type FilterKey = keyof FolderTypeFilters;

const FILTER_OPTIONS: ReadonlyArray<{
  key: FilterKey;
  label: string;
  Icon: typeof ImageIcon;
}> = [
  { key: 'photos', label: 'Photos', Icon: ImageIcon },
  { key: 'videos', label: 'Videos', Icon: Video },
  { key: 'pdfs', label: 'PDFs', Icon: FileText },
  { key: 'docs', label: 'Docs', Icon: FileText },
  { key: 'audio', label: 'Audio', Icon: Music },
  { key: 'other', label: 'Other', Icon: File },
];

interface PendingFolderDraft {
  kind: 'saf' | 'ios_picked_dir' | 'ios_docs' | 'picked_collection';
  folder?: BackupFolderSource;
  docDraft?: PendingDocumentImportDraft;
  collectionDraft?: PendingCollectionImportDraft;
  folderName: string;
  editableName: boolean;
  replaceFolderId?: string;
  filters: FolderTypeFilters;
}

interface RecoveryContextState {
  folder: BackupFolderSource | null;
  isCancelledPrompt: boolean;
  errorMessage?: string;
}

function summarizeFolderFilters(filters?: FolderTypeFilters): string {
  const f = filters ?? DEFAULT_FOLDER_FILTERS;
  const active: string[] = [];
  if (f.photos) active.push('Photos');
  if (f.videos) active.push('Videos');
  if (f.pdfs) active.push('PDFs');
  if (f.docs) active.push('Docs');
  if (f.audio) active.push('Audio');
  if (f.other) active.push('Other');
  return active.length > 0 ? active.join(', ') : 'No file types selected';
}

function hasAnyFilterEnabled(filters: FolderTypeFilters): boolean {
  return (
    filters.photos ||
    filters.videos ||
    filters.pdfs ||
    filters.docs ||
    filters.audio ||
    filters.other
  );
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
  const [confirmingDraft, setConfirmingDraft] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [mediaAccessStatus, setMediaAccessStatus] = useState<MediaLibraryAccessStatus>({
    granted: true,
    accessPrivileges: 'all',
  });
  const [discoveredFolders, setDiscoveredFolders] = useState<BackupFolderSource[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedFolderId, setExpandedFolderId] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [addSourceModalOpen, setAddSourceModalOpen] = useState(false);
  const [pendingFolderDraft, setPendingFolderDraft] = useState<PendingFolderDraft | null>(null);
  const [recoveryContext, setRecoveryContext] = useState<RecoveryContextState | null>(null);

  const statsMap = new Map<string, FolderBackupStats>();
  for (const st of folderStats.length > 0 ? folderStats : config.lastFolderStats || []) {
    statsMap.set(st.folderId, st);
  }

  const refreshMediaAccessStatus = async () => {
    const status = await getMediaLibraryAccessStatus();
    setMediaAccessStatus(status);
    return status;
  };

  const runScan = async (seedFolders?: BackupFolderSource[]) => {
    setScanning(true);
    setScanError(null);
    setPermissionDenied(false);
    try {
      const existing =
        seedFolders ?? (discoveredFolders.length > 0 ? discoveredFolders : config.selectedFolders ?? []);
      const existingFilterMap = new Map(existing.map((f) => [f.id, f.filters]));
      const res = await scanDeviceFoldersForBackup(existing);
      await refreshMediaAccessStatus();
      setPermissionDenied(!res.permissionGranted && res.folders.length === 0);

      const merged = res.folders.map((f) => ({
        ...f,
        filters: f.filters ?? existingFilterMap.get(f.id) ?? { ...DEFAULT_FOLDER_FILTERS },
      }));
      for (const saved of existing) {
        if (!merged.some((m) => m.id === saved.id)) {
          merged.push({
            ...saved,
            filters: saved.filters ?? { ...DEFAULT_FOLDER_FILTERS },
          });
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
    const saved = (config.selectedFolders || []).map((f) => ({
      ...f,
      filters: f.filters ?? { ...DEFAULT_FOLDER_FILTERS },
    }));
    setDiscoveredFolders(saved);
    setSelectedIds(saved.map((f) => f.id));
    setPendingFolderDraft(null);
    setAddSourceModalOpen(false);
    setRecoveryContext(null);
    setScanError(null);
    void refreshMediaAccessStatus();
  }, [visible]);

  const toggleFolder = (folderId: string) => {
    setSelectedIds((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId]
    );
  };

  const toggleExistingFolderFilter = (folderId: string, key: FilterKey) => {
    setDiscoveredFolders((prev) =>
      prev.map((folder) => {
        if (folder.id !== folderId) return folder;
        const current = folder.filters ?? { ...DEFAULT_FOLDER_FILTERS };
        return {
          ...folder,
          filters: { ...current, [key]: !current[key] },
        };
      })
    );
  };

  const replaceFolderInStateAndConfig = async (
    oldFolderId: string,
    replacement: BackupFolderSource
  ) => {
    const nextDiscovered = [
      replacement,
      ...discoveredFolders.filter((f) => f.id !== replacement.id && f.id !== oldFolderId),
    ];
    const nextSelectedIds = (() => {
      const cleaned = selectedIds.filter((id) => id !== oldFolderId);
      return cleaned.includes(replacement.id) ? cleaned : [...cleaned, replacement.id];
    })();
    setDiscoveredFolders(nextDiscovered);
    setSelectedIds(nextSelectedIds);

    const nextSelectedFolders = nextDiscovered.filter((f) => nextSelectedIds.includes(f.id));
    await onUpdateConfig({
      selectedFolders: nextSelectedFolders,
      selectedAlbums: nextSelectedFolders
        .filter((f) => f.kind === 'media_album')
        .map((f) => f.id),
    });
  };

  const handlePickAndroidSafFolder = async (replaceFolder?: BackupFolderSource | null) => {
    setAddSourceModalOpen(false);
    try {
      const outcome = await pickCustomBackupFolderAndroidWithOutcome();
      if (outcome.error || outcome.cancelled || !outcome.folder) {
        setRecoveryContext({
          folder: replaceFolder ?? null,
          isCancelledPrompt: !replaceFolder,
          errorMessage:
            outcome.error ||
            (replaceFolder
              ? 'Folder re-selection was cancelled. Pick a subfolder inside Download/Documents, or pick files directly below.'
              : 'Android blocks top-level Download/root folders. Pick a subfolder inside Download, choose Documents/Pictures, or pick files directly below.'),
        });
        return;
      }

      if (replaceFolder) {
        const updatedPicked: BackupFolderSource = {
          ...outcome.folder,
          filters: replaceFolder.filters ?? { ...DEFAULT_FOLDER_FILTERS },
        };
        await replaceFolderInStateAndConfig(replaceFolder.id, updatedPicked);
        setRecoveryContext(null);
        return;
      }

      const existing = discoveredFolders.find((f) => f.id === outcome.folder?.id);
      setPendingFolderDraft({
        kind: 'saf',
        folder: outcome.folder,
        folderName: outcome.folder.name,
        editableName: false,
        filters: existing?.filters ? { ...existing.filters } : { ...DEFAULT_FOLDER_FILTERS },
      });
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to add device folder.');
    }
  };

  const handlePickIosExternalFolder = async (replaceFolder?: BackupFolderSource | null) => {
    setAddSourceModalOpen(false);
    try {
      const outcome = await pickExternalDirectoryIos();
      if (outcome.error || outcome.cancelled || !outcome.folder) {
        if (outcome.error || replaceFolder) {
          setRecoveryContext({
            folder: replaceFolder ?? null,
            isCancelledPrompt: !replaceFolder,
            errorMessage:
              outcome.error ||
              'Folder selection cancelled. You can re-select a folder or import files directly below.',
          });
        }
        return;
      }

      if (replaceFolder) {
        const updatedPicked: BackupFolderSource = {
          ...outcome.folder,
          filters: replaceFolder.filters ?? { ...DEFAULT_FOLDER_FILTERS },
        };
        await replaceFolderInStateAndConfig(replaceFolder.id, updatedPicked);
        setRecoveryContext(null);
        return;
      }

      const existing = discoveredFolders.find((f) => f.id === outcome.folder?.id);
      setPendingFolderDraft({
        kind: 'ios_picked_dir',
        folder: outcome.folder,
        folderName: outcome.folder.name,
        editableName: false,
        filters: existing?.filters ? { ...existing.filters } : { ...DEFAULT_FOLDER_FILTERS },
      });
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to pick iOS folder.');
    }
  };

  const handlePickDocumentsCollection = async (replaceFolder?: BackupFolderSource | null) => {
    setAddSourceModalOpen(false);
    try {
      const defaultName =
        replaceFolder?.name || (Platform.OS === 'android' ? 'Downloads' : 'Documents Backup');
      if (Platform.OS === 'ios' && !replaceFolder) {
        const draft = await pickDocumentsDraft(defaultName);
        if (!draft) return;
        setPendingFolderDraft({
          kind: 'ios_docs',
          docDraft: draft,
          folderName: draft.folderName,
          editableName: true,
          filters: { ...DEFAULT_FOLDER_FILTERS },
        });
        return;
      }

      const collectionDraft = await pickDocumentsCollectionDraft(defaultName);
      if (!collectionDraft) return;
      setRecoveryContext(null);
      setPendingFolderDraft({
        kind: 'picked_collection',
        collectionDraft,
        folderName: collectionDraft.folderName,
        editableName: true,
        replaceFolderId: replaceFolder?.id,
        filters: replaceFolder?.filters
          ? { ...replaceFolder.filters }
          : { ...DEFAULT_FOLDER_FILTERS },
      });
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to pick files.');
    }
  };

  const handlePickVisualMediaCollection = async (replaceFolder?: BackupFolderSource | null) => {
    setAddSourceModalOpen(false);
    try {
      const defaultName =
        replaceFolder?.name || (Platform.OS === 'android' ? 'Phone Media' : 'iOS Media');
      const collectionDraft = await pickVisualMediaCollectionDraft(defaultName);
      if (!collectionDraft) return;
      setRecoveryContext(null);
      setPendingFolderDraft({
        kind: 'picked_collection',
        collectionDraft,
        folderName: collectionDraft.folderName,
        editableName: true,
        replaceFolderId: replaceFolder?.id,
        filters: replaceFolder?.filters
          ? { ...replaceFolder.filters }
          : { photos: true, videos: true, pdfs: false, docs: false, audio: false, other: false },
      });
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Failed to pick photos or videos.');
    }
  };

  const handleManageMediaAccess = async () => {
    setAddSourceModalOpen(false);
    const status = await refreshMediaAccessStatus();
    if (status.accessPrivileges === 'limited' && Platform.OS === 'ios') {
      await presentIosLimitedPhotoPicker();
    } else if (!status.granted) {
      const granted = await requestAutoBackupPermission();
      if (!granted) {
        await openSystemAppSettings();
      }
    } else {
      await openSystemAppSettings();
    }
    setRecoveryContext(null);
    await runScan();
  };

  const handleRemoveBrokenFolder = async (folderId: string) => {
    const nextDiscovered = discoveredFolders.filter((f) => f.id !== folderId);
    const nextSelectedIds = selectedIds.filter((id) => id !== folderId);
    const nextSelectedFolders = nextDiscovered.filter((f) => nextSelectedIds.includes(f.id));
    setDiscoveredFolders(nextDiscovered);
    setSelectedIds(nextSelectedIds);
    setRecoveryContext(null);
    await onUpdateConfig({
      selectedFolders: nextSelectedFolders,
      selectedAlbums: nextSelectedFolders
        .filter((f) => f.kind === 'media_album')
        .map((f) => f.id),
    });
  };

  const handleCancelPendingDraft = () => {
    if (confirmingDraft) return;
    setPendingFolderDraft(null);
  };

  const handleConfirmPendingDraft = async () => {
    if (!pendingFolderDraft || confirmingDraft) return;
    if (!hasAnyFilterEnabled(pendingFolderDraft.filters)) return;

    setConfirmingDraft(true);
    setScanError(null);
    try {
      let finalizedFolder: BackupFolderSource | null = null;
      const targetName = pendingFolderDraft.folderName.trim() || 'Backup Folder';

      if (
        (pendingFolderDraft.kind === 'saf' || pendingFolderDraft.kind === 'ios_picked_dir') &&
        pendingFolderDraft.folder
      ) {
        finalizedFolder = {
          ...pendingFolderDraft.folder,
          filters: { ...pendingFolderDraft.filters },
        };
      } else if (pendingFolderDraft.kind === 'ios_docs' && pendingFolderDraft.docDraft) {
        finalizedFolder = await commitPickedDocumentsFolder(
          targetName,
          pendingFolderDraft.docDraft.assets,
          { ...pendingFolderDraft.filters }
        );
      } else if (
        pendingFolderDraft.kind === 'picked_collection' &&
        pendingFolderDraft.collectionDraft
      ) {
        const existingMatch = discoveredFolders.find(
          (f) =>
            f.kind === 'picked_collection' &&
            f.name.trim().toLowerCase() === targetName.toLowerCase()
        );
        finalizedFolder = await commitPickedCollectionFolder(
          targetName,
          pendingFolderDraft.collectionDraft.assets,
          { ...pendingFolderDraft.filters },
          existingMatch
        );
      }

      if (!finalizedFolder) {
        setPendingFolderDraft(null);
        return;
      }

      const replaceId = pendingFolderDraft.replaceFolderId;
      const nextDiscovered = [
        finalizedFolder,
        ...discoveredFolders.filter(
          (f) => f.id !== finalizedFolder.id && (!replaceId || f.id !== replaceId)
        ),
      ];
      const nextSelectedIds = (() => {
        const cleaned = replaceId ? selectedIds.filter((id) => id !== replaceId) : selectedIds;
        return cleaned.includes(finalizedFolder.id) ? cleaned : [...cleaned, finalizedFolder.id];
      })();
      const nextSelectedFolders = nextDiscovered.filter((f) => nextSelectedIds.includes(f.id));

      setDiscoveredFolders(nextDiscovered);
      setSelectedIds(nextSelectedIds);
      setPendingFolderDraft(null);

      await onUpdateConfig({
        selectedFolders: nextSelectedFolders,
        selectedAlbums: nextSelectedFolders
          .filter((f) => f.kind === 'media_album')
          .map((f) => f.id),
      });
      onClose();
      await onStartBackup(nextSelectedFolders);
    } catch (err) {
      setScanError((err as { message?: string })?.message || 'Unable to start folder backup.');
    } finally {
      setConfirmingDraft(false);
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

  const draftItemCount =
    pendingFolderDraft?.kind === 'saf' || pendingFolderDraft?.kind === 'ios_picked_dir'
      ? pendingFolderDraft.folder?.assetCount
      : pendingFolderDraft?.kind === 'ios_docs'
      ? pendingFolderDraft.docDraft?.assets.length
      : pendingFolderDraft?.collectionDraft?.assets.length;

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
                Phone Folder Scanner
              </Text>
              <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Add folders, pick files directly, or refresh albums
              </Text>
            </View>
            <Pressable
              onPress={() => void runScan()}
              disabled={scanning || running}
              accessibilityRole="button"
              accessibilityLabel="Rescan device folders"
              className="w-12 h-12 items-center justify-center rounded-xl mr-1"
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
              className="w-12 h-12 items-center justify-center rounded-xl"
            >
              <X size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView className="px-4 pt-3" contentContainerStyle={{ paddingBottom: 16 }}>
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

            <Pressable
              onPress={() => setAddSourceModalOpen(true)}
              disabled={running}
              accessibilityRole="button"
              accessibilityLabel="Add Folder or Files"
              className="flex-row items-center justify-center min-h-[48px] px-4 rounded-2xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 mb-3"
            >
              <FolderPlus size={18} color={colors.primary} />
              <Text className="text-sm font-semibold text-sky-700 dark:text-sky-300 ml-2">
                Add Folder or Pick Files
              </Text>
            </Pressable>

            {mediaAccessStatus.accessPrivileges === 'limited' && Platform.OS === 'ios' ? (
              <View className="bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-2xl p-3 mb-3 flex-row items-center justify-between">
                <View className="flex-1 mr-2">
                  <Text className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                    Limited Photo Library Access
                  </Text>
                  <Text className="text-[11px] text-sky-700 dark:text-sky-300 mt-0.5">
                    Only selected photos & videos are visible to scan.
                  </Text>
                </View>
                <Pressable
                  onPress={() => void handleManageMediaAccess()}
                  className="px-3 min-h-[40px] rounded-xl bg-sky-600 items-center justify-center"
                >
                  <Text className="text-xs font-semibold text-white">Manage</Text>
                </Pressable>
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
                  className="px-3 min-h-[40px] rounded-xl bg-rose-600 flex-row items-center justify-center"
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
              <View className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl p-3 mb-3 flex-row items-center justify-between">
                <Text className="text-xs text-amber-900 dark:text-amber-200 flex-1 mr-2">
                  Photo Library permission was denied. Allow photo access or add a folder above.
                </Text>
                <Pressable
                  onPress={() => void handleManageMediaAccess()}
                  className="px-3 min-h-[40px] rounded-xl bg-amber-600 items-center justify-center"
                >
                  <Text className="text-xs font-semibold text-white">Allow</Text>
                </Pressable>
              </View>
            ) : null}

            <View className="flex-row items-center justify-between mb-2">
              <Text className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Phone Folders ({discoveredFolders.length})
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
                  className="py-1.5 px-2.5 min-h-[36px] justify-center"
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
                  No folders added yet. Tap Add Folder or Pick Files above, or tap refresh to scan device albums.
                </Text>
              </View>
            ) : (
              discoveredFolders.map((folder) => {
                const isSelected = selectedIds.includes(folder.id);
                const isExpanded = expandedFolderId === folder.id;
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
                    : folder.kind === 'ios_picked_dir'
                    ? 'iOS Picked Folder'
                    : folder.kind === 'ios_files_dir'
                    ? 'iOS Files Folder'
                    : folder.kind === 'picked_collection'
                    ? 'Direct Selection'
                    : 'Media Album';
                const folderFilters = folder.filters ?? DEFAULT_FOLDER_FILTERS;

                return (
                  <View
                    key={folder.id}
                    className={`px-3.5 py-3 min-h-[56px] rounded-2xl mb-2 border ${
                      needsPermission
                        ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700'
                        : isSelected
                        ? 'bg-sky-50/70 dark:bg-sky-950/40 border-sky-300 dark:border-sky-700'
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <View className="flex-row items-center">
                      <Pressable
                        onPress={() => toggleFolder(folder.id)}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: isSelected }}
                        className="flex-1 flex-row items-center min-h-[44px]"
                      >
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
                          <Text
                            numberOfLines={1}
                            className="text-xs text-slate-500 dark:text-slate-400 mt-0.5"
                          >
                            {sourceTag}
                            {typeof folder.assetCount === 'number'
                              ? ` · ${folder.assetCount} items`
                              : ''}
                            {` · ${summarizeFolderFilters(folderFilters)}`}
                          </Text>
                        </View>
                      </Pressable>

                      <Pressable
                        onPress={() => setExpandedFolderId(isExpanded ? null : folder.id)}
                        className="px-2.5 py-2 min-h-[36px] justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ml-2"
                      >
                        <Text className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          {isExpanded ? 'Hide' : 'Types'}
                        </Text>
                      </Pressable>

                      {needsPermission ? (
                        <Pressable
                          onPress={() =>
                            setRecoveryContext({
                              folder,
                              isCancelledPrompt: false,
                            })
                          }
                          className="px-2.5 py-2 min-h-[36px] justify-center rounded-lg bg-amber-600 ml-2"
                        >
                          <Text className="text-[11px] font-semibold text-white">Re-grant</Text>
                        </Pressable>
                      ) : null}
                    </View>

                    {isExpanded ? (
                      <View className="flex-row flex-wrap gap-1.5 mt-2.5 pt-2.5 border-t border-slate-200/70 dark:border-slate-700">
                        {FILTER_OPTIONS.map(({ key, label, Icon }) => {
                          const enabled = folderFilters[key];
                          return (
                            <Pressable
                              key={key}
                              onPress={() => toggleExistingFolderFilter(folder.id, key)}
                              className={`flex-row items-center px-2.5 py-1.5 min-h-[36px] rounded-lg border ${
                                enabled
                                  ? 'bg-sky-700 border-sky-500'
                                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              {enabled ? (
                                <Check size={12} color="#FFFFFF" />
                              ) : (
                                <Icon size={12} color={colors.textSecondary} />
                              )}
                              <Text
                                className={`text-[11px] font-semibold ml-1 ${
                                  enabled ? 'text-white' : 'text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                {label}
                              </Text>
                            </Pressable>
                          );
                        })}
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
                  </View>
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

      {/* Add Backup Source Chooser Modal */}
      <Modal
        visible={addSourceModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAddSourceModalOpen(false)}
      >
        <View className="flex-1 bg-slate-950/75 items-center justify-center px-5">
          <View className="w-full max-w-[440px] bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800">
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-base font-bold text-slate-900 dark:text-slate-50">
                Add Backup Source
              </Text>
              <Pressable
                onPress={() => setAddSourceModalOpen(false)}
                accessibilityLabel="Close add backup source dialog"
                className="w-10 h-10 items-center justify-center rounded-xl"
              >
                <X size={18} color={colors.textSecondary} />
              </Pressable>
            </View>

            {Platform.OS === 'android' ? (
              <>
                <View className="bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 rounded-2xl p-3 mb-3 flex-row items-start">
                  <ShieldAlert size={16} color={colors.primary} style={{ marginTop: 2 }} />
                  <Text className="text-xs text-slate-700 dark:text-slate-300 ml-2 flex-1 leading-4">
                    Android blocks selecting the top-level Download folder for privacy. Pick a subfolder inside Download, choose Documents/Pictures, or pick files directly below.
                  </Text>
                </View>

                <Pressable
                  onPress={() => void handlePickAndroidSafFolder(null)}
                  className="flex-row items-center min-h-[56px] px-3.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mb-2.5"
                >
                  <FolderOpen size={20} color={colors.primary} />
                  <View className="flex-1 ml-3">
                    <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                      Choose Phone Folder (SAF)
                    </Text>
                    <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pick a subfolder inside Download, Documents, or Pictures
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => void handlePickDocumentsCollection(null)}
                  className="flex-row items-center min-h-[56px] px-3.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mb-2.5"
                >
                  <FileUp size={20} color={colors.primary} />
                  <View className="flex-1 ml-3">
                    <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                      Pick Files from Downloads & Docs
                    </Text>
                    <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                      Select multiple files inside restricted Download without folder access
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => void handlePickVisualMediaCollection(null)}
                  className="flex-row items-center min-h-[56px] px-3.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mb-1"
                >
                  <ImagePlus size={20} color={colors.primary} />
                  <View className="flex-1 ml-3">
                    <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                      Pick Photos & Videos (Photo Picker)
                    </Text>
                    <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                      Select photos and videos directly with zero broad storage permissions
                    </Text>
                  </View>
                </Pressable>
              </>
            ) : (
              <>
                <Pressable
                  onPress={() => void handlePickIosExternalFolder(null)}
                  className="flex-row items-center min-h-[56px] px-3.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mb-2.5"
                >
                  <FolderOpen size={20} color={colors.primary} />
                  <View className="flex-1 ml-3">
                    <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                      Pick iOS Folder (Files / iCloud Drive)
                    </Text>
                    <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                      Choose any folder from On My iPhone or iCloud Drive
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => void handlePickDocumentsCollection(null)}
                  className="flex-row items-center min-h-[56px] px-3.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mb-2.5"
                >
                  <FileUp size={20} color={colors.primary} />
                  <View className="flex-1 ml-3">
                    <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                      Import Files into Named Folder
                    </Text>
                    <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pick files from iOS Files and save them into a named backup folder
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => void handlePickVisualMediaCollection(null)}
                  className="flex-row items-center min-h-[56px] px-3.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mb-2.5"
                >
                  <ImagePlus size={20} color={colors.primary} />
                  <View className="flex-1 ml-3">
                    <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                      Pick Photos & Videos (Photo Library)
                    </Text>
                    <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                      Select specific photos and videos directly into a backup collection
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => void handleManageMediaAccess()}
                  className="flex-row items-center min-h-[56px] px-3.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mb-1"
                >
                  <Settings size={20} color={colors.primary} />
                  <View className="flex-1 ml-3">
                    <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                      Manage Photo Albums & Access
                    </Text>
                    <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                      {mediaAccessStatus.accessPrivileges === 'limited'
                        ? 'Update Limited Photo Library selection'
                        : 'Open iOS Photo Library permissions & refresh albums'}
                    </Text>
                  </View>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* Guided Folder Recovery Modal */}
      <Modal
        visible={recoveryContext !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRecoveryContext(null)}
      >
        <View className="flex-1 bg-slate-950/75 items-center justify-center px-5">
          <View className="w-full max-w-[440px] bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800">
            <View className="flex-row items-center mb-2">
              <ShieldAlert size={20} color={colors.warning} />
              <Text className="text-base font-bold text-slate-900 dark:text-slate-50 ml-2 flex-1">
                {recoveryContext?.isCancelledPrompt
                  ? "Can't Access That Folder?"
                  : 'Restore Folder Access'}
              </Text>
              <Pressable
                onPress={() => setRecoveryContext(null)}
                className="w-10 h-10 items-center justify-center rounded-xl"
              >
                <X size={18} color={colors.textSecondary} />
              </Pressable>
            </View>

            {recoveryContext?.folder ? (
              <Text className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1">
                {recoveryContext.folder.name}
              </Text>
            ) : null}

            <Text className="text-xs text-slate-600 dark:text-slate-300 leading-4 mb-4">
              {recoveryContext?.errorMessage ||
                recoveryContext?.folder?.lastError ||
                (Platform.OS === 'android'
                  ? 'Android blocks top-level Download folders or may expire access after updates. Re-select a subfolder inside Download/Documents, or pick files directly below.'
                  : 'Access to this folder expired or is restricted. Re-select the folder, pick files directly, or adjust Photo Library permissions.')}
            </Text>

            {recoveryContext?.folder?.kind === 'media_album' ? (
              <Pressable
                onPress={() => void handleManageMediaAccess()}
                className="min-h-[48px] rounded-2xl bg-sky-600 items-center justify-center mb-2.5 px-4"
              >
                <Text className="text-sm font-semibold text-white">
                  {mediaAccessStatus.accessPrivileges === 'limited'
                    ? 'Manage Limited Photos'
                    : 'Allow Photo Library Access'}
                </Text>
              </Pressable>
            ) : Platform.OS === 'android' ? (
              <Pressable
                onPress={() => void handlePickAndroidSafFolder(recoveryContext?.folder)}
                className="min-h-[48px] rounded-2xl bg-sky-600 items-center justify-center mb-2.5 px-4"
              >
                <Text className="text-sm font-semibold text-white">
                  {recoveryContext?.folder ? 'Re-select Subfolder' : 'Choose Another Folder'}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={() => void handlePickIosExternalFolder(recoveryContext?.folder)}
                className="min-h-[48px] rounded-2xl bg-sky-600 items-center justify-center mb-2.5 px-4"
              >
                <Text className="text-sm font-semibold text-white">
                  Re-select iOS Folder
                </Text>
              </Pressable>
            )}

            <Pressable
              onPress={() => void handlePickDocumentsCollection(recoveryContext?.folder)}
              className="min-h-[48px] rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 items-center justify-center mb-2.5 px-4"
            >
              <Text className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                Pick Files Directly
              </Text>
            </Pressable>

            <Pressable
              onPress={() => void handlePickVisualMediaCollection(recoveryContext?.folder)}
              className="min-h-[48px] rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 items-center justify-center mb-2.5 px-4"
            >
              <Text className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                Pick Photos & Videos Directly
              </Text>
            </Pressable>

            {recoveryContext?.folder ? (
              <Pressable
                onPress={() =>
                  recoveryContext.folder && void handleRemoveBrokenFolder(recoveryContext.folder.id)
                }
                className="min-h-[48px] rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 items-center justify-center px-4"
              >
                <Text className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                  Remove Broken Folder
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>

      {/* Per-folder File Types & Confirm Modal */}
      <Modal
        visible={pendingFolderDraft !== null}
        transparent
        animationType="fade"
        onRequestClose={handleCancelPendingDraft}
      >
        <View className="flex-1 bg-slate-950/75 items-center justify-center px-5">
          <View className="w-full max-w-[440px] bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800">
            <View className="flex-row items-center mb-2">
              <Folder size={20} color={colors.primary} />
              <Text className="text-base font-bold text-slate-900 dark:text-slate-50 ml-2 flex-1">
                Configure Folder Backup
              </Text>
            </View>

            {pendingFolderDraft?.editableName ? (
              <View className="mt-1">
                <Text className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Cloud Folder Name
                </Text>
                <TextInput
                  value={pendingFolderDraft.folderName}
                  onChangeText={(text) =>
                    setPendingFolderDraft((prev) =>
                      prev ? { ...prev, folderName: text } : null
                    )
                  }
                  placeholder="Folder Name"
                  placeholderTextColor={colors.textMuted}
                  className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-slate-50"
                />
              </View>
            ) : (
              <Text className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {pendingFolderDraft?.folderName || 'Device Folder'}
              </Text>
            )}

            {typeof draftItemCount === 'number' ? (
              <Text className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {draftItemCount} item{draftItemCount === 1 ? '' : 's'} detected
              </Text>
            ) : null}

            <Text className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-4 mb-2">
              Choose which file types to scan & back up from this folder:
            </Text>

            <View className="flex-row justify-end gap-3 mb-2">
              <Pressable
                onPress={() =>
                  setPendingFolderDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          filters: {
                            photos: true,
                            videos: true,
                            pdfs: true,
                            docs: true,
                            audio: true,
                            other: true,
                          },
                        }
                      : null
                  )
                }
                className="py-1 px-2"
              >
                <Text className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                  Select All
                </Text>
              </Pressable>
              <Pressable
                onPress={() =>
                  setPendingFolderDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          filters: {
                            photos: false,
                            videos: false,
                            pdfs: false,
                            docs: false,
                            audio: false,
                            other: false,
                          },
                        }
                      : null
                  )
                }
                className="py-1 px-2"
              >
                <Text className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Clear All
                </Text>
              </Pressable>
            </View>

            <View className="flex-row flex-wrap gap-2 mb-4">
              {FILTER_OPTIONS.map(({ key, label, Icon }) => {
                const enabled = Boolean(pendingFolderDraft?.filters[key]);
                return (
                  <Pressable
                    key={key}
                    onPress={() =>
                      setPendingFolderDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              filters: {
                                ...prev.filters,
                                [key]: !prev.filters[key],
                              },
                            }
                          : null
                      )
                    }
                    className={`flex-row items-center px-3 min-h-[42px] rounded-xl border ${
                      enabled
                        ? 'bg-sky-700 border-sky-500'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {enabled ? (
                      <Check size={14} color="#FFFFFF" />
                    ) : (
                      <Icon size={14} color={colors.textSecondary} />
                    )}
                    <Text
                      className={`text-xs font-semibold ml-1.5 ${
                        enabled ? 'text-white' : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {pendingFolderDraft && !hasAnyFilterEnabled(pendingFolderDraft.filters) ? (
              <Text className="text-xs text-amber-700 dark:text-amber-300 mb-3">
                Select at least one file type to continue.
              </Text>
            ) : null}

            <View className="flex-row gap-2.5">
              <Pressable
                onPress={handleCancelPendingDraft}
                disabled={confirmingDraft}
                className="flex-1 min-h-[48px] rounded-2xl border border-slate-200 dark:border-slate-700 items-center justify-center"
              >
                <Text className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void handleConfirmPendingDraft()}
                disabled={
                  confirmingDraft ||
                  !pendingFolderDraft ||
                  !hasAnyFilterEnabled(pendingFolderDraft.filters)
                }
                className={`flex-1 min-h-[48px] rounded-2xl items-center justify-center ${
                  confirmingDraft ||
                  !pendingFolderDraft ||
                  !hasAnyFilterEnabled(pendingFolderDraft.filters)
                    ? 'bg-slate-300 dark:bg-slate-700'
                    : 'bg-sky-600 dark:bg-sky-500'
                }`}
              >
                {confirmingDraft ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text className="text-sm font-semibold text-white">Scan and Back Up</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </Modal>
  );
}

