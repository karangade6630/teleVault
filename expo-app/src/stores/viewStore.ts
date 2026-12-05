import { create } from 'zustand';
import { getSetting, setSetting } from '../services/database/repositories/settingsRepo';

export type FilesViewMode = 'list' | 'grid';

interface ViewState {
  viewMode: FilesViewMode;
  hydrated: boolean;
  hydrateViewMode: () => Promise<void>;
  setViewMode: (mode: FilesViewMode) => void;
  toggleViewMode: () => void;
  /** Ordered ids the gallery slider can swipe through (the media of the list the user opened it from). */
  viewerIds: string[];
  viewerStartId: string | null;
  openViewer: (ids: string[], startId: string) => void;
}

export const useViewStore = create<ViewState>((set, get) => ({
  viewMode: 'list',
  hydrated: false,
  viewerIds: [],
  viewerStartId: null,

  hydrateViewMode: async () => {
    if (get().hydrated) return;
    try {
      const raw = await getSetting('files_view_mode');
      set({ viewMode: raw === 'grid' ? 'grid' : 'list', hydrated: true });
    } catch {
      set({ hydrated: true });
    }
  },

  setViewMode: (mode) => {
    set({ viewMode: mode });
    void setSetting('files_view_mode', mode).catch(() => undefined);
  },

  toggleViewMode: () => get().setViewMode(get().viewMode === 'list' ? 'grid' : 'list'),

  openViewer: (ids, startId) => set({ viewerIds: ids, viewerStartId: startId }),
}));
