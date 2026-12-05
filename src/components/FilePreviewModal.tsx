import React, { useEffect, useState } from 'react';
import { Download, Loader2, Share2, Trash2, X } from 'lucide-react';
import { classifyMimeType, formatBytes } from '../lib/metadata';
import { loadCachedFileBlob, saveCachedFileBlob } from '../services/localSqlVault';
import { downloadRealFileFromChannel } from '../services/telegramWebClient';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';

export function FilePreviewModal() {
  const { session, files, previewFileId, setPreviewFileId, downloadFile, deleteFile } = useCloudDriveStore();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const file = files.find((f) => f.id === previewFileId && !f.deletedAt);

  useEffect(() => {
    let activeUrl: string | null = null;
    setBlobUrl(null);
    setTextPreview(null);
    setShareNote(null);
    setLoadingPreview(false);
    setPreviewError(null);

    if (!file) return;

    (async () => {
      let blob = await loadCachedFileBlob(file.id);
      if (!blob && session?.channel) {
        setLoadingPreview(true);
        try {
          blob = await downloadRealFileFromChannel({
            channel: session.channel,
            telegramMessageId: file.telegramMessageId,
            mimeType: file.mimeType,
          });
          if (blob) {
            await saveCachedFileBlob(file.id, blob);
          }
        } catch (err) {
          setPreviewError(err instanceof Error ? err.message : 'Failed to load file preview.');
        } finally {
          setLoadingPreview(false);
        }
      }

      if (!blob) return;
      activeUrl = URL.createObjectURL(blob);
      setBlobUrl(activeUrl);

      if (file.mimeType.startsWith('text/') || file.mimeType === 'application/pdf') {
        const txt = await blob.text();
        setTextPreview(txt.slice(0, 4000));
      }
    })();

    return () => {
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [file?.id, session?.channel]);

  if (!file) return null;
  const kind = classifyMimeType(file.mimeType, file.fileName);

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: file.fileName, text: `TeleVault file (${formatBytes(file.fileSize)})` });
        return;
      } catch {
        // Fallback below
      }
    }
    setShareNote('Ready to share via native share sheet on mobile or download directly here.');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="preview-modal-title" className="text-base font-bold text-slate-900 truncate">
              {file.fileName}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {formatBytes(file.fileSize)} · {file.mimeType} · Message #{file.telegramMessageId}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close preview"
            onClick={() => setPreviewFileId(null)}
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="rounded-xl bg-slate-50 border border-slate-200 overflow-hidden flex items-center justify-center min-h-[220px]">
            {loadingPreview ? (
              <div className="p-8 text-center flex flex-col items-center gap-2">
                <Loader2 className="w-6 h-6 text-sky-600 animate-spin" />
                <p className="text-xs font-semibold text-slate-700">Loading preview from Telegram...</p>
              </div>
            ) : previewError ? (
              <div className="p-8 text-center">
                <p className="text-xs font-medium text-rose-700">{previewError}</p>
              </div>
            ) : kind === 'images' && (blobUrl || file.thumbnailDataUrl) ? (
              <img
                src={blobUrl || file.thumbnailDataUrl || ''}
                alt={file.fileName}
                referrerPolicy="no-referrer"
                className="max-h-80 w-auto object-contain"
              />
            ) : kind === 'videos' && blobUrl ? (
              <video controls src={blobUrl} className="max-h-80 w-full bg-slate-900" />
            ) : kind === 'music' && blobUrl ? (
              <div className="p-6 w-full">
                <audio controls src={blobUrl} className="w-full" />
              </div>
            ) : textPreview ? (
              <pre className="p-4 text-xs font-mono text-slate-800 whitespace-pre-wrap w-full overflow-x-auto">
                {textPreview}
              </pre>
            ) : (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-slate-700">{file.fileName}</p>
                <p className="text-xs text-slate-500 mt-1">
                  Download the file to open it with a compatible application.
                </p>
              </div>
            )}
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs space-y-1.5 font-mono text-slate-700">
            <div>schemaVersion: 1 · type: file</div>
            <div className="truncate">checksum (SHA-256): {file.checksum}</div>
            <div>channel: {file.telegramChannelId} · uploadedAt: {file.uploadedAt}</div>
          </div>

          {shareNote && <p className="text-xs text-sky-700">{shareNote}</p>}
        </div>

        <div className="px-5 py-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={async () => {
              await deleteFile(file.id);
              setPreviewFileId(null);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete</span>
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
              <span>Share</span>
            </button>
            <button
              type="button"
              onClick={() => downloadFile(file.id)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download Original</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
