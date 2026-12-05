import React from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Cloud, ShieldCheck, FolderSync } from '../../components/common/icons';
import { useAppTheme } from '../../theme/tokens';

export default function WelcomeScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314]"
    >
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'space-between',
          paddingHorizontal: 24,
          paddingVertical: 24,
        }}
      >
        <View className="mt-4">
          <View className="w-14 h-14 rounded-2xl bg-sky-600 dark:bg-sky-500 items-center justify-center mb-6">
            <Cloud size={28} color="#FFFFFF" />
          </View>
          <Text className="text-3xl font-bold text-slate-900 dark:text-slate-50 leading-9">
            Your personal Telegram cloud drive.
          </Text>
          <Text className="text-base text-slate-600 dark:text-slate-400 mt-3 leading-6">
            Sign in directly with your Telegram account via MTProto. Files are stored in your own private channel with local AES-256-GCM metadata encryption.
          </Text>

          <View className="mt-8 gap-4">
            <View className="flex-row items-start bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
              <ShieldCheck size={20} color={colors.primary} />
              <View className="flex-1 ml-3">
                <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Direct MTProto Session
                </Text>
                <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-4">
                  No third-party servers, bots, or external storage. Sessions live in your device Keychain/Keystore.
                </Text>
              </View>
            </View>
            <View className="flex-row items-start bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
              <FolderSync size={20} color={colors.primary} />
              <View className="flex-1 ml-3">
                <Text className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Cross-Device Virtual Folders
                </Text>
                <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-4">
                  Organize photos, videos, audio, and documents in virtual folders synced across all your devices.
                </Text>
              </View>
            </View>
          </View>
        </View>

        <Pressable
          onPress={() => router.push('/(auth)/phone')}
          accessibilityRole="button"
          className="mt-8 w-full min-h-[54px] justify-center rounded-2xl bg-sky-600 dark:bg-sky-500 items-center active:opacity-85"
        >
          <Text className="text-base font-semibold text-white">Continue with Telegram</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
