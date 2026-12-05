import { useColorScheme } from 'nativewind';
import type { ThemeMode } from '../types/domain';
import { useThemeStore } from '../stores/themeStore';

export interface AppColors {
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primarySoft: string;
  primaryText: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  tabBarBg: string;
  tabBarBorder: string;
  searchBar: string;
  navIndicator: string;
  fabBg: string;
  fabText: string;
  container: string;
}

export const LIGHT_COLORS: AppColors = {
  background: '#F8FAFD',
  surface: '#FFFFFF',
  surfaceElevated: '#F0F4F9',
  border: '#E1E5EA',
  textPrimary: '#1F1F1F',
  textSecondary: '#444746',
  textMuted: '#747775',
  primary: '#0B57D0',
  primarySoft: '#D3E3FD',
  primaryText: '#0842A0',
  success: '#188038',
  successSoft: '#E6F4EA',
  warning: '#B06000',
  warningSoft: '#FEF7E0',
  danger: '#B3261E',
  dangerSoft: '#FCE8E6',
  tabBarBg: '#F0F4F9',
  tabBarBorder: '#F0F4F9',
  searchBar: '#E9EEF6',
  navIndicator: '#D3E3FD',
  fabBg: '#C2E7FF',
  fabText: '#001D35',
  container: '#F0F4F9',
};

export const DARK_COLORS: AppColors = {
  background: '#131314',
  surface: '#1E1F20',
  surfaceElevated: '#282A2C',
  border: '#37393B',
  textPrimary: '#E3E3E3',
  textSecondary: '#C4C7C5',
  textMuted: '#8E918F',
  primary: '#A8C7FA',
  primarySoft: '#004A77',
  primaryText: '#C2E7FF',
  success: '#6DD58C',
  successSoft: '#0F5223',
  warning: '#FDD663',
  warningSoft: '#3D2E00',
  danger: '#F2B8B5',
  dangerSoft: '#601410',
  tabBarBg: '#1E1F20',
  tabBarBorder: '#1E1F20',
  searchBar: '#1E1F20',
  navIndicator: '#004A77',
  fabBg: '#004A77',
  fabText: '#C2E7FF',
  container: '#1E1F20',
};

export function useAppTheme(): {
  isDark: boolean;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
  colors: AppColors;
} {
  const { colorScheme } = useColorScheme();
  const themeMode = useThemeStore((s) => s.themeMode);
  const setThemeMode = useThemeStore((s) => s.setThemeMode);

  const isDark =
    themeMode === 'dark' || (themeMode === 'system' && colorScheme === 'dark');

  return {
    isDark,
    themeMode,
    setThemeMode,
    colors: isDark ? DARK_COLORS : LIGHT_COLORS,
  };
}
