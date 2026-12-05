import React from 'react';
import { Database, RefreshCw } from 'lucide-react';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';

export function SyncStatusView() {
  const {
    session,
    folders,
    files,
    tombstones,
    remoteMessages,
    lastSyncedMessageId,
    channelPts,
    lastSyncAt,
    syncing,
    syncNotice,
    runSync,
  } = useCloudDriveStore();

  const activeFolders = folders.filter((f) => !f.deletedAt);
  const activeFiles = files.filter((f) => !f.deletedAt);
  const directCount = activeFiles.filter((f) => f.sourceType === 'telegram_direct').length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Storage & Sync Status</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Two-way synchronization, direct Telegram channel upload ingestion, and full channel recovery.
        </p>
      </div>

      {syncNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs font-medium text-emerald-900">
          {syncNotice}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="text-xs text-slate-500">Incremental Cursor & PTS</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1.5 tabular-nums">
            #{lastSyncedMessageId} · PTS {channelPts}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {remoteMessages.length} synced channel metadata messages
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="text-xs text-slate-500">Indexed Hierarchy</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1.5 tabular-nums">
            {activeFolders.length} / {activeFiles.length}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            Virtual folders / Active files ({directCount} direct Telegram)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="text-xs text-slate-500">Deletion Tombstones</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1.5 tabular-nums">
            {tombstones.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">Synced both ways with Telegram</div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Channel Discovery & Recovery</h2>
          <p className="text-xs text-slate-600 mt-1 tabular-nums">
            Connected channel: {session?.channel?.title || 'None'} ({session?.channel?.channelId || 'N/A'}) · Last synced:{' '}
            {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : 'Never'}
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={syncing || !session?.channel}
            onClick={() => runSync(false)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
            <span>Run Incremental Sync</span>
          </button>

          <button
            type="button"
            disabled={syncing || !session?.channel}
            onClick={() => runSync(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <Database className="w-4 h-4" />
            <span>Rebuild Local Index (Full Sync)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
