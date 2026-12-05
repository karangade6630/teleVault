import '../../global.css';
import React, { useEffect } from 'react';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAuthStore } from '../stores/authStore';
import { useDriveStore } from '../stores/driveStore';
import { useThemeStore } from '../stores/themeStore';
import { useViewStore } from '../stores/viewStore';
import { useAppTheme } from '../theme/tokens';
import { defineAutoBackupBackgroundTask } from '../services/fileSystem/autoBackupService';
import {
  configureTransferNotifications,
  setupUploadNotificationResponseListener,
} from '../services/fileSystem/backgroundTransfers';

defineAutoBackupBackgroundTask();

export default function RootLayout() {
  const router = useRouter();
  const { isDark } = useAppTheme();
  const hydrateTheme = useThemeStore((s) => s.hydrateTheme);
  const hydrateViewMode = useViewStore((s) => s.hydrateViewMode);
  const bootstrap = useAuthStore((s) => s.bootstrap);

  useEffect(() => {
    void hydrateTheme();
    void hydrateViewMode?.();
    void bootstrap();
    void configureTransferNotifications();

    const removeListener = setupUploadNotificationResponseListener({
      onViewUploads: () => {
        router.push('/(tabs)/uploads');
      },
      onRetryFailed: () => {
        const ch = useAuthStore.getState().channel;
        if (ch) {
          void useDriveStore.getState().retryFailedBackups(ch);
        }
      },
    });
    return removeListener;
  }, [bootstrap, hydrateTheme, hydrateViewMode, router]);

  return (
    <SafeAreaProvider>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false }} />
    </SafeAreaProvider>
  );
}
