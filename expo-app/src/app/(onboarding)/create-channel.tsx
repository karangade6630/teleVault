import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Lock, ShieldAlert, Radio } from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { ErrorState } from '../../components/common/ErrorState';
import { useAppTheme } from '../../theme/tokens';

export default function CreateChannelScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const {
    availableChannels,
    refreshAvailableChannels,
    selectExistingChannel,
    createStorageChannel,
    loading,
    error,
  } = useAuthStore();
  const [channelTitle, setChannelTitle] = useState('My Cloud Storage');

  useEffect(() => {
    void refreshAvailableChannels();
  }, [refreshAvailableChannels]);

  const handleCreate = async () => {
    try {
      await createStorageChannel(channelTitle.trim() || 'My Cloud Storage');
      router.replace('/(tabs)');
    } catch {
      // Store error shown below
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314]"
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 24 : 0}
        className="flex-1"
      >
        <ScrollView
          className="flex-1 px-6 pt-8"
          contentContainerStyle={{ paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
        <View className="w-14 h-14 rounded-2xl bg-sky-50 dark:bg-sky-950 border border-sky-200 dark:border-sky-800 items-center justify-center mb-5">
          <Lock size={26} color={colors.primary} />
        </View>

        <Text className="text-2xl font-bold text-slate-900 dark:text-slate-50">
          Create Your Cloud Storage
        </Text>
        <Text className="text-sm text-slate-600 dark:text-slate-400 mt-3 leading-6">
          Create a dedicated private Telegram broadcast channel to store your files, photos, videos, and documents—or connect an existing private channel below.
        </Text>

        <View className="mt-6 bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800">
          <Text className="text-xs font-medium text-slate-500 dark:text-slate-400">
            New Channel Name
          </Text>
          <TextInput
            value={channelTitle}
            onChangeText={setChannelTitle}
            placeholder="My Cloud Storage"
            placeholderTextColor={colors.textMuted}
            className="mt-1.5 text-base font-semibold text-slate-900 dark:text-slate-50 border-b border-slate-200 dark:border-slate-700 pb-2"
          />
          <Text className="text-xs text-slate-500 dark:text-slate-400 mt-3 leading-4">
            Private broadcast channel where uploaded files and virtual folder metadata reside. No bots or external accounts are added.
          </Text>
        </View>

        {availableChannels.length > 0 ? (
          <View className="mt-5">
            <Text className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
              Or Connect Existing Channel
            </Text>
            <View className="gap-2">
              {availableChannels.slice(0, 5).map((ch) => (
                <Pressable
                  key={ch.channelId}
                  onPress={async () => {
                    await selectExistingChannel(ch);
                    router.replace('/(tabs)');
                  }}
                  className="flex-row items-center p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 active:opacity-80"
                >
                  <Radio size={18} color={colors.primary} />
                  <View className="flex-1 ml-3">
                    <Text
                      numberOfLines={1}
                      className="text-sm font-semibold text-slate-900 dark:text-slate-50"
                    >
                      {ch.title}
                    </Text>
                    <Text className="text-xs text-slate-500 dark:text-slate-400">
                      ID {ch.channelId} · {ch.isPrivate ? 'Private' : 'Public'}
                    </Text>
                  </View>
                  <Text className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                    Connect
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        <View className="mt-5 bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 flex-row items-start">
          <ShieldAlert size={18} color={colors.textSecondary} />
          <Text className="flex-1 ml-3 text-xs text-slate-600 dark:text-slate-400 leading-4">
            Privacy notice: Files reside on Telegram cloud servers inside your private channel, not Telegram Secret Chats. Local metadata in SQLite is encrypted with AES-256-GCM.
          </Text>
        </View>

        {error ? (
          <View className="mt-4">
            <ErrorState
              title="Channel Creation Failed"
              message={error}
              onRetry={handleCreate}
            />
          </View>
        ) : null}

        <View className="mt-8 gap-3">
          <Pressable
            onPress={handleCreate}
            disabled={loading}
            className="w-full min-h-[54px] justify-center rounded-2xl bg-sky-600 dark:bg-sky-500 items-center active:opacity-85"
          >
            <Text className="text-base font-semibold text-white">
              {loading ? 'Creating Private Channel...' : 'Create New Private Channel'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => router.replace('/(tabs)')}
            className="w-full min-h-[48px] justify-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 items-center"
          >
            <Text className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Skip for Now
            </Text>
          </Pressable>
        </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
