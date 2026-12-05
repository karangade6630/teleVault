import { create } from 'zustand';
import { colorScheme } from 'nativewind';
import type { ThemeMode } from '../types/domain';
import { getSavedThemeMode, saveThemeMode } from '../services/database/repositories/settingsRepo';

interface ThemeState {
  themeMode: ThemeMode;
  hydrated: boolean;
  hydrateTheme: () => Promise<void>;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
}

export const useThemeStore = create<ThemeState>((set) => ({
  themeMode: 'system',
  hydrated: false,

  hydrateTheme: async () => {
    try {
      const saved = await getSavedThemeMode();
      colorScheme.set(saved);
      set({ themeMode: saved, hydrated: true });
    } catch {
      set({ hydrated: true });
    }
  },

  setThemeMode: async (mode: ThemeMode) => {
    colorScheme.set(mode);
    set({ themeMode: mode });
    await saveThemeMode(mode);
  },
}));
