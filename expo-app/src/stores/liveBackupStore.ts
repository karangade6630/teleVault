import { create } from 'zustand';
import type { UploadBatchKind } from '../types/domain';

/**
 * Realtime state of active or recently completed uploads/backups.
 *
 * Kept OUTSIDE driveStore on purpose: progress ticks many times per second, and putting that in
 * driveStore would re-render every screen that reads files/folders.
 */
export type LiveItemStatus = 'queued' | 'uploading' | 'completed' | 'updated' | 'failed';

export interface LiveBackupItem {
  key: string;
  fileName: string;
  folderId: string;
  folderName: string;
  size: number;
  kind: 'photo' | 'video' | 'audio' | 'document';
  /** Local image URI so a not-yet-uploaded photo can already be shown. */
  previewUri: string | null;
  status: LiveItemStatus;
  progress: number;
  error: string | null;
}

export interface LiveBackupSeed {
  key: string;
  fileName: string;
  folderId: string;
  folderName: string;
  size: number;
  kind: LiveBackupItem['kind'];
  previewUri?: string | null;
}

interface LiveBackupState {
  running: boolean;
  batchKind: UploadBatchKind;
  batchLabel: string;
  total: number;
  doneCount: number;
  updatedCount: number;
  failedCount: number;
  /** All items in the current batch for real-time progress inspection + folder pending rows. */
  items: LiveBackupItem[];
  paceLabel: string | null;
  begin: (seeds: LiveBackupSeed[], meta?: { kind?: UploadBatchKind; label?: string }) => void;
  markUploading: (key: string) => void;
  setProgress: (key: string, percent: number) => void;
  markDone: (key: string, updated?: boolean) => void;
  markFailed: (key: string, error: string) => void;
  setPace: (label: string | null) => void;
  end: () => void;
  clearSummary: () => void;
}

// Progress is buffered and flushed at most 4x/second so a fast upload cannot flood React with renders.
const pendingProgress = new Map<string, number>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const FLUSH_MS = 250;

export const useLiveBackupStore = create<LiveBackupState>((set, get) => {
  const flushProgress = () => {
    flushTimer = null;
    if (pendingProgress.size === 0) return;
    const updates = new Map(pendingProgress);
    pendingProgress.clear();
    set((state) => ({
      items: state.items.map((it) => {
        const pct = updates.get(it.key);
        return pct === undefined || it.status !== 'uploading' ? it : { ...it, progress: pct };
      }),
    }));
  };

  return {
    running: false,
    batchKind: 'folder',
    batchLabel: 'Backup',
    total: 0,
    doneCount: 0,
    updatedCount: 0,
    failedCount: 0,
    items: [],
    paceLabel: null,

    begin: (seeds, meta) => {
      pendingProgress.clear();
      set({
        running: true,
        batchKind: meta?.kind ?? 'folder',
        batchLabel: meta?.label ?? 'Folder Backup',
        total: seeds.length,
        doneCount: 0,
        updatedCount: 0,
        failedCount: 0,
        paceLabel: null,
        items: seeds.map((s) => ({
          key: s.key,
          fileName: s.fileName,
          folderId: s.folderId,
          folderName: s.folderName,
          size: s.size,
          kind: s.kind,
          previewUri: s.previewUri ?? null,
          status: 'queued' as const,
          progress: 0,
          error: null,
        })),
      });
    },

    markUploading: (key) =>
      set((state) => ({
        items: state.items.map((it) =>
          it.key === key ? { ...it, status: 'uploading' as const, progress: 0, error: null } : it
        ),
      })),

    setProgress: (key, percent) => {
      pendingProgress.set(key, Math.max(0, Math.min(99, Math.round(percent))));
      if (!flushTimer) flushTimer = setTimeout(flushProgress, FLUSH_MS);
    },

    markDone: (key, updated = false) => {
      pendingProgress.delete(key);
      set((state) => ({
        doneCount: state.doneCount + 1,
        updatedCount: state.updatedCount + (updated ? 1 : 0),
        items: state.items.map((it) =>
          it.key === key
            ? {
                ...it,
                status: updated ? ('updated' as const) : ('completed' as const),
                progress: 100,
                error: null,
              }
            : it
        ),
      }));
    },

    markFailed: (key, error) => {
      pendingProgress.delete(key);
      set((state) => ({
        failedCount: state.failedCount + 1,
        items: state.items.map((it) =>
          it.key === key ? { ...it, status: 'failed' as const, error } : it
        ),
      }));
    },

    setPace: (label) => {
      if (get().paceLabel !== label) set({ paceLabel: label });
    },

    end: () => {
      pendingProgress.clear();
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      set((state) => ({
        running: false,
        paceLabel: null,
        items: state.items.filter(
          (it) =>
            it.status === 'failed' ||
            it.status === 'completed' ||
            it.status === 'updated'
        ),
      }));
    },

    clearSummary: () => {
      if (get().running) return;
      set({
        total: 0,
        doneCount: 0,
        updatedCount: 0,
        failedCount: 0,
        items: [],
        paceLabel: null,
      });
    },
  };
});

/** Pending/in-progress rows for one folder (filters out completed/updated items because those now appear as real files). */
export function selectFolderItems(items: LiveBackupItem[], folderId: string): LiveBackupItem[] {
  return items.filter(
    (it) =>
      it.folderId === folderId &&
      (it.status === 'queued' || it.status === 'uploading' || it.status === 'failed')
  );
}
