import { create } from 'zustand';
import {
  getDateGroupingSource,
  getSetting,
  saveDateGroupingSource,
  setSetting,
} from '../services/database/repositories/settingsRepo';
import type { DateGroupingSource } from '../types/domain';

export type FilesViewMode = 'list' | 'grid';

interface ViewState {
  viewMode: FilesViewMode;
  dateGroupingSource: DateGroupingSource;
  hydrated: boolean;
  hydrateViewMode: () => Promise<void>;
  setViewMode: (mode: FilesViewMode) => void;
  toggleViewMode: () => void;
  setDateGroupingSource: (source: DateGroupingSource) => void;
  toggleDateGroupingSource: () => void;
  /** Ordered ids the gallery slider can swipe through (the media of the list the user opened it from). */
  viewerIds: string[];
  viewerStartId: string | null;
  openViewer: (ids: string[], startId: string) => void;
}

export const useViewStore = create<ViewState>((set, get) => ({
  viewMode: 'list',
  dateGroupingSource: 'photo_date',
  hydrated: false,
  viewerIds: [],
  viewerStartId: null,

  hydrateViewMode: async () => {
    if (get().hydrated) return;
    try {
      const [rawMode, dateGroupingSource] = await Promise.all([
        getSetting('files_view_mode'),
        getDateGroupingSource(),
      ]);
      set({
        viewMode: rawMode === 'grid' ? 'grid' : 'list',
        dateGroupingSource,
        hydrated: true,
      });
    } catch {
      set({ hydrated: true });
    }
  },

  setViewMode: (mode) => {
    set({ viewMode: mode });
    void setSetting('files_view_mode', mode).catch(() => undefined);
  },

  toggleViewMode: () => get().setViewMode(get().viewMode === 'list' ? 'grid' : 'list'),

  setDateGroupingSource: (source) => {
    set({ dateGroupingSource: source });
    void saveDateGroupingSource(source).catch(() => undefined);
  },

  toggleDateGroupingSource: () =>
    get().setDateGroupingSource(
      get().dateGroupingSource === 'photo_date' ? 'upload_date' : 'photo_date'
    ),

  openViewer: (ids, startId) => set({ viewerIds: ids, viewerStartId: startId }),
}));
