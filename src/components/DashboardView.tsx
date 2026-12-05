import React, { useRef } from 'react';
import {
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  Music,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { classifyMimeType, formatBytes } from '../lib/metadata';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';

export function DashboardView() {
  const {
    session,
    files,
    transfers,
    accountLimits,
    lruCacheBytes,
    syncing,
    channelDeferred,
    setAuthStep,
    setActiveTab,
    setFilterCategory,
    setPreviewFileId,
    queueUploadFiles,
    runSync,
  } = useCloudDriveStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeFiles = files.filter((f) => !f.deletedAt);
  const totalBytes = activeFiles.reduce((acc, f) => acc + f.fileSize, 0);
  const imageBytes = activeFiles
    .filter((f) => classifyMimeType(f.mimeType, f.fileName) === 'images')
    .reduce((acc, f) => acc + f.fileSize, 0);
  const videoBytes = activeFiles
    .filter((f) => classifyMimeType(f.mimeType, f.fileName) === 'videos')
    .reduce((acc, f) => acc + f.fileSize, 0);
  const docBytes = activeFiles
    .filter((f) => classifyMimeType(f.mimeType, f.fileName) === 'documents')
    .reduce((acc, f) => acc + f.fileSize, 0);
  const musicBytes = activeFiles
    .filter((f) => classifyMimeType(f.mimeType, f.fileName) === 'music')
    .reduce((acc, f) => acc + f.fileSize, 0);

  const imageCount = activeFiles.filter((f) => classifyMimeType(f.mimeType, f.fileName) === 'images').length;
  const videoCount = activeFiles.filter((f) => classifyMimeType(f.mimeType, f.fileName) === 'videos').length;
  const docCount = activeFiles.filter((f) => classifyMimeType(f.mimeType, f.fileName) === 'documents').length;
  const musicCount = activeFiles.filter((f) => classifyMimeType(f.mimeType, f.fileName) === 'music').length;

  const recentFiles = [...activeFiles]
    .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime())
    .slice(0, 6);

  const openCategory = (cat: 'images' | 'videos' | 'documents' | 'music') => {
    setFilterCategory(cat);
    setActiveTab('search');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Home Dashboard</h1>
          <p className="text-sm text-slate-600 mt-0.5 tabular-nums">
            {activeFiles.length} stored files · {formatBytes(totalBytes)} indexed across virtual folders
          </p>
        </div>

        <div className="flex items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              if (selected.length > 0) {
                queueUploadFiles(selected, null);
                setActiveTab('uploads');
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={channelDeferred || !session?.channel}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Files</span>
          </button>
        </div>
      </div>

      {channelDeferred || !session?.channel ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-amber-950">Storage Channel Not Created Yet</h2>
            <p className="text-xs text-amber-900 mt-1">
              Create your private Telegram channel before uploading files or syncing across devices.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAuthStep('channel_onboarding')}
            className="px-4 py-2.5 rounded-xl bg-amber-900 text-white text-xs font-semibold hover:bg-amber-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Set Up Channel
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-sky-600" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">{session.channel.title}</h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                Private Broadcast Channel · ID {session.channel.channelId} · Direct MTProto Sync
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => runSync(false)}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Channel Storage Usage</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {session?.channel ? `${session.channel.title} · ` : 'Local vault · '}
              {activeFiles.length} {activeFiles.length === 1 ? 'object' : 'objects'} indexed
            </p>
          </div>
          <span className="inline-flex items-center self-start sm:self-auto px-3 py-1 rounded-full bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-800">
            ∞ Unlimited Channel Space
          </span>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {formatBytes(totalBytes)}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            Available: Unlimited · Per-file limit: {formatBytes(accountLimits.maxUploadBytes)}{' '}
            ({accountLimits.isPremium ? 'Premium' : 'Standard'})
          </div>
        </div>

        <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
          {totalBytes > 0 && (
            <>
              {imageBytes > 0 && (
                <div
                  title={`Images: ${formatBytes(imageBytes)}`}
                  className="bg-sky-600 h-full"
                  style={{ width: `${Math.max(2, (imageBytes / totalBytes) * 100)}%` }}
                />
              )}
              {videoBytes > 0 && (
                <div
                  title={`Videos: ${formatBytes(videoBytes)}`}
                  className="bg-indigo-500 h-full"
                  style={{ width: `${Math.max(2, (videoBytes / totalBytes) * 100)}%` }}
                />
              )}
              {docBytes > 0 && (
                <div
                  title={`Documents: ${formatBytes(docBytes)}`}
                  className="bg-amber-500 h-full"
                  style={{ width: `${Math.max(2, (docBytes / totalBytes) * 100)}%` }}
                />
              )}
              {musicBytes > 0 && (
                <div
                  title={`Music: ${formatBytes(musicBytes)}`}
                  className="bg-emerald-500 h-full"
                  style={{ width: `${Math.max(2, (musicBytes / totalBytes) * 100)}%` }}
                />
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 tabular-nums">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sky-600" />
              Images {formatBytes(imageBytes)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-indigo-500" />
              Videos {formatBytes(videoBytes)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              Docs {formatBytes(docBytes)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Music {formatBytes(musicBytes)}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-slate-500">Local cache: {formatBytes(lruCacheBytes)}</span>
            <button
              type="button"
              onClick={() => setActiveTab('files')}
              className="font-semibold text-sky-700 hover:underline cursor-pointer"
            >
              Manage Files
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => openCategory('images')}
          className="text-left bg-white border border-slate-200 rounded-2xl p-4 hover:border-sky-300 transition-colors cursor-pointer"
        >
          <ImageIcon className="w-5 h-5 text-sky-600" />
          <div className="text-2xl font-bold text-slate-900 mt-3 tabular-nums">{imageCount}</div>
          <div className="text-xs text-slate-500 mt-0.5">Images</div>
        </button>

        <button
          type="button"
          onClick={() => openCategory('videos')}
          className="text-left bg-white border border-slate-200 rounded-2xl p-4 hover:border-sky-300 transition-colors cursor-pointer"
        >
          <Film className="w-5 h-5 text-sky-600" />
          <div className="text-2xl font-bold text-slate-900 mt-3 tabular-nums">{videoCount}</div>
          <div className="text-xs text-slate-500 mt-0.5">Videos</div>
        </button>

        <button
          type="button"
          onClick={() => openCategory('documents')}
          className="text-left bg-white border border-slate-200 rounded-2xl p-4 hover:border-sky-300 transition-colors cursor-pointer"
        >
          <FileText className="w-5 h-5 text-sky-600" />
          <div className="text-2xl font-bold text-slate-900 mt-3 tabular-nums">{docCount}</div>
          <div className="text-xs text-slate-500 mt-0.5">Documents</div>
        </button>

        <button
          type="button"
          onClick={() => openCategory('music')}
          className="text-left bg-white border border-slate-200 rounded-2xl p-4 hover:border-sky-300 transition-colors cursor-pointer"
        >
          <Music className="w-5 h-5 text-sky-600" />
          <div className="text-2xl font-bold text-slate-900 mt-3 tabular-nums">{musicCount}</div>
          <div className="text-xs text-slate-500 mt-0.5">Music</div>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent Files</h2>
            <button
              type="button"
              onClick={() => setActiveTab('files')}
              className="text-xs font-medium text-sky-700 hover:underline cursor-pointer"
            >
              Browse All Folders
            </button>
          </div>
          {recentFiles.length === 0 ? (
            <div className="p-8 text-center">
              <FolderOpen className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700">No files in your cloud channel yet</p>
              <p className="text-xs text-slate-500 mt-1">Upload a document, photo, or video to get started.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentFiles.map((file) => (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setPreviewFileId(file.id)}
                  className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-slate-50 transition-colors text-left cursor-pointer"
                >
                  <div className="min-w-0 pr-4">
                    <div className="text-sm font-medium text-slate-900 truncate">{file.fileName}</div>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {formatBytes(file.fileSize)} · {file.mimeType} · Msg #{file.telegramMessageId}
                    </div>
                  </div>
                  <span className="text-xs font-medium text-sky-700 whitespace-nowrap shrink-0">
                    Preview
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900">Upload Activity</h2>
              <button
                type="button"
                onClick={() => setActiveTab('uploads')}
                className="text-xs font-medium text-sky-700 hover:underline cursor-pointer"
              >
                Open Queue
              </button>
            </div>
            {transfers.length === 0 ? (
              <p className="text-xs text-slate-500 leading-relaxed mt-2">
                No queued transfers right now. Select files from your device to stream them in 512 KiB MTProto parts to your private channel.
              </p>
            ) : (
              <div className="space-y-3 mt-2">
                {transfers.slice(0, 4).map((t) => (
                  <div key={t.id} className="pb-3 border-b border-slate-100 last:border-b-0 last:pb-0">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 truncate pr-2">{t.fileName}</span>
                      <span className="font-mono text-slate-600 tabular-nums">{Math.round(t.progress)}%</span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1.5">
                      <div
                        className="h-full bg-sky-600 transition-all"
                        style={{ width: `${Math.round(t.progress)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 mt-4 border-t border-slate-100 text-xs text-slate-500 tabular-nums">
            Encrypted local vault: AES-256-GCM active
          </div>
        </div>
      </div>
    </div>
  );
}
