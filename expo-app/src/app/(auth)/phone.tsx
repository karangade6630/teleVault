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

const COUNTRY_CODES = [
  { code: '+1', label: 'US / CA (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+49', label: 'DE (+49)' },
  { code: '+91', label: 'IN (+91)' },
  { code: '+65', label: 'SG (+65)' },
] as const;

export default function PhoneScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { sendCode, loading, error } = useAuthStore();
  const [countryCode, setCountryCode] = useState<string>('+1');
  const [localNumber, setLocalNumber] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = async () => {
    const digits = localNumber.replace(/\D/g, '');
    if (digits.length < 6) {
      setValidationError('Enter a valid phone number.');
      return;
    }
    setValidationError(null);
    try {
      await sendCode(`${countryCode}${digits}`);
      router.push('/(auth)/otp');
    } catch {
      // Store error displays below
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      className="flex-1 bg-slate-50 dark:bg-[#131314]"
    >
      <AppHeader title="Sign in to Telegram" onBack={() => router.back()} />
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
          Your Phone Number
        </Text>
        <Text className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Telegram will send a one-time verification code to your Telegram app or SMS.
        </Text>

        <View className="flex-row flex-wrap gap-2 mt-5">
          {COUNTRY_CODES.map((c) => {
            const active = countryCode === c.code;
            return (
              <Pressable
                key={c.code}
                onPress={() => setCountryCode(c.code)}
                className={`px-3.5 min-h-[40px] justify-center rounded-xl border ${
                  active
                    ? 'bg-sky-50 dark:bg-sky-950 border-sky-600 dark:border-sky-400'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                }`}
              >
                <Text
                  className={`text-xs font-medium ${
                    active
                      ? 'text-sky-700 dark:text-sky-300'
                      : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {c.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View className="mt-4 flex-row items-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 min-h-[54px]">
          <Text className="text-base font-semibold text-slate-700 dark:text-slate-300 mr-3">
            {countryCode}
          </Text>
          <TextInput
            value={localNumber}
            onChangeText={setLocalNumber}
            keyboardType="phone-pad"
            placeholder="555 019 2834"
            placeholderTextColor={colors.textMuted}
            className="flex-1 text-base text-slate-900 dark:text-slate-50 py-3"
          />
        </View>

        {validationError || error ? (
          <View className="mt-4">
            <ErrorState
              title="Phone Verification"
              message={validationError || error || 'Verification error'}
            />
          </View>
        ) : null}

        <Pressable
          onPress={handleSubmit}
          disabled={loading}
          className="mt-6 min-h-[54px] justify-center rounded-2xl bg-sky-600 dark:bg-sky-500 items-center active:opacity-85"
        >
          <Text className="text-base font-semibold text-white">
            {loading ? 'Sending Code...' : 'Send Verification Code'}
          </Text>
        </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
