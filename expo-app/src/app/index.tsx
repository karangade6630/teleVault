import React, { useEffect } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Cloud } from '../components/common/icons';
import { useAuthStore } from '../stores/authStore';
import { useAppTheme } from '../theme/tokens';

export default function SplashScreen() {
  const router = useRouter();
  const status = useAuthStore((s) => s.status);
  const channel = useAuthStore((s) => s.channel);
  const { colors } = useAppTheme();

  useEffect(() => {
    if (status === 'booting') return;
    if (status === 'authenticated') {
      if (channel) {
        router.replace('/(tabs)');
      } else {
        router.replace('/(onboarding)/create-channel');
      }
    } else {
      router.replace('/(auth)/welcome');
    }
  }, [status, channel, router]);

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314] items-center justify-center px-6"
    >
      <View className="w-16 h-16 rounded-2xl bg-sky-600 dark:bg-sky-500 items-center justify-center mb-4">
        <Cloud size={32} color="#FFFFFF" />
      </View>
      <Text className="text-2xl font-bold text-slate-900 dark:text-slate-50">
        TeleVault Cloud
      </Text>
      <Text className="text-sm text-slate-500 dark:text-slate-400 mt-1">
        Encrypted Telegram MTProto Drive
      </Text>
      <ActivityIndicator size="small" color={colors.primary} className="mt-6" />
    </SafeAreaView>
  );
}
