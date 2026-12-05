import React, { useEffect, useState } from 'react';
import { Clock, Database, HardDrive, LogOut, Plus, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { formatBytes } from '../lib/metadata';
import { buildFolderPathMap, MAX_LOCAL_METADATA_LIMIT, MIN_LOCAL_METADATA_LIMIT } from '../lib/syncEngine';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';
import { ConfirmationModal } from './ConfirmationModal';

export function SettingsView() {
  const {
    session,
    files,
    folders,
    lruCacheBytes,
    maxLruCacheBytes,
    cachedFileIds,
    localMetadataLimit,
    lifecycleRules,
    syncNotice,
    setLocalMetadataLimit,
    addLifecycleRule,
    toggleLifecycleRule,
    deleteLifecycleRule,
    applyLifecycleRulesNow,
    clearLocalCache,
    logout,
  } = useCloudDriveStore();

  const [confirmLogout, setConfirmLogout] = useState(false);
  const [limitInput, setLimitInput] = useState(String(localMetadataLimit));
  const [savingLimit, setSavingLimit] = useState(false);

  const [ruleFolderId, setRuleFolderId] = useState('all');
  const [ruleDays, setRuleDays] = useState('30');

  useEffect(() => {
    setLimitInput(String(localMetadataLimit));
  }, [localMetadataLimit]);

  const activeFileCount = files.filter((f) => !f.deletedAt).length;
  const activeFolders = folders.filter((f) => !f.deletedAt);
  const folderPathMap = buildFolderPathMap(folders);

  const handleSaveLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(limitInput, 10);
    if (!Number.isFinite(parsed)) return;
    setSavingLimit(true);
    try {
      await setLocalMetadataLimit(parsed);
    } finally {
      setSavingLimit(false);
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedDays = Number.parseInt(ruleDays, 10);
    if (!Number.isFinite(parsedDays) || parsedDays <= 0) return;
    const folderLabel =
      ruleFolderId === 'all'
        ? 'All Bucket Prefixes'
        : ruleFolderId === 'root'
          ? 'Root (/)'
          : folderPathMap.get(ruleFolderId) ?? 'Folder';
    await addLifecycleRule(ruleFolderId, folderLabel, parsedDays);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Settings</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Security, encrypted local DB retention, object lifecycle rules, LRU cache, and Expo parity.
        </p>
      </div>

      {syncNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs font-medium text-emerald-900">
          {syncNotice}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-sky-600 mt-0.5 shrink-0" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">Security & Encryption at Rest</h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Local metadata, virtual folder indexes, and Telegram session strings are encrypted at rest with AES-256-GCM. Files uploaded to your private channel reside on Telegram infrastructure (not Telegram Secret Chats).
            </p>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 text-xs text-slate-600 tabular-nums">
          Signed in as <strong className="text-slate-900">{session?.firstName}</strong> ({session?.phone})
        </div>
      </div>

      <form onSubmit={handleSaveLimit} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <Database className="w-5 h-5 text-sky-600 mt-0.5 shrink-0" />
          <div className="flex-1">
            <h2 className="text-base font-semibold text-slate-900">Local DB File Metadata Retention</h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Controls how many latest uploaded files&apos; IDs and metadata stay saved in local encrypted DB ({activeFileCount} currently loaded · {localMetadataLimit} limit). Extra files loaded via &ldquo;Load More&rdquo; are cached while active and automatically pruned after inactivity or app close so only your latest {localMetadataLimit} files remain persisted locally.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end gap-3 pt-1">
          <div className="flex-1 max-w-xs">
            <label htmlFor="local-metadata-limit" className="block text-xs font-medium text-slate-700 mb-1.5">
              Max Files Saved Locally ({MIN_LOCAL_METADATA_LIMIT}–{MAX_LOCAL_METADATA_LIMIT})
            </label>
            <input
              id="local-metadata-limit"
              type="number"
              min={MIN_LOCAL_METADATA_LIMIT}
              max={MAX_LOCAL_METADATA_LIMIT}
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
          <button
            type="submit"
            disabled={savingLimit}
            className="px-4 py-2.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {savingLimit ? 'Saving...' : 'Save Retention Limit'}
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Clock className="w-5 h-5 text-sky-600 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Object Lifecycle Rules</h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Automatically move non-held objects matching a prefix to Trash after a retention window. Objects with an active Temporary Hold are never expired.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={lifecycleRules.length === 0}
            onClick={() => void applyLifecycleRulesNow()}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Run Lifecycle Check
          </button>
        </div>

        <form onSubmit={handleAddRule} className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label htmlFor="lifecycle-prefix" className="block text-xs font-medium text-slate-700 mb-1">
              Target Prefix
            </label>
            <select
              id="lifecycle-prefix"
              value={ruleFolderId}
              onChange={(e) => setRuleFolderId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 bg-white"
            >
              <option value="all">All Bucket Prefixes</option>
              <option value="root">Root (/)</option>
              {activeFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  {folderPathMap.get(f.id) || f.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="lifecycle-days" className="block text-xs font-medium text-slate-700 mb-1">
              Soft-Delete After (Days)
            </label>
            <input
              id="lifecycle-days"
              type="number"
              min={1}
              max={3650}
              value={ruleDays}
              onChange={(e) => setRuleDays(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 tabular-nums"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Lifecycle Rule</span>
            </button>
          </div>
        </form>

        {lifecycleRules.length > 0 && (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {lifecycleRules.map((rule) => (
              <div key={rule.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{rule.folderName}</div>
                  <div className="text-slate-500 mt-0.5 tabular-nums">
                    Soft-delete after {rule.expireAfterDays} days · {rule.enabled ? 'Enabled' : 'Paused'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void toggleLifecycleRule(rule.id)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {rule.enabled ? 'Pause' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete rule ${rule.folderName}`}
                    onClick={() => void deleteLifecycleRule(rule.id)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <HardDrive className="w-5 h-5 text-slate-600 mt-0.5 shrink-0" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">Local LRU Download Cache</h2>
            <p className="text-xs text-slate-600 mt-1 tabular-nums">
              {cachedFileIds.length} cached items · {formatBytes(lruCacheBytes)} used of {formatBytes(maxLruCacheBytes)} budget. Clearing local cache never deletes files from Telegram.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={clearLocalCache}
          className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Clear Local Cache
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2.5">
          <Smartphone className="w-5 h-5 text-sky-600" />
          <h2 className="text-base font-semibold text-slate-900">Expo React Native Project & MTProto Audit</h2>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          The pure JavaScript Expo Development Build codebase lives in <span className="font-mono text-slate-800">/expo-app/</span> with Metro polyfills (<span className="font-mono">react-native-quick-crypto</span>, <span className="font-mono">react-native-get-random-values</span>, <span className="font-mono">buffer</span>, <span className="font-mono">useWSS: true</span>), <span className="font-mono">expo-secure-store</span>, <span className="font-mono">expo-sqlite</span> migrations, and disk-backed <span className="font-mono">expo-file-system</span> chunked MTProto transfers.
        </p>
      </div>

      <div className="pt-2">
        <button
          type="button"
          onClick={() => setConfirmLogout(true)}
          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-semibold hover:bg-rose-100 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Log Out of Telegram</span>
        </button>
      </div>

      <ConfirmationModal
        open={confirmLogout}
        title="Log out of Telegram?"
        message="Your encrypted session and local cache on this device will be cleared. Your files remain safely stored in your private Telegram channel."
        confirmLabel="Log Out"
        destructive
        onCancel={() => setConfirmLogout(false)}
        onConfirm={async () => {
          setConfirmLogout(false);
          await logout();
        }}
      />
    </div>
  );
}
