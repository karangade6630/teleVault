import React, { useState } from 'react';
import { Lock, RefreshCw, ShieldAlert, UploadCloud } from 'lucide-react';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';

export function ChannelOnboarding() {
  const {
    createPrivateChannel,
    deferChannelOnboarding,
    authLoading,
    channelError,
  } = useCloudDriveStore();

  const [channelTitle, setChannelTitle] = useState('My Cloud Storage');

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
        <div className="w-12 h-12 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center mb-5">
          <Lock className="w-6 h-6 text-sky-600" />
        </div>

        <h1 className="text-2xl font-bold text-slate-900">Create Your Cloud Storage</h1>
        <p className="text-sm text-slate-600 mt-2.5 leading-relaxed">
          We need to create a private Telegram channel in your account to securely store your files, photos, videos and documents. This channel will be used as your personal cloud storage.
        </p>

        <div className="mt-6 space-y-4">
          <div>
            <label htmlFor="channel-title-input" className="block text-xs font-medium text-slate-700 mb-1.5">
              Private Channel Name
            </label>
            <input
              id="channel-title-input"
              type="text"
              value={channelTitle}
              onChange={(e) => setChannelTitle(e.target.value)}
              placeholder="My Cloud Storage"
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <UploadCloud className="w-4 h-4 text-sky-600 mt-0.5 shrink-0" />
              <div className="text-xs text-slate-700 leading-relaxed">
                <span className="font-semibold text-slate-900">Purpose:</span> Files you upload are sent directly to this private broadcast channel with structured metadata captions so your folders stay synced across devices.
              </div>
            </div>
            <div className="h-px bg-slate-200" />
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" />
              <div className="text-xs text-slate-600 leading-relaxed">
                <span className="font-semibold text-slate-900">Privacy & Encryption:</span> The channel remains private with no bots or external accounts. Files are stored on Telegram servers (not Telegram secret-chat E2EE), while local SQLite indexes and cached records are encrypted with AES-256-GCM.
              </div>
            </div>
          </div>

          {channelError && (
            <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 flex items-center justify-between gap-3">
              <span className="text-xs text-rose-800">{channelError}</span>
              <button
                type="button"
                onClick={() => createPrivateChannel(channelTitle)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            </div>
          )}
        </div>

        <div className="mt-7 flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            disabled={authLoading}
            onClick={() => createPrivateChannel(channelTitle)}
            className="flex-1 py-3 px-4 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {authLoading ? 'Creating Private Channel...' : 'Create Channel'}
          </button>
          <button
            type="button"
            onClick={deferChannelOnboarding}
            className="py-3 px-5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Not Now
          </button>
        </div>
      </div>
    </div>
  );
}
