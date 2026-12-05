import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Cloud,
  FolderSync,
  KeyRound,
  Lock,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { getTelegramConfig } from '../services/telegramWebClient';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';

const COUNTRY_CODES = [
  { code: '+1', label: 'United States / Canada (+1)' },
  { code: '+44', label: 'United Kingdom (+44)' },
  { code: '+49', label: 'Germany (+49)' },
  { code: '+91', label: 'India (+91)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+81', label: 'Japan (+81)' },
];

export function AuthFlow() {
  const {
    authStep,
    setAuthStep,
    pendingPhone,
    authError,
    authLoading,
    session,
    requestOtp,
    verifyOtp,
    verifyTwoFactor,
  } = useCloudDriveStore();

  const [countryCode, setCountryCode] = useState('+1');
  const [phoneInput, setPhoneInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');

  const tgConfig = getTelegramConfig();

  if (authStep === 'welcome') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch bg-white border border-slate-200 rounded-2xl p-6 sm:p-10">
          <div className="flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-xl bg-sky-600 text-white flex items-center justify-center mb-6">
                <Cloud className="w-6 h-6" />
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-slate-900 text-balance">
                Personal cloud storage backed by your Telegram account.
              </h1>
              <p className="text-base text-slate-600 mt-4 leading-relaxed">
                TeleVault Cloud connects directly to Telegram via MTProto and stores files inside a private channel you own, with local AES-256-GCM metadata encryption at rest.
              </p>

              {!tgConfig.isConfigured && (
                <div
                  role="alert"
                  className="mt-5 rounded-xl bg-amber-50 border border-amber-200 p-3.5 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
                  <p className="text-xs text-amber-900 leading-relaxed">
                    Developer credentials <span className="font-mono font-semibold">VITE_TELEGRAM_API_ID</span> and{' '}
                    <span className="font-mono font-semibold">VITE_TELEGRAM_API_HASH</span> are not configured in this environment. Set them in <span className="font-mono">.env</span> or AI Studio Secrets to enable live Telegram OTP delivery.
                  </p>
                </div>
              )}
            </div>

            <div className="mt-8">
              <button
                type="button"
                onClick={() => setAuthStep('phone')}
                className="px-6 py-3 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign in with Telegram
              </button>
            </div>
          </div>

          <div className="bg-slate-50 rounded-xl border border-slate-200 p-6 flex flex-col justify-center gap-6">
            <div className="flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-sky-600" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Direct MTProto Client</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Communicates directly with Telegram servers over MTProto WebSockets with no bots, AWS S3, or external cloud storage.
                </p>
              </div>
            </div>

            <div className="h-px bg-slate-200" />

            <div className="flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                <FolderSync className="w-5 h-5 text-sky-600" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Cross-Device Virtual Folders</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Structured message metadata and deletion tombstones rebuild your folder tree cleanly on any new device.
                </p>
              </div>
            </div>

            <div className="h-px bg-slate-200" />

            <div className="flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5 text-sky-600" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Encrypted Metadata at Rest</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Local folder indexes, session strings, and cached records are encrypted with AES-256-GCM before persistence.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (authStep === 'phone') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
          <button
            type="button"
            onClick={() => setAuthStep('welcome')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 mb-6 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          <div className="w-11 h-11 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center mb-4">
            <Phone className="w-5 h-5 text-sky-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Enter your phone number</h1>
          <p className="text-sm text-slate-600 mt-1.5">
            Telegram will send a real login verification code to your Telegram app or SMS.
          </p>

          <form
            className="mt-6 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const digits = phoneInput.replace(/\D/g, '');
              await requestOtp(`${countryCode}${digits}`);
            }}
          >
            <div>
              <label htmlFor="country-select" className="block text-xs font-medium text-slate-700 mb-1.5">
                Country Code
              </label>
              <select
                id="country-select"
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="phone-input" className="block text-xs font-medium text-slate-700 mb-1.5">
                Phone Number
              </label>
              <div className="flex items-center rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 focus-within:ring-2 focus-within:ring-sky-500">
                <span className="text-sm font-mono font-medium text-slate-600 pr-2.5 border-r border-slate-200 mr-2.5 tabular-nums">
                  {countryCode}
                </span>
                <input
                  id="phone-input"
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="Enter your phone number"
                  className="w-full text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none tabular-nums"
                />
              </div>
            </div>

            {authError && (
              <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-800 leading-relaxed">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-3 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {authLoading ? 'Connecting to Telegram...' : 'Send Verification Code'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (authStep === 'otp') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
          <button
            type="button"
            onClick={() => setAuthStep('phone')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 mb-6 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Change Number</span>
          </button>

          <h1 className="text-xl font-bold text-slate-900">Enter verification code</h1>
          <p className="text-sm text-slate-600 mt-1.5">
            Enter the code Telegram sent to <span className="font-mono font-medium text-slate-900">{pendingPhone}</span>.
          </p>

          <form
            className="mt-6 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              await verifyOtp(otpInput);
            }}
          >
            <div>
              <label htmlFor="otp-input" className="block text-xs font-medium text-slate-700 mb-1.5">
                Verification Code
              </label>
              <input
                id="otp-input"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value)}
                placeholder="12345"
                className="w-full rounded-xl border border-slate-200 px-4 py-3 text-center font-mono text-xl font-semibold tracking-[0.3em] text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 tabular-nums"
              />
            </div>

            {authError && (
              <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-800 leading-relaxed">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-3 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {authLoading ? 'Verifying with Telegram...' : 'Verify Code'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (authStep === 'two_factor') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
          <div className="w-11 h-11 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center mb-4">
            <KeyRound className="w-5 h-5 text-sky-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Two-Step Verification</h1>
          <p className="text-sm text-slate-600 mt-1.5">
            Your Telegram account requires your cloud password to complete SRP authentication.
          </p>

          <form
            className="mt-6 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              await verifyTwoFactor(passwordInput);
            }}
          >
            <div>
              <label htmlFor="twofa-input" className="block text-xs font-medium text-slate-700 mb-1.5">
                Cloud Password
              </label>
              <input
                id="twofa-input"
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter your Telegram 2FA password"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            {authError && (
              <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-800 leading-relaxed">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-3 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {authLoading ? 'Verifying Password...' : 'Unlock Account'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 text-center">
        <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto mb-4">
          <CheckCircle2 className="w-6 h-6 text-emerald-600" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">Telegram Account Connected</h1>
        <p className="text-sm text-slate-600 mt-2">
          Authenticated as <span className="font-semibold text-slate-900">{session?.firstName}</span> ({session?.phone}). Your MTProto session is encrypted and persisted locally.
        </p>

        <button
          type="button"
          onClick={() => setAuthStep(session?.channel ? 'ready' : 'channel_onboarding')}
          className="mt-6 w-full py-3 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 transition-colors cursor-pointer"
        >
          {session?.channel ? 'Open My Cloud Storage' : 'Continue to Storage Setup'}
        </button>
      </div>
    </div>
  );
}
