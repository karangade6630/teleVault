import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { AppHeader } from '../../components/common/AppHeader';
import { ErrorState } from '../../components/common/ErrorState';
import { useAuthStore } from '../../stores/authStore';
import { useAppTheme } from '../../theme/tokens';

export default function TwoFactorScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { submitTwoFactor, loading, error } = useAuthStore();
  const [password, setPassword] = useState('');

  const handleSubmit = async () => {
    if (!password.trim()) return;
    try {
      await submitTwoFactor(password);
      router.replace('/(auth)/success');
    } catch {
      // Handled by store error
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314]"
    >
      <AppHeader title="Two-Step Verification" />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 24}
        className="flex-1"
      >
        <ScrollView
          className="flex-1 px-6 pt-6"
          contentContainerStyle={{ paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          <Text className="text-xl font-bold text-slate-900 dark:text-slate-50">
            Cloud Password Required
          </Text>
          <Text className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Your Telegram account has Two-Step Verification enabled. Enter your password to continue.
          </Text>

          <TextInput
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="Telegram 2FA Password"
            placeholderTextColor={colors.textMuted}
            className="mt-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3.5 text-base text-slate-900 dark:text-slate-50"
          />

          {error ? (
            <View className="mt-4">
              <ErrorState title="Authentication Error" message={error} />
            </View>
          ) : null}

          <Pressable
            onPress={handleSubmit}
            disabled={loading}
            className="mt-6 min-h-[54px] justify-center rounded-2xl bg-sky-600 dark:bg-sky-500 items-center active:opacity-85"
          >
            <Text className="text-base font-semibold text-white">
              {loading ? 'Unlocking...' : 'Unlock Account'}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
