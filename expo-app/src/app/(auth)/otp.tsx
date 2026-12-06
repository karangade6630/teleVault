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

export default function OtpScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { phoneNumber, submitOtp, loading, error } = useAuthStore();
  const [code, setCode] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleVerify = async () => {
    const trimmed = code.trim();
    if (trimmed.length < 4) {
      setLocalError('Enter the 5-digit Telegram code.');
      return;
    }
    setLocalError(null);
    try {
      const res = await submitOtp(trimmed);
      if (res.requiresPassword) {
        router.replace('/(auth)/two-factor');
      } else {
        router.replace('/(auth)/success');
      }
    } catch {
      // Handled by store error
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314]"
    >
      <AppHeader title="Verification Code" onBack={() => router.back()} />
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
            Enter Telegram Code
          </Text>
          <Text className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Sent to {phoneNumber || 'your Telegram account'}.
          </Text>

          <TextInput
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            maxLength={6}
            placeholder="12345"
            placeholderTextColor={colors.textMuted}
            className="mt-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-4 text-center text-2xl font-bold tracking-widest text-slate-900 dark:text-slate-50"
          />

          {localError || error ? (
            <View className="mt-4">
              <ErrorState
                title="Code Error"
                message={localError || error || 'Invalid code'}
              />
            </View>
          ) : null}

          <Pressable
            onPress={handleVerify}
            disabled={loading}
            className="mt-6 min-h-[54px] justify-center rounded-2xl bg-sky-600 dark:bg-sky-500 items-center active:opacity-85"
          >
            <Text className="text-base font-semibold text-white">
              {loading ? 'Verifying...' : 'Verify Code'}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
