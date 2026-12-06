import '../../global.css';
import React, { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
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
  const authStatus = useAuthStore((s) => s.status);
  const channel = useAuthStore((s) => s.channel);
  const prevChannelIdRef = useRef<string | null>(null);
  const prevAppStateRef = useRef<string>(AppState.currentState);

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

  useEffect(() => {
    if (authStatus !== 'authenticated') {
      prevChannelIdRef.current = null;
      return;
    }
    const nextId = channel?.channelId ?? null;
    if (nextId && nextId !== prevChannelIdRef.current) {
      prevChannelIdRef.current = nextId;
      void useDriveStore.getState().onChannelConnected(channel!);
    } else if (!nextId && prevChannelIdRef.current) {
      prevChannelIdRef.current = null;
    }
  }, [authStatus, channel]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const wasBackground =
        prevAppStateRef.current === 'background' || prevAppStateRef.current === 'inactive';
      prevAppStateRef.current = nextState;
      if (wasBackground && nextState === 'active') {
        if (useAuthStore.getState().status === 'authenticated') {
          void useDriveStore.getState().onAppForegroundResumed();
        }
      }
    });
    return () => sub.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false }} />
    </SafeAreaProvider>
  );
}
