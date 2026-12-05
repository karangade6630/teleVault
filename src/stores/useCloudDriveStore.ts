import { create } from 'zustand';
import {
  CustomMetadataMap,
  FileCategory,
  LifecycleRule,
  serializeCaptionMetadata,
  SortDirection,
  SortField,
  TELEGRAM_FILE_PART_SIZE_BYTES,
} from '../lib/metadata';
import {
  applyDeletedTelegramMessageIds,
  CloudFileRecord,
  computeAccountUploadLimits,
  DEFAULT_LOCAL_METADATA_LIMIT,
  evaluateLifecycleRules,
  planLruCacheEviction,
  pruneLocalFileMetadata,
  reconcileChannelSync,
  RemoteTelegramMessage,
  sanitizeLocalMetadataLimit,
  TelegramAccountLimits,
  TombstoneRecord,
  VirtualFolder,
} from '../lib/syncEngine';
import {
  clearCachedFileBlobs,
  clearEntireLocalVault,
  createEmptyVaultSnapshot,
  DEFAULT_VISIBLE_COLUMNS,
  loadCachedFileBlob,
  loadEncryptedSession,
  loadEncryptedVaultSnapshot,
  loadLocalMetadataLimit,
  ObjectTableColumn,
  PersistedSession,
  saveCachedFileBlob,
  saveEncryptedSession,
  saveEncryptedVaultSnapshot,
  saveLocalMetadataLimit,
} from '../services/localSqlVault';
import {
  createRealStorageChannel,
  deleteRealChannelMessages,
  discoverRealStorageChannel,
  downloadRealFileFromChannel,
  fetchChannelRecoveryMetadata,
  fetchRealAccountLimits,
  fetchRealChannelMessagesPage,
  fetchRealChannelStateAndDiff,
  logoutRealTelegram,
  publishRealChannelCaption,
  restoreRealSession,
  searchRealChannelMessages,
  sendRealPhoneCode,
  signInWithRealOtp,
  subscribeToChannelUpdates,
  uploadRealFileToChannel,
  verifyRealChannelAccessible,
  verifyRealTwoFactorPassword,
} from '../services/telegramWebClient';

export type AuthScreenStep =
  | 'booting'
  | 'welcome'
  | 'phone'
  | 'otp'
  | 'two_factor'
  | 'auth_success'
  | 'channel_onboarding'
  | 'ready';

export type NavTab = 'dashboard' | 'files' | 'uploads' | 'search' | 'sync' | 'settings';

export interface TransferItem {
  id: string;
  fileId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  folderId: string;
  transferType: 'upload' | 'download';
  progress: number;
  speedBytesPerSec: number;
  remainingBytes: number;
  status: 'queued' | 'active' | 'paused' | 'completed' | 'failed' | 'cancelled';
  errorMessage: string | null;
  partsUploaded: number;
  totalParts: number;
  sourceFile?: File;
}

interface CloudDriveState {
  authStep: AuthScreenStep;
  activeTab: NavTab;
  session: PersistedSession | null;
  pendingPhone: string;
  pendingPhoneCodeHash: string;
  authError: string | null;
  authLoading: boolean;
  channelError: string | null;
  channelDeferred: boolean;

  folders: VirtualFolder[];
  files: CloudFileRecord[];
  tombstones: TombstoneRecord[];
  remoteMessages: RemoteTelegramMessage[];
  lastSyncedMessageId: number;
  channelPts: number;
  lastSyncAt: string | null;
  syncing: boolean;
  syncNotice: string | null;
  remoteSearchResults: CloudFileRecord[];
  searchingRemote: boolean;

  currentFolderId: string | null;
  searchQuery: string;
  filterCategory: FileCategory;
  sortField: SortField;
  sortDirection: SortDirection;
  previewFileId: string | null;
  inspectedFileId: string | null;
  selectedFileIds: string[];
  visibleColumns: ObjectTableColumn[];
  lifecycleRules: LifecycleRule[];

  transfers: TransferItem[];
  accountLimits: TelegramAccountLimits;
  cachedFileIds: string[];
  lruCacheBytes: number;
  maxLruCacheBytes: number;
  localMetadataLimit: number;
  hasMoreRemote: boolean;
  oldestLoadedMessageId: number | null;
  loadingMoreFiles: boolean;
  uploadNotice: string | null;

  bootstrapApp: () => Promise<void>;
  setAuthStep: (step: AuthScreenStep) => void;
  setActiveTab: (tab: NavTab) => void;
  setCurrentFolderId: (folderId: string | null) => void;
  setSearchQuery: (q: string) => void;
  setFilterCategory: (cat: FileCategory) => void;
  setSort: (field: SortField, direction: SortDirection) => void;
  setPreviewFileId: (fileId: string | null) => void;
  setInspectedFileId: (fileId: string | null) => void;
  toggleSelectFile: (fileId: string) => void;
  selectAllFiles: (fileIds: string[]) => void;
  clearSelection: () => void;
  toggleVisibleColumn: (column: ObjectTableColumn) => Promise<void>;

  requestOtp: (phone: string) => Promise<boolean>;
  verifyOtp: (code: string) => Promise<boolean>;
  verifyTwoFactor: (password: string) => Promise<boolean>;
  createPrivateChannel: (title: string) => Promise<boolean>;
  deferChannelOnboarding: () => Promise<void>;

  createFolder: (name: string, parentId: string | null) => Promise<VirtualFolder | null>;
  renameFolder: (folderId: string, newName: string) => Promise<void>;
  deleteFolder: (folderId: string) => Promise<void>;

  queueUploadFiles: (fileList: File[], folderId: string | null) => Promise<void>;
  queueUploadFolderFiles: (fileList: File[], baseFolderId: string | null) => Promise<void>;
  cancelTransfer: (transferId: string) => void;
  retryTransfer: (transferId: string) => void;
  dismissTransfer: (transferId: string) => void;
  clearUploadNotice: () => void;

  renameFile: (fileId: string, newName: string) => Promise<void>;
  moveFile: (fileId: string, targetFolderId: string) => Promise<void>;
  deleteFile: (fileId: string) => Promise<void>;
  restoreFile: (fileId: string) => Promise<void>;
  purgeDeletedFile: (fileId: string) => Promise<void>;
  updateObjectMetadata: (
    fileId: string,
    updates: {
      mimeType?: string;
      cacheControl?: string;
      customMetadata?: CustomMetadataMap;
      temporaryHold?: boolean;
    }
  ) => Promise<void>;
  toggleObjectHold: (fileId: string, hold: boolean) => Promise<void>;
  batchMoveFiles: (fileIds: string[], targetFolderId: string) => Promise<void>;
  batchSetHold: (fileIds: string[], hold: boolean) => Promise<void>;
  batchDeleteFiles: (fileIds: string[]) => Promise<void>;
  batchDownloadFiles: (fileIds: string[]) => Promise<void>;
  downloadFile: (fileId: string) => Promise<void>;

  addLifecycleRule: (folderId: string, folderName: string, expireAfterDays: number) => Promise<void>;
  toggleLifecycleRule: (ruleId: string) => Promise<void>;
  deleteLifecycleRule: (ruleId: string) => Promise<void>;
  applyLifecycleRulesNow: () => Promise<void>;

  runSync: (fullResync?: boolean) => Promise<void>;
  loadMoreFiles: () => Promise<void>;
  searchChannelRemote: (query: string) => Promise<void>;
  includeRemoteFileInSession: (file: CloudFileRecord) => void;
  setLocalMetadataLimit: (limit: number) => Promise<void>;
  pruneMetadataToLimit: () => Promise<void>;
  clearLocalCache: () => Promise<void>;
  logout: () => Promise<void>;
}

const activeAbortControllers = new Map<string, AbortController>();
const IDLE_PRUNE_MS = 2 * 60 * 1000;
let idlePruneTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleListenersRegistered = false;
let unsubscribeChannelUpdates: (() => void) | null = null;

function attachChannelListener(
  channelId: string,
  get: () => CloudDriveState,
  set: (partial: Partial<CloudDriveState> | ((state: CloudDriveState) => Partial<CloudDriveState>)) => void
) {
  if (unsubscribeChannelUpdates) {
    unsubscribeChannelUpdates();
    unsubscribeChannelUpdates = null;
  }

  unsubscribeChannelUpdates = subscribeToChannelUpdates(channelId, {
    onNewMessage: (msg) => {
      const state = get();
      if (!state.session?.channel || String(state.session.channel.channelId) !== String(channelId)) {
        return;
      }
      if (state.remoteMessages.some((m) => m.messageId === msg.messageId)) {
        return;
      }
      const reconciled = reconcileChannelSync({
        localFolders: state.folders,
        localFiles: state.files,
        localTombstones: state.tombstones,
        remoteMessages: [msg],
        lastSyncedMessageId: state.lastSyncedMessageId,
      });
      const thumbMap = new Map(state.files.map((f) => [f.id, f.thumbnailDataUrl]));
      const merged = reconciled.files.map((f) => ({
        ...f,
        thumbnailDataUrl: f.thumbnailDataUrl ?? thumbMap.get(f.id) ?? null,
      }));
      const pruned = pruneLocalFileMetadata(merged, state.localMetadataLimit);
      set({
        folders: reconciled.folders,
        files: pruned.keptFiles,
        tombstones: reconciled.tombstones,
        remoteMessages: [...state.remoteMessages, msg].slice(
          -Math.max(state.localMetadataLimit * 2, 100)
        ),
        lastSyncedMessageId: reconciled.highestMessageId,
        lastSyncAt: new Date().toISOString(),
        hasMoreRemote: Boolean(state.hasMoreRemote || pruned.prunedCount > 0),
        oldestLoadedMessageId: pruned.oldestKeptMessageId ?? state.oldestLoadedMessageId,
      });
      void persistVault(get());
    },
    onDeletedMessages: (deletedIds) => {
      const state = get();
      const afterDelete = applyDeletedTelegramMessageIds({
        files: state.files,
        tombstones: state.tombstones,
        deletedMessageIds: deletedIds,
      });
      if (afterDelete.removedCount === 0) return;
      const removedSet = new Set(afterDelete.removedFileIds);
      set({
        files: afterDelete.files,
        tombstones: afterDelete.tombstones,
        selectedFileIds: state.selectedFileIds.filter((id) => !removedSet.has(id)),
        previewFileId:
          state.previewFileId && removedSet.has(state.previewFileId) ? null : state.previewFileId,
        inspectedFileId:
          state.inspectedFileId && removedSet.has(state.inspectedFileId)
            ? null
            : state.inspectedFileId,
        syncNotice: `Removed ${afterDelete.removedCount} file(s) deleted inside Telegram.`,
      });
      void persistVault(get());
    },
  });
}

function scheduleIdlePrune(get: () => CloudDriveState) {
  if (idlePruneTimer) {
    clearTimeout(idlePruneTimer);
    idlePruneTimer = null;
  }
  const st = get();
  const activeCount = st.files.filter((f) => !f.deletedAt).length;
  if (activeCount <= st.localMetadataLimit) return;

  idlePruneTimer = setTimeout(() => {
    const current = get();
    const hasActiveUploads = current.transfers.some((t) => t.status === 'active');
    if (hasActiveUploads) {
      scheduleIdlePrune(get);
      return;
    }
    void current.pruneMetadataToLimit();
  }, IDLE_PRUNE_MS);
}

function registerLifecyclePruneHooks(get: () => CloudDriveState) {
  if (lifecycleListenersRegistered || typeof window === 'undefined') return;
  lifecycleListenersRegistered = true;
  const handleExit = () => {
    void get().pruneMetadataToLimit();
  };
  window.addEventListener('pagehide', handleExit);
  window.addEventListener('beforeunload', handleExit);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        handleExit();
      }
    });
  }
}

async function persistVault(state: CloudDriveState) {
  await saveEncryptedVaultSnapshot({
    folders: state.folders,
    files: state.files,
    tombstones: state.tombstones,
    remoteMessages: state.remoteMessages,
    lastSyncedMessageId: state.lastSyncedMessageId,
    channelPts: state.channelPts,
    lastSyncAt: state.lastSyncAt,
    lruCacheBytes: state.lruCacheBytes,
    cachedFileIds: state.cachedFileIds,
    localMetadataLimit: state.localMetadataLimit,
    hasMoreRemote: state.hasMoreRemote,
    oldestLoadedMessageId: state.oldestLoadedMessageId,
    lifecycleRules: state.lifecycleRules,
    visibleColumns: state.visibleColumns,
  });
}

async function generateThumbnailIfImage(file: File): Promise<string | null> {
  if (!file.type.startsWith('image/')) return null;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 320;
        const scale = Math.min(1, maxW / Math.max(1, img.width));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => resolve(null);
      img.src = String(reader.result);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export const useCloudDriveStore = create<CloudDriveState>((set, get) => ({
  authStep: 'booting',
  activeTab: 'dashboard',
  session: null,
  pendingPhone: '',
  pendingPhoneCodeHash: '',
  authError: null,
  authLoading: false,
  channelError: null,
  channelDeferred: false,

  folders: [],
  files: [],
  tombstones: [],
  remoteMessages: [],
  lastSyncedMessageId: 0,
  channelPts: 0,
  lastSyncAt: null,
  syncing: false,
  syncNotice: null,
  remoteSearchResults: [],
  searchingRemote: false,

  currentFolderId: null,
  searchQuery: '',
  filterCategory: 'all',
  sortField: 'date',
  sortDirection: 'desc',
  previewFileId: null,
  inspectedFileId: null,
  selectedFileIds: [],
  visibleColumns: DEFAULT_VISIBLE_COLUMNS,
  lifecycleRules: [],

  transfers: [],
  accountLimits: computeAccountUploadLimits({ isPremium: false }),
  cachedFileIds: [],
  lruCacheBytes: 0,
  maxLruCacheBytes: 256 * 1024 * 1024,
  localMetadataLimit: loadLocalMetadataLimit(),
  hasMoreRemote: false,
  oldestLoadedMessageId: null,
  loadingMoreFiles: false,
  uploadNotice: null,

  bootstrapApp: async () => {
    registerLifecyclePruneHooks(get);
    set({ authStep: 'booting', authError: null });
    const existingSession = await loadEncryptedSession();
    if (!existingSession || !existingSession.sessionString) {
      set({ authStep: 'welcome' });
      return;
    }

    try {
      const profile = await restoreRealSession(existingSession.sessionString);
      if (!profile) {
        await saveEncryptedSession(null);
        set({ authStep: 'welcome' });
        return;
      }

      let channel = existingSession.channel;
      let channelError: string | null = null;

      if (channel) {
        const accessible = await verifyRealChannelAccessible(channel);
        if (!accessible) {
          channel = await discoverRealStorageChannel(null);
          if (!channel) {
            channelError =
              'Your previously configured Telegram storage channel was not found or was deleted. Create a new private channel to continue.';
          }
        }
      } else if (!existingSession.channelDeferred) {
        channel = await discoverRealStorageChannel(null);
      }

      const updatedSession: PersistedSession = {
        ...existingSession,
        userId: profile.userId,
        phone: profile.phone || existingSession.phone,
        firstName: profile.firstName,
        username: profile.username,
        isPremium: profile.isPremium,
        channel,
      };
      await saveEncryptedSession(updatedSession);

      const vault = (await loadEncryptedVaultSnapshot()) ?? createEmptyVaultSnapshot();
      const savedLimit = sanitizeLocalMetadataLimit(
        vault.localMetadataLimit ?? loadLocalMetadataLimit() ?? DEFAULT_LOCAL_METADATA_LIMIT
      );
      const pruned = pruneLocalFileMetadata(vault.files, savedLimit);

      let limits = computeAccountUploadLimits({ isPremium: profile.isPremium });
      try {
        limits = await fetchRealAccountLimits(profile.isPremium);
      } catch {
        // Use conservative account default if GetConfig fails transiently
      }

      set({
        session: updatedSession,
        accountLimits: limits,
        folders: vault.folders,
        files: pruned.keptFiles,
        tombstones: vault.tombstones,
        remoteMessages: vault.remoteMessages,
        lastSyncedMessageId: vault.lastSyncedMessageId,
        channelPts: vault.channelPts ?? 0,
        lastSyncAt: vault.lastSyncAt,
        lruCacheBytes: vault.lruCacheBytes,
        cachedFileIds: vault.cachedFileIds,
        localMetadataLimit: savedLimit,
        hasMoreRemote: Boolean(vault.hasMoreRemote || pruned.prunedCount > 0),
        oldestLoadedMessageId: pruned.oldestKeptMessageId ?? vault.oldestLoadedMessageId ?? null,
        lifecycleRules: vault.lifecycleRules ?? [],
        visibleColumns: vault.visibleColumns ?? DEFAULT_VISIBLE_COLUMNS,
        channelDeferred: Boolean(updatedSession.channelDeferred),
        channelError,
        authStep:
          updatedSession.channel || updatedSession.channelDeferred ? 'ready' : 'channel_onboarding',
      });

      if (pruned.prunedCount > 0) {
        await persistVault(get());
      }

      if (updatedSession.channel) {
        attachChannelListener(updatedSession.channel.channelId, get, set);
        await get().runSync(vault.lastSyncedMessageId === 0);
      }
    } catch (err) {
      set({
        authError: err instanceof Error ? err.message : 'Unable to restore Telegram session.',
        authStep: 'welcome',
      });
    }
  },

  setAuthStep: (step) => set({ authStep: step, authError: null }),
  setActiveTab: (tab) => set({ activeTab: tab }),
  setCurrentFolderId: (folderId) => set({ currentFolderId: folderId, selectedFileIds: [] }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setFilterCategory: (cat) => set({ filterCategory: cat }),
  setSort: (field, direction) => set({ sortField: field, sortDirection: direction }),
  setPreviewFileId: (fileId) => set({ previewFileId: fileId }),
  setInspectedFileId: (fileId) => set({ inspectedFileId: fileId }),
  toggleSelectFile: (fileId) =>
    set((state) => ({
      selectedFileIds: state.selectedFileIds.includes(fileId)
        ? state.selectedFileIds.filter((id) => id !== fileId)
        : [...state.selectedFileIds, fileId],
    })),
  selectAllFiles: (fileIds) => set({ selectedFileIds: fileIds }),
  clearSelection: () => set({ selectedFileIds: [] }),
  toggleVisibleColumn: async (column) => {
    set((state) => {
      const exists = state.visibleColumns.includes(column);
      const next = exists
        ? state.visibleColumns.filter((c) => c !== column)
        : [...state.visibleColumns, column];
      return { visibleColumns: next };
    });
    await persistVault(get());
  },

  requestOtp: async (phone) => {
    const cleaned = phone.replace(/[^\d+]/g, '');
    if (!/^\+\d{7,15}$/.test(cleaned)) {
      set({ authError: 'Enter a valid international phone number including country code.' });
      return false;
    }

    set({ authLoading: true, authError: null });
    try {
      const { phoneCodeHash } = await sendRealPhoneCode(cleaned);
      set({
        pendingPhone: cleaned,
        pendingPhoneCodeHash: phoneCodeHash,
        authLoading: false,
        authStep: 'otp',
      });
      return true;
    } catch (err) {
      set({
        authLoading: false,
        authError: err instanceof Error ? err.message : 'Failed to send Telegram verification code.',
      });
      return false;
    }
  },

  verifyOtp: async (code) => {
    const trimmed = code.trim();
    if (!/^\d{4,6}$/.test(trimmed)) {
      set({ authError: 'Enter the verification code sent to your Telegram account.' });
      return false;
    }

    set({ authLoading: true, authError: null });
    try {
      const result = await signInWithRealOtp({
        phoneNumber: get().pendingPhone,
        phoneCodeHash: get().pendingPhoneCodeHash,
        code: trimmed,
      });

      if (result.requiresPassword) {
        set({ authLoading: false, authStep: 'two_factor' });
        return true;
      }

      if (!result.user || !result.sessionString) {
        throw new Error('Telegram sign-in did not return an authorized session.');
      }

      const discovered = await discoverRealStorageChannel(null);
      const session: PersistedSession = {
        userId: result.user.userId,
        phone: result.user.phone,
        firstName: result.user.firstName,
        username: result.user.username,
        isPremium: result.user.isPremium,
        sessionString: result.sessionString,
        channel: discovered,
        createdAt: new Date().toISOString(),
      };
      await saveEncryptedSession(session);

      let limits = computeAccountUploadLimits({ isPremium: result.user.isPremium });
      try {
        limits = await fetchRealAccountLimits(result.user.isPremium);
      } catch {
        // Ignore transient config failure
      }

      set({
        session,
        accountLimits: limits,
        authLoading: false,
        authStep: 'auth_success',
      });
      return true;
    } catch (err) {
      set({
        authLoading: false,
        authError: err instanceof Error ? err.message : 'Verification failed.',
      });
      return false;
    }
  },

  verifyTwoFactor: async (password) => {
    if (!password) {
      set({ authError: 'Enter your Telegram Two-Step Verification password.' });
      return false;
    }

    set({ authLoading: true, authError: null });
    try {
      const result = await verifyRealTwoFactorPassword(password);
      const discovered = await discoverRealStorageChannel(null);
      const session: PersistedSession = {
        userId: result.user.userId,
        phone: result.user.phone || get().pendingPhone,
        firstName: result.user.firstName,
        username: result.user.username,
        isPremium: result.user.isPremium,
        sessionString: result.sessionString,
        channel: discovered,
        createdAt: new Date().toISOString(),
      };
      await saveEncryptedSession(session);

      let limits = computeAccountUploadLimits({ isPremium: result.user.isPremium });
      try {
        limits = await fetchRealAccountLimits(result.user.isPremium);
      } catch {
        // Ignore transient config failure
      }

      set({
        session,
        accountLimits: limits,
        authLoading: false,
        authStep: 'auth_success',
      });
      return true;
    } catch (err) {
      set({
        authLoading: false,
        authError: err instanceof Error ? err.message : 'Two-step verification failed.',
      });
      return false;
    }
  },

  createPrivateChannel: async (title) => {
    const cleanTitle = title.trim() || 'My Cloud Storage';
    const currentSession = get().session;
    if (!currentSession) return false;

    set({ authLoading: true, channelError: null });
    try {
      const existing = await discoverRealStorageChannel(currentSession.channel, cleanTitle);
      const channel = existing ?? (await createRealStorageChannel(cleanTitle));

      const updatedSession: PersistedSession = {
        ...currentSession,
        channelDeferred: false,
        channel,
      };
      await saveEncryptedSession(updatedSession);

      const emptyVault = createEmptyVaultSnapshot();
      await saveEncryptedVaultSnapshot(emptyVault);

      set({
        session: updatedSession,
        channelDeferred: false,
        folders: emptyVault.folders,
        files: emptyVault.files,
        tombstones: emptyVault.tombstones,
        remoteMessages: emptyVault.remoteMessages,
        lastSyncedMessageId: 0,
        channelPts: 0,
        lastSyncAt: null,
        authLoading: false,
        authStep: 'ready',
      });

      attachChannelListener(channel.channelId, get, set);
      await get().runSync(true);
      return true;
    } catch (err) {
      set({
        authLoading: false,
        channelError: err instanceof Error ? err.message : 'Failed to create private Telegram channel.',
      });
      return false;
    }
  },

  deferChannelOnboarding: async () => {
    const currentSession = get().session;
    if (!currentSession) return;
    const updated = { ...currentSession, channelDeferred: true };
    await saveEncryptedSession(updated);
    set({ session: updated, channelDeferred: true, authStep: 'ready' });
  },

  createFolder: async (name, parentId) => {
    const clean = name.trim();
    const channel = get().session?.channel;
    if (!clean || !channel) return null;

    try {
      const now = new Date().toISOString();
      const folderId = `fld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const { caption } = serializeCaptionMetadata({
        schemaVersion: 1,
        type: 'folder',
        folderId,
        name: clean,
        parentId,
        createdAt: now,
        updatedAt: now,
      });

      const msgId = await publishRealChannelCaption(channel, caption);
      const newFolder: VirtualFolder = {
        id: folderId,
        name: clean,
        parentId,
        telegramMessageId: msgId,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        syncStatus: 'synced',
      };

      set((state) => ({
        folders: [...state.folders, newFolder],
        lastSyncedMessageId: Math.max(state.lastSyncedMessageId, msgId),
        lastSyncAt: now,
      }));
      await persistVault(get());
      return newFolder;
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : 'Failed to create virtual folder.',
      });
      return null;
    }
  },

  renameFolder: async (folderId, newName) => {
    const clean = newName.trim();
    const channel = get().session?.channel;
    const target = get().folders.find((f) => f.id === folderId);
    if (!clean || !channel || !target) return;

    try {
      const now = new Date().toISOString();
      const { caption } = serializeCaptionMetadata({
        schemaVersion: 1,
        type: 'folder',
        folderId,
        name: clean,
        parentId: target.parentId,
        createdAt: target.createdAt,
        updatedAt: now,
      });

      const msgId = await publishRealChannelCaption(channel, caption);
      set((state) => ({
        folders: state.folders.map((f) =>
          f.id === folderId ? { ...f, name: clean, updatedAt: now, telegramMessageId: msgId } : f
        ),
        lastSyncedMessageId: Math.max(state.lastSyncedMessageId, msgId),
        lastSyncAt: now,
      }));
      await persistVault(get());
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : 'Failed to rename folder.',
      });
    }
  },

  deleteFolder: async (folderId) => {
    const channel = get().session?.channel;
    if (!channel) return;

    const heldInFolder = get().files.some(
      (f) => !f.deletedAt && f.folderId === folderId && f.temporaryHold
    );
    if (heldInFolder) {
      set({
        syncNotice: 'Cannot delete folder while one or more objects inside have an active Temporary Hold.',
      });
      return;
    }

    try {
      const now = new Date().toISOString();
      const { caption } = serializeCaptionMetadata({
        schemaVersion: 1,
        type: 'tombstone',
        targetType: 'folder',
        targetId: folderId,
        deletedAt: now,
      });

      const msgId = await publishRealChannelCaption(channel, caption);
      set((state) => ({
        folders: state.folders.map((f) => (f.id === folderId ? { ...f, deletedAt: now } : f)),
        files: state.files.map((file) =>
          file.folderId === folderId ? { ...file, deletedAt: now } : file
        ),
        tombstones: [
          ...state.tombstones,
          { targetType: 'folder', targetId: folderId, deletedAt: now },
        ],
        currentFolderId: state.currentFolderId === folderId ? null : state.currentFolderId,
        lastSyncedMessageId: Math.max(state.lastSyncedMessageId, msgId),
        lastSyncAt: now,
      }));
      await persistVault(get());
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : 'Failed to delete folder.',
      });
    }
  },

  queueUploadFiles: async (fileList, folderId) => {
    const channel = get().session?.channel;
    if (!channel || fileList.length === 0) return;

    const targetFolder = folderId ?? get().currentFolderId ?? 'root';
    const maxBytes = get().accountLimits.maxUploadBytes;
    set({ uploadNotice: null });

    for (const file of fileList) {
      const transferId = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const fileId = `fil_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const totalParts = Math.max(1, Math.ceil(file.size / TELEGRAM_FILE_PART_SIZE_BYTES));

      if (file.size > maxBytes) {
        set((state) => ({
          transfers: [
            {
              id: transferId,
              fileId,
              fileName: file.name,
              mimeType: file.type || 'application/octet-stream',
              fileSize: file.size,
              folderId: targetFolder,
              transferType: 'upload',
              progress: 0,
              speedBytesPerSec: 0,
              remainingBytes: file.size,
              status: 'failed',
              errorMessage: `File exceeds your Telegram account's current limit (${Math.round(maxBytes / (1024 * 1024 * 1024))} GB).`,
              partsUploaded: 0,
              totalParts,
              sourceFile: file,
            },
            ...state.transfers,
          ],
        }));
        continue;
      }

      const controller = new AbortController();
      activeAbortControllers.set(transferId, controller);

      const item: TransferItem = {
        id: transferId,
        fileId,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        folderId: targetFolder,
        transferType: 'upload',
        progress: 0,
        speedBytesPerSec: 0,
        remainingBytes: file.size,
        status: 'active',
        errorMessage: null,
        partsUploaded: 0,
        totalParts,
        sourceFile: file,
      };

      set((state) => ({ transfers: [item, ...state.transfers] }));
      void runRealUploadTask(transferId, get, set);
    }
  },

  queueUploadFolderFiles: async (fileList, baseFolderId) => {
    const channel = get().session?.channel;
    if (!channel || fileList.length === 0) return;

    const rootTarget = baseFolderId ?? get().currentFolderId ?? 'root';
    const pathToFolderId = new Map<string, string>();

    const findOrCreateFolder = async (name: string, parentId: string | null): Promise<string> => {
      const cacheKey = `${parentId ?? 'root'}::${name}`;
      const cached = pathToFolderId.get(cacheKey);
      if (cached) return cached;

      const existing = get().folders.find(
        (f) => !f.deletedAt && f.parentId === parentId && f.name.toLowerCase() === name.toLowerCase()
      );
      if (existing) {
        pathToFolderId.set(cacheKey, existing.id);
        return existing.id;
      }

      const created = await get().createFolder(name, parentId);
      const id = created?.id ?? (parentId ?? 'root');
      pathToFolderId.set(cacheKey, id);
      return id;
    };

    const groupedByFolder = new Map<string, File[]>();
    for (const file of fileList) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const segments = rel.split('/').filter(Boolean);
      let currentParent: string | null = rootTarget === 'root' ? null : rootTarget;

      // All segments except final filename represent nested folders
      if (segments.length > 1) {
        for (let i = 0; i < segments.length - 1; i++) {
          currentParent = await findOrCreateFolder(segments[i], currentParent);
        }
      }

      const destFolder = currentParent ?? 'root';
      const bucket = groupedByFolder.get(destFolder) ?? [];
      bucket.push(file);
      groupedByFolder.set(destFolder, bucket);
    }

    for (const [folderId, filesInFolder] of groupedByFolder.entries()) {
      await get().queueUploadFiles(filesInFolder, folderId);
    }
  },

  cancelTransfer: (transferId) => {
    const controller = activeAbortControllers.get(transferId);
    if (controller) {
      controller.abort();
      activeAbortControllers.delete(transferId);
    }
    set((state) => ({
      transfers: state.transfers.map((t) =>
        t.id === transferId
          ? { ...t, status: 'cancelled', speedBytesPerSec: 0, errorMessage: null }
          : t
      ),
    }));
  },

  retryTransfer: (transferId) => {
    const existing = get().transfers.find((t) => t.id === transferId);
    if (!existing || (existing.status !== 'failed' && existing.status !== 'cancelled')) return;
    const controller = new AbortController();
    activeAbortControllers.set(transferId, controller);

    set((state) => ({
      transfers: state.transfers.map((t) =>
        t.id === transferId
          ? {
              ...t,
              status: 'active',
              errorMessage: null,
              progress: 0,
              partsUploaded: 0,
              remainingBytes: t.fileSize,
            }
          : t
      ),
    }));
    void runRealUploadTask(transferId, get, set);
  },

  dismissTransfer: (transferId) => {
    const controller = activeAbortControllers.get(transferId);
    if (controller) {
      controller.abort();
      activeAbortControllers.delete(transferId);
    }
    set((state) => ({
      transfers: state.transfers.filter((t) => t.id !== transferId),
    }));
  },

  clearUploadNotice: () => set({ uploadNotice: null }),

  renameFile: async (fileId, newName) => {
    const clean = newName.trim();
    const channel = get().session?.channel;
    const target = get().files.find((f) => f.id === fileId);
    if (!clean || !channel || !target) return;

    try {
      const now = new Date().toISOString();
      const { caption } = serializeCaptionMetadata({
        schemaVersion: 1,
        type: 'file',
        fileId: target.id,
        fileName: clean,
        folderId: target.folderId,
        mimeType: target.mimeType,
        fileSize: target.fileSize,
        checksum: target.checksum,
        uploadedAt: target.uploadedAt,
        updatedAt: now,
        cacheControl: target.cacheControl,
        customMetadata: target.customMetadata,
        temporaryHold: target.temporaryHold,
      });

      const msgId = await publishRealChannelCaption(channel, caption);
      set((state) => ({
        files: state.files.map((f) =>
          f.id === fileId ? { ...f, fileName: clean, updatedAt: now } : f
        ),
        lastSyncedMessageId: Math.max(state.lastSyncedMessageId, msgId),
        lastSyncAt: now,
      }));
      await persistVault(get());
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : 'Failed to rename file.',
      });
    }
  },

  moveFile: async (fileId, targetFolderId) => {
    const channel = get().session?.channel;
    const target = get().files.find((f) => f.id === fileId);
    if (!channel || !target) return;

    try {
      const now = new Date().toISOString();
      const { caption } = serializeCaptionMetadata({
        schemaVersion: 1,
        type: 'file',
        fileId: target.id,
        fileName: target.fileName,
        folderId: targetFolderId,
        mimeType: target.mimeType,
        fileSize: target.fileSize,
        checksum: target.checksum,
        uploadedAt: target.uploadedAt,
        updatedAt: now,
        cacheControl: target.cacheControl,
        customMetadata: target.customMetadata,
        temporaryHold: target.temporaryHold,
      });

      const msgId = await publishRealChannelCaption(channel, caption);
      set((state) => ({
        files: state.files.map((f) =>
          f.id === fileId ? { ...f, folderId: targetFolderId, updatedAt: now } : f
        ),
        lastSyncedMessageId: Math.max(state.lastSyncedMessageId, msgId),
        lastSyncAt: now,
      }));
      await persistVault(get());
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : 'Failed to move file.',
      });
      throw err;
    }
  },

  deleteFile: async (fileId) => {
    const channel = get().session?.channel;
    const target = get().files.find((f) => f.id === fileId);
    if (!channel || !target) return;
    if (target.temporaryHold) {
      set({
        syncNotice: `"${target.fileName}" has an active Temporary Hold. Release the hold in Object Details before deleting.`,
      });
      return;
    }

    try {
      const now = new Date().toISOString();
      const { caption } = serializeCaptionMetadata({
        schemaVersion: 1,
        type: 'tombstone',
        targetType: 'file',
        targetId: fileId,
        deletedAt: now,
      });

      const msgId = await publishRealChannelCaption(channel, caption);
      set((state) => ({
        files: state.files.map((f) => (f.id === fileId ? { ...f, deletedAt: now } : f)),
        tombstones: [...state.tombstones, { targetType: 'file', targetId: fileId, deletedAt: now }],
        previewFileId: state.previewFileId === fileId ? null : state.previewFileId,
        inspectedFileId: state.inspectedFileId === fileId ? null : state.inspectedFileId,
        selectedFileIds: state.selectedFileIds.filter((id) => id !== fileId),
        lastSyncedMessageId: Math.max(state.lastSyncedMessageId, msgId),
        lastSyncAt: now,
      }));
      await persistVault(get());
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : 'Failed to move file to Trash.',
      });
      throw err;
    }
  },

  restoreFile: async (fileId) => {
    const channel = get().session?.channel;
    const target = get().files.find((f) => f.id === fileId);
    if (!channel || !target) return;

    try {
      const now = new Date().toISOString();
      const { caption } = serializeCaptionMetadata({
        schemaVersion: 1,
        type: 'restore',
        targetType: 'file',
        targetId: fileId,
        restoredAt: now,
      });

      const msgId = await publishRealChannelCaption(channel, caption);
      set((state) => ({
        files: state.files.map((f) =>
          f.id === fileId ? { ...f, deletedAt: null, updatedAt: now } : f
        ),
        tombstones: state.tombstones.filter(
          (t) => !(t.targetType === 'file' && t.targetId === fileId)
        ),
        lastSyncedMessageId: Math.max(state.lastSyncedMessageId, msgId),
        lastSyncAt: now,
        syncNotice: `Restored "${target.fileName}" back to your storage bucket.`,
      }));
      await persistVault(get());
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : 'Failed to restore file.',
      });
    }
  },

  purgeDeletedFile: async (fileId) => {
    const channel = get().session?.channel;
    const target = get().files.find((f) => f.id === fileId);
    if (!target) return;
    if (target.temporaryHold) {
      set({
        syncNotice: `"${target.fileName}" has an active Temporary Hold. Release the hold before purging.`,
      });
      return;
    }

    try {
      if (channel && target.telegramMessageId > 0) {
        try {
          await deleteRealChannelMessages(channel, [target.telegramMessageId]);
        } catch {
          // Proceed with local purge if message was already removed in Telegram
        }
      }

      set((state) => ({
        files: state.files.filter((f) => f.id !== fileId),
        tombstones: state.tombstones.filter(
          (t) => !(t.targetType === 'file' && t.targetId === fileId)
        ),
        selectedFileIds: state.selectedFileIds.filter((id) => id !== fileId),
        inspectedFileId: state.inspectedFileId === fileId ? null : state.inspectedFileId,
        previewFileId: state.previewFileId === fileId ? null : state.previewFileId,
        syncNotice: `Permanently deleted "${target.fileName}" from Telegram channel and local trash.`,
      }));
      await persistVault(get());
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : 'Failed to purge file.',
      });
    }
  },

  updateObjectMetadata: async (fileId, updates) => {
    const channel = get().session?.channel;
    const target = get().files.find((f) => f.id === fileId);
    if (!channel || !target) return;

    try {
      const now = new Date().toISOString();
      const { caption } = serializeCaptionMetadata({
        schemaVersion: 1,
        type: 'object_meta',
        fileId,
        mimeType: updates.mimeType,
        cacheControl: updates.cacheControl,
        customMetadata: updates.customMetadata,
        temporaryHold: updates.temporaryHold,
        updatedAt: now,
      });

      const msgId = await publishRealChannelCaption(channel, caption);
      set((state) => ({
        files: state.files.map((f) =>
          f.id === fileId
            ? {
                ...f,
                mimeType: updates.mimeType ?? f.mimeType,
                cacheControl:
                  updates.cacheControl !== undefined ? updates.cacheControl : f.cacheControl,
                customMetadata:
                  updates.customMetadata !== undefined ? updates.customMetadata : f.customMetadata,
                temporaryHold:
                  updates.temporaryHold !== undefined ? updates.temporaryHold : f.temporaryHold,
                updatedAt: now,
              }
            : f
        ),
        lastSyncedMessageId: Math.max(state.lastSyncedMessageId, msgId),
        lastSyncAt: now,
        syncNotice: `Updated object metadata for "${target.fileName}".`,
      }));
      await persistVault(get());
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : 'Failed to update object metadata.',
      });
      throw err;
    }
  },

  toggleObjectHold: async (fileId, hold) => {
    try {
      await get().updateObjectMetadata(fileId, { temporaryHold: hold });
    } catch {
      // syncNotice already updated
    }
  },

  batchMoveFiles: async (fileIds, targetFolderId) => {
    let moved = 0;
    let failed = 0;
    let lastError = '';
    for (const fileId of fileIds) {
      try {
        await get().moveFile(fileId, targetFolderId);
        moved++;
      } catch (err) {
        failed++;
        lastError = err instanceof Error ? err.message : 'Failed to move object.';
      }
    }
    set({
      selectedFileIds: [],
      syncNotice:
        failed > 0
          ? `Moved ${moved} object(s); ${failed} failed (${lastError}).`
          : `Moved ${moved} object(s) to target folder.`,
    });
  },

  batchSetHold: async (fileIds, hold) => {
    let updated = 0;
    let failed = 0;
    for (const fileId of fileIds) {
      try {
        await get().updateObjectMetadata(fileId, { temporaryHold: hold });
        updated++;
      } catch {
        failed++;
      }
    }
    set({
      selectedFileIds: [],
      syncNotice:
        failed > 0
          ? `Updated Temporary Hold on ${updated} object(s); ${failed} failed.`
          : `${hold ? 'Applied' : 'Released'} Temporary Hold on ${updated} object(s).`,
    });
  },

  batchDeleteFiles: async (fileIds) => {
    const currentFiles = get().files;
    let deletedCount = 0;
    let heldSkipped = 0;
    let failed = 0;
    for (const fileId of fileIds) {
      const f = currentFiles.find((item) => item.id === fileId);
      if (!f || f.deletedAt) continue;
      if (f.temporaryHold) {
        heldSkipped++;
        continue;
      }
      try {
        await get().deleteFile(fileId);
        deletedCount++;
      } catch {
        failed++;
      }
    }
    set({
      selectedFileIds: [],
      syncNotice:
        failed > 0
          ? `Moved ${deletedCount} object(s) to Trash; ${failed} failed (${heldSkipped} held).`
          : heldSkipped > 0
            ? `Moved ${deletedCount} object(s) to Trash (${heldSkipped} protected by Temporary Hold).`
            : `Moved ${deletedCount} object(s) to Trash.`,
    });
  },

  batchDownloadFiles: async (fileIds) => {
    for (const fileId of fileIds) {
      await get().downloadFile(fileId);
    }
  },

  downloadFile: async (fileId) => {
    const channel = get().session?.channel;
    const file = get().files.find((f) => f.id === fileId);
    if (!file || !channel) return;

    try {
      let blob = await loadCachedFileBlob(fileId);
      if (!blob) {
        blob = await downloadRealFileFromChannel({
          channel,
          telegramMessageId: file.telegramMessageId,
          mimeType: file.mimeType,
        });
        await saveCachedFileBlob(fileId, blob);
      }

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      set({
        syncNotice: err instanceof Error ? err.message : `Failed to download "${file.fileName}".`,
      });
    }
  },

  addLifecycleRule: async (folderId, folderName, expireAfterDays) => {
    const safeDays = Math.max(1, Math.min(3650, Math.floor(expireAfterDays || 30)));
    const newRule: LifecycleRule = {
      id: `lcr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      folderId,
      folderName,
      action: 'soft_delete',
      expireAfterDays: safeDays,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    set((state) => ({
      lifecycleRules: [...state.lifecycleRules, newRule],
      syncNotice: `Added lifecycle rule for "${folderName}" (${safeDays} days).`,
    }));
    await persistVault(get());
  },

  toggleLifecycleRule: async (ruleId) => {
    set((state) => ({
      lifecycleRules: state.lifecycleRules.map((r) =>
        r.id === ruleId ? { ...r, enabled: !r.enabled } : r
      ),
    }));
    await persistVault(get());
  },

  deleteLifecycleRule: async (ruleId) => {
    set((state) => ({
      lifecycleRules: state.lifecycleRules.filter((r) => r.id !== ruleId),
    }));
    await persistVault(get());
  },

  applyLifecycleRulesNow: async () => {
    const state = get();
    const { eligibleFileIds, skippedHeldIds } = evaluateLifecycleRules(
      state.files,
      state.lifecycleRules
    );
    for (const id of eligibleFileIds) {
      await get().deleteFile(id);
    }
    set({
      syncNotice:
        eligibleFileIds.length === 0 && skippedHeldIds.length === 0
          ? 'Lifecycle check complete: no objects exceeded configured retention age.'
          : `Lifecycle check moved ${eligibleFileIds.length} expired object(s) to Trash (${skippedHeldIds.length} held object(s) skipped).`,
    });
  },

  runSync: async (fullResync = false) => {
    const channel = get().session?.channel;
    if (!channel) return;

    set({ syncing: true, syncNotice: null });
    try {
      const state = get();
      const limit = state.localMetadataLimit;
      const minId = fullResync ? 0 : state.lastSyncedMessageId;

      const dedupMessages = (list: RemoteTelegramMessage[]): RemoteTelegramMessage[] => {
        const map = new Map<number, RemoteTelegramMessage>();
        for (const m of list) map.set(m.messageId, m);
        return Array.from(map.values()).sort((a, b) => a.messageId - b.messageId);
      };

      if (fullResync) {
        const [recoveryMsgs, page, diffState] = await Promise.all([
          fetchChannelRecoveryMetadata(channel),
          fetchRealChannelMessagesPage(channel, {
            minMessageId: 0,
            maxMessages: Math.max(limit * 2, 60),
          }),
          fetchRealChannelStateAndDiff(channel, 0, []),
        ]);

        const combined = dedupMessages([...recoveryMsgs, ...page.messages]);
        const reconciled = reconcileChannelSync({
          localFolders: [],
          localFiles: [],
          localTombstones: [],
          remoteMessages: combined,
          lastSyncedMessageId: 0,
        });

        const thumbMap = new Map(state.files.map((f) => [f.id, f.thumbnailDataUrl]));
        const mergedWithThumbs = reconciled.files.map((f) => ({
          ...f,
          thumbnailDataUrl: f.thumbnailDataUrl ?? thumbMap.get(f.id) ?? null,
        }));

        const pruned = pruneLocalFileMetadata(mergedWithThumbs, limit);
        const now = new Date().toISOString();

        set({
          folders: reconciled.folders,
          files: pruned.keptFiles,
          tombstones: reconciled.tombstones,
          remoteMessages: combined.slice(-Math.max(limit * 2, 100)),
          lastSyncedMessageId: reconciled.highestMessageId,
          channelPts: diffState.currentPts,
          lastSyncAt: now,
          hasMoreRemote: Boolean(page.hasMoreOlder || pruned.prunedCount > 0),
          oldestLoadedMessageId:
            pruned.oldestKeptMessageId ?? page.oldestMessageId ?? state.oldestLoadedMessageId,
          syncing: false,
          syncNotice: `Recovered ${reconciled.folders.length} folders and latest ${pruned.keptFiles.filter((f) => !f.deletedAt).length} files directly from Telegram.`,
        });
        await persistVault(get());
        return;
      }

      const trackedMessageIds = state.files
        .map((f) => f.telegramMessageId)
        .filter((id) => Number.isFinite(id) && id > 0);

      const [diffState, page] = await Promise.all([
        fetchRealChannelStateAndDiff(channel, state.channelPts, trackedMessageIds),
        fetchRealChannelMessagesPage(channel, {
          minMessageId: minId,
          maxMessages: 200,
        }),
      ]);

      const combinedNew = dedupMessages([...page.messages, ...diffState.newMessages]);
      const reconciled = reconcileChannelSync({
        localFolders: state.folders,
        localFiles: state.files,
        localTombstones: state.tombstones,
        remoteMessages: combinedNew,
        lastSyncedMessageId: minId,
      });

      const afterDeletions = applyDeletedTelegramMessageIds({
        files: reconciled.files,
        tombstones: reconciled.tombstones,
        deletedMessageIds: diffState.deletedMessageIds,
      });

      const thumbMap = new Map(state.files.map((f) => [f.id, f.thumbnailDataUrl]));
      const mergedWithThumbs = afterDeletions.files.map((f) => ({
        ...f,
        thumbnailDataUrl: f.thumbnailDataUrl ?? thumbMap.get(f.id) ?? null,
      }));

      const pruned = pruneLocalFileMetadata(mergedWithThumbs, limit);
      const removedSet = new Set(afterDeletions.removedFileIds);
      const now = new Date().toISOString();

      set({
        folders: reconciled.folders,
        files: pruned.keptFiles,
        tombstones: afterDeletions.tombstones,
        remoteMessages: [...state.remoteMessages, ...combinedNew].slice(-Math.max(limit * 2, 100)),
        lastSyncedMessageId: reconciled.highestMessageId,
        channelPts: Math.max(state.channelPts, diffState.currentPts),
        lastSyncAt: now,
        selectedFileIds: state.selectedFileIds.filter((id) => !removedSet.has(id)),
        previewFileId:
          state.previewFileId && removedSet.has(state.previewFileId) ? null : state.previewFileId,
        inspectedFileId:
          state.inspectedFileId && removedSet.has(state.inspectedFileId)
            ? null
            : state.inspectedFileId,
        hasMoreRemote: Boolean(page.hasMoreOlder || pruned.prunedCount > 0 || state.hasMoreRemote),
        oldestLoadedMessageId:
          pruned.oldestKeptMessageId ?? page.oldestMessageId ?? state.oldestLoadedMessageId,
        syncing: false,
        syncNotice:
          afterDeletions.removedCount > 0
            ? `Synced ${combinedNew.length} channel message(s) and removed ${afterDeletions.removedCount} file(s) deleted in Telegram.`
            : `Synced ${combinedNew.length} Telegram channel message(s) (cursor #${reconciled.highestMessageId}).`,
      });
      await persistVault(get());
    } catch (err) {
      set({
        syncing: false,
        syncNotice: err instanceof Error ? err.message : 'Channel sync failed.',
      });
    }
  },

  loadMoreFiles: async () => {
    const state = get();
    const channel = state.session?.channel;
    if (!channel || state.loadingMoreFiles) return;

    set({ loadingMoreFiles: true, syncNotice: null });
    try {
      const offsetId = state.oldestLoadedMessageId ?? 0;
      const page = await fetchRealChannelMessagesPage(channel, {
        offsetId,
        maxMessages: state.localMetadataLimit,
      });

      const reconciled = reconcileChannelSync({
        localFolders: state.folders,
        localFiles: state.files,
        localTombstones: state.tombstones,
        remoteMessages: page.messages,
        lastSyncedMessageId: state.lastSyncedMessageId,
      });

      const thumbMap = new Map(state.files.map((f) => [f.id, f.thumbnailDataUrl]));
      const mergedFiles = reconciled.files.map((f) => ({
        ...f,
        thumbnailDataUrl: f.thumbnailDataUrl ?? thumbMap.get(f.id) ?? null,
      }));

      const minLoadedMsgId = mergedFiles
        .filter((f) => !f.deletedAt)
        .reduce<number | null>(
          (min, f) => (min === null || f.telegramMessageId < min ? f.telegramMessageId : min),
          page.oldestMessageId
        );

      set({
        folders: reconciled.folders,
        files: mergedFiles,
        tombstones: reconciled.tombstones,
        remoteMessages: [...state.remoteMessages, ...page.messages],
        oldestLoadedMessageId: minLoadedMsgId ?? offsetId,
        hasMoreRemote: page.hasMoreOlder,
        loadingMoreFiles: false,
        syncNotice:
          page.messages.length > 0
            ? `Loaded ${page.messages.length} older messages from Telegram and cached locally.`
            : 'All available Telegram channel files are loaded.',
      });
      await persistVault(get());
      scheduleIdlePrune(get);
    } catch (err) {
      set({
        loadingMoreFiles: false,
        syncNotice: err instanceof Error ? err.message : 'Failed to load more files from Telegram.',
      });
    }
  },

  searchChannelRemote: async (query) => {
    const channel = get().session?.channel;
    const clean = query.trim();
    if (!channel || !clean) {
      set({ remoteSearchResults: [], searchingRemote: false });
      return;
    }

    set({ searchingRemote: true });
    try {
      const state = get();
      const foundMessages = await searchRealChannelMessages(channel, clean, 50);
      const reconciled = reconcileChannelSync({
        localFolders: state.folders,
        localFiles: [],
        localTombstones: state.tombstones,
        remoteMessages: foundMessages,
        lastSyncedMessageId: 0,
      });
      const localById = new Map(state.files.map((f) => [f.id, f]));
      const activeRemoteMatches = reconciled.files
        .filter((f) => !f.deletedAt)
        .map((f) => ({
          ...f,
          thumbnailDataUrl: localById.get(f.id)?.thumbnailDataUrl ?? f.thumbnailDataUrl,
        }));
      set({
        remoteSearchResults: activeRemoteMatches,
        searchingRemote: false,
      });
    } catch (err) {
      set({
        searchingRemote: false,
        syncNotice: err instanceof Error ? err.message : 'Remote Telegram search failed.',
      });
    }
  },

  includeRemoteFileInSession: (file) => {
    set((state) => {
      if (state.files.some((f) => f.id === file.id)) return {};
      return { files: [file, ...state.files] };
    });
    scheduleIdlePrune(get);
  },

  setLocalMetadataLimit: async (limit) => {
    const safeLimit = saveLocalMetadataLimit(limit);
    const state = get();
    const pruned = pruneLocalFileMetadata(state.files, safeLimit);

    set({
      localMetadataLimit: safeLimit,
      files: pruned.keptFiles,
      hasMoreRemote: Boolean(state.hasMoreRemote || pruned.prunedCount > 0),
      oldestLoadedMessageId: pruned.oldestKeptMessageId ?? state.oldestLoadedMessageId,
      syncNotice: `Local DB metadata limit updated to ${safeLimit} latest files.`,
    });
    await persistVault(get());
  },

  pruneMetadataToLimit: async () => {
    const state = get();
    const activeCount = state.files.filter((f) => !f.deletedAt).length;
    if (activeCount <= state.localMetadataLimit) return;

    const pruned = pruneLocalFileMetadata(state.files, state.localMetadataLimit);
    const keptIds = new Set(pruned.keptFiles.map((f) => f.id));
    set({
      files: pruned.keptFiles,
      remoteMessages: state.remoteMessages.slice(-Math.max(state.localMetadataLimit * 2, 100)),
      cachedFileIds: state.cachedFileIds.filter((id) => keptIds.has(id)),
      hasMoreRemote: true,
      oldestLoadedMessageId: pruned.oldestKeptMessageId ?? state.oldestLoadedMessageId,
    });
    await persistVault(get());
  },

  clearLocalCache: async () => {
    await clearCachedFileBlobs();
    set({
      cachedFileIds: [],
      lruCacheBytes: 0,
      syncNotice: 'Cleared local temporary cache. Original files in Telegram remain untouched.',
    });
    await persistVault(get());
  },

  logout: async () => {
    if (idlePruneTimer) {
      clearTimeout(idlePruneTimer);
      idlePruneTimer = null;
    }
    if (unsubscribeChannelUpdates) {
      unsubscribeChannelUpdates();
      unsubscribeChannelUpdates = null;
    }
    for (const controller of activeAbortControllers.values()) {
      controller.abort();
    }
    activeAbortControllers.clear();
    await logoutRealTelegram();
    await saveEncryptedSession(null);
    await clearEntireLocalVault();
    set({
      session: null,
      folders: [],
      files: [],
      tombstones: [],
      remoteMessages: [],
      remoteSearchResults: [],
      searchingRemote: false,
      channelPts: 0,
      lastSyncedMessageId: 0,
      transfers: [],
      cachedFileIds: [],
      lruCacheBytes: 0,
      hasMoreRemote: false,
      oldestLoadedMessageId: null,
      uploadNotice: null,
      currentFolderId: null,
      previewFileId: null,
      inspectedFileId: null,
      selectedFileIds: [],
      lifecycleRules: [],
      visibleColumns: DEFAULT_VISIBLE_COLUMNS,
      pendingPhone: '',
      pendingPhoneCodeHash: '',
      authStep: 'welcome',
      activeTab: 'dashboard',
    });
  },
}));

async function runRealUploadTask(
  transferId: string,
  get: () => CloudDriveState,
  set: (fn: (s: CloudDriveState) => Partial<CloudDriveState>) => void
) {
  const tx = get().transfers.find((t) => t.id === transferId);
  const channel = get().session?.channel;
  if (!tx || !tx.sourceFile || !channel) return;

  let controller = activeAbortControllers.get(transferId);
  if (!controller) {
    controller = new AbortController();
    activeAbortControllers.set(transferId, controller);
  }

  try {
    const result = await uploadRealFileToChannel({
      file: tx.sourceFile,
      fileId: tx.fileId,
      folderId: tx.folderId,
      channel,
      abortSignal: controller.signal,
      onProgress: ({ percent, uploadedBytes, speedBytesPerSec, partsUploaded }) => {
        if (controller!.signal.aborted) return;
        const latest = get().transfers.find((item) => item.id === transferId);
        if (!latest || latest.status !== 'active') return;
        set((s) => ({
          transfers: s.transfers.map((item) =>
            item.id === transferId && item.status === 'active'
              ? {
                  ...item,
                  progress: percent,
                  speedBytesPerSec,
                  partsUploaded,
                  remainingBytes: Math.max(0, item.fileSize - uploadedBytes),
                }
              : item
          ),
        }));
      },
    });

    if (controller.signal.aborted) {
      throw new Error('UPLOAD_CANCELLED');
    }

    activeAbortControllers.delete(transferId);

    const thumbnailDataUrl = await generateThumbnailIfImage(tx.sourceFile);
    await saveCachedFileBlob(tx.fileId, tx.sourceFile);

    const newFile: CloudFileRecord = {
      id: tx.fileId,
      folderId: tx.folderId,
      fileName: tx.fileName,
      mimeType: tx.mimeType,
      fileSize: tx.fileSize,
      telegramMessageId: result.telegramMessageId,
      telegramChannelId: channel.channelId,
      checksum: result.checksum,
      thumbnailDataUrl,
      localCacheKey: tx.fileId,
      uploadedAt: result.uploadedAt,
      updatedAt: result.uploadedAt,
      deletedAt: null,
      syncStatus: 'synced',
    };

    const currentCacheEntries = get()
      .files.filter((f) => !f.deletedAt && get().cachedFileIds.includes(f.id))
      .map((f, idx) => ({ fileId: f.id, sizeBytes: f.fileSize, lastAccessedAt: idx }));
    currentCacheEntries.push({
      fileId: newFile.id,
      sizeBytes: newFile.fileSize,
      lastAccessedAt: Date.now(),
    });
    const lruPlan = planLruCacheEviction(currentCacheEntries, get().maxLruCacheBytes);

    set((s) => {
      const mergedFiles = [newFile, ...s.files.filter((f) => f.id !== newFile.id)];
      const pruned = pruneLocalFileMetadata(mergedFiles, s.localMetadataLimit);
      return {
        files: pruned.keptFiles,
        hasMoreRemote: Boolean(s.hasMoreRemote || pruned.prunedCount > 0),
        oldestLoadedMessageId: pruned.oldestKeptMessageId ?? s.oldestLoadedMessageId,
        lastSyncedMessageId: Math.max(s.lastSyncedMessageId, result.telegramMessageId),
        lastSyncAt: result.uploadedAt,
        cachedFileIds: lruPlan.keepIds,
        lruCacheBytes: s.lruCacheBytes + tx.fileSize - lruPlan.freedBytes,
        transfers: s.transfers.filter((item) => item.id !== transferId),
        uploadNotice: `Uploaded "${tx.fileName}" to ${channel.title}.`,
      };
    });
    await persistVault(get());
    scheduleIdlePrune(get);
  } catch (err) {
    activeAbortControllers.delete(transferId);
    const msg = err instanceof Error ? err.message : 'Upload failed';
    const isCancelled = controller.signal.aborted || msg === 'UPLOAD_CANCELLED';
    set((s) => ({
      transfers: s.transfers.map((item) =>
        item.id === transferId
          ? {
              ...item,
              status: isCancelled ? 'cancelled' : 'failed',
              errorMessage: isCancelled ? null : msg,
              speedBytesPerSec: 0,
            }
          : item
      ),
    }));
  }
}
