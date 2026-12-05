import React, { useRef } from 'react';
import { CheckCircle2, Info, RotateCcw, Upload, X } from 'lucide-react';
import { formatBytes, formatEta, formatSpeed } from '../lib/metadata';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';

export function UploadsView() {
  const {
    session,
    transfers,
    accountLimits,
    channelDeferred,
    uploadNotice,
    queueUploadFiles,
    cancelTransfer,
    retryTransfer,
    dismissTransfer,
    clearUploadNotice,
  } = useCloudDriveStore();

  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Upload Manager</h1>
          <p className="text-sm text-slate-600 mt-0.5 tabular-nums">
            Account upload limit: {formatBytes(accountLimits.maxUploadBytes)} ({accountLimits.maxFileParts} × 512 KB parts)
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              if (selected.length > 0) queueUploadFiles(selected, 'root');
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={channelDeferred || !session?.channel}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Select File</span>
          </button>
        </div>
      </div>

      {uploadNotice && (
        <div
          role="status"
          className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-xs font-medium text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{uploadNotice}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss upload notice"
            onClick={clearUploadNotice}
            className="p-1 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-start gap-3">
        <Info className="w-4 h-4 text-sky-600 mt-0.5 shrink-0" />
        <p className="text-xs text-slate-600 leading-relaxed">
          {accountLimits.disclaimer} Files are read via 512 KiB slices and uploaded directly to your private Telegram channel via MTProto without Base64 conversion. Completed uploads move straight to your Files view.
        </p>
      </div>

      {transfers.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <p className="text-sm font-semibold text-slate-800">No Active Transfers</p>
          <p className="text-xs text-slate-500 mt-1">
            Select files from your device to upload them directly to your private Telegram channel.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {transfers.map((tx) => {
            const pct = Math.min(100, Math.round(tx.progress));
            return (
              <div key={tx.id} className="bg-white border border-slate-200 rounded-2xl p-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">{tx.fileName}</div>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {formatBytes(tx.fileSize)} · {pct}% ·{' '}
                      {tx.status === 'active'
                        ? `${formatSpeed(tx.speedBytesPerSec)} · ETA ${formatEta(tx.remainingBytes, tx.speedBytesPerSec)}`
                        : tx.status}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {tx.status === 'active' && (
                      <button
                        type="button"
                        aria-label={`Cancel ${tx.fileName}`}
                        onClick={() => cancelTransfer(tx.id)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    )}
                    {(tx.status === 'failed' || tx.status === 'cancelled') && (
                      <>
                        <button
                          type="button"
                          aria-label={`Retry ${tx.fileName}`}
                          onClick={() => retryTransfer(tx.id)}
                          className="px-3 py-1.5 rounded-lg bg-sky-600 text-xs font-medium text-white hover:bg-sky-700 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retry</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${tx.fileName}`}
                          onClick={() => dismissTransfer(tx.id)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 inline-flex items-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden mt-3">
                  <div
                    className={`h-full transition-all ${
                      tx.status === 'failed'
                        ? 'bg-rose-600'
                        : tx.status === 'cancelled'
                          ? 'bg-slate-400'
                          : 'bg-sky-600'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {tx.errorMessage && (
                  <p className="text-xs text-rose-700 mt-2">{tx.errorMessage}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
