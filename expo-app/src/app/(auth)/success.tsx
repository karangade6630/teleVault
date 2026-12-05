import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { CheckCircle2 } from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useAppTheme } from '../../theme/tokens';

export default function AuthSuccessScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { user, channel } = useAuthStore();

  const handleContinue = () => {
    if (channel) {
      router.replace('/(tabs)');
    } else {
      router.replace('/(onboarding)/create-channel');
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314] px-6 justify-center"
    >
      <View className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 items-center">
        <View className="w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 items-center justify-center mb-4">
          <CheckCircle2 size={30} color={colors.success} />
        </View>
        <Text className="text-xl font-bold text-slate-900 dark:text-slate-50">
          Telegram Connected
        </Text>
        <Text className="text-sm text-slate-500 dark:text-slate-400 text-center mt-2">
          Signed in as {user?.firstName || user?.phone || 'Telegram User'}. Your session is encrypted in device SecureStore.
        </Text>
        <Pressable
          onPress={handleContinue}
          className="mt-6 w-full min-h-[54px] justify-center rounded-2xl bg-sky-600 dark:bg-sky-500 items-center active:opacity-85"
        >
          <Text className="text-base font-semibold text-white">
            {channel ? 'Open My Cloud Storage' : 'Configure Cloud Storage'}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
