import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  Lock,
  Plus,
  Shield,
  ShieldOff,
  Trash2,
  X,
} from 'lucide-react';
import { CustomMetadataMap, formatBytes } from '../lib/metadata';
import { buildFolderPathMap, getObjectPrefixPath } from '../lib/syncEngine';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';

interface CustomPair {
  id: string;
  key: string;
  value: string;
}

export function ObjectInspectorDrawer() {
  const {
    files,
    folders,
    inspectedFileId,
    setInspectedFileId,
    setPreviewFileId,
    downloadFile,
    deleteFile,
    restoreFile,
    purgeDeletedFile,
    toggleObjectHold,
    updateObjectMetadata,
  } = useCloudDriveStore();

  const file = files.find((f) => f.id === inspectedFileId) ?? null;
  const folderPathMap = buildFolderPathMap(folders);

  const [mimeInput, setMimeInput] = useState('');
  const [cacheControlInput, setCacheControlInput] = useState('');
  const [pairs, setPairs] = useState<CustomPair[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedChecksum, setCopiedChecksum] = useState(false);

  useEffect(() => {
    if (!file) return;
    setMimeInput(file.mimeType);
    setCacheControlInput(file.cacheControl ?? '');
    const entries = Object.entries(file.customMetadata ?? {});
    setPairs(
      entries.map(([key, value], idx) => ({
        id: `${file.id}-${idx}-${key}`,
        key,
        value,
      }))
    );
    setSaveError(null);
    setCopiedChecksum(false);
  }, [file?.id, file?.mimeType, file?.cacheControl, file?.customMetadata]);

  if (!file) return null;

  const prefixPath = getObjectPrefixPath(file, folderPathMap);
  const isHeld = Boolean(file.temporaryHold);

  const handleCopyChecksum = async () => {
    try {
      await navigator.clipboard.writeText(file.checksum);
      setCopiedChecksum(true);
      setTimeout(() => setCopiedChecksum(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const handleAddPair = () => {
    setPairs((prev) => [
      ...prev,
      { id: `pair_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, key: '', value: '' },
    ]);
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);

    const customMetadata: CustomMetadataMap = {};
    for (const pair of pairs) {
      const k = pair.key.trim();
      const v = pair.value.trim();
      if (!k && !v) continue;
      if (!k) {
        setSaveError('Custom metadata keys cannot be empty.');
        return;
      }
      customMetadata[k] = v;
    }

    setSaving(true);
    try {
      await updateObjectMetadata(file.id, {
        mimeType: mimeInput.trim() || file.mimeType,
        cacheControl: cacheControlInput.trim(),
        customMetadata,
      });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save metadata.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        aria-hidden="true"
        onClick={() => setInspectedFileId(null)}
        className="fixed inset-0 bg-slate-900/30 transition-opacity"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="inspector-object-title"
        className="relative z-10 w-full max-w-md bg-white border-l border-slate-200 h-full flex flex-col"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500 font-mono truncate">
              Prefix {prefixPath}
            </div>
            <h2
              id="inspector-object-title"
              className="text-base font-bold text-slate-900 truncate mt-0.5"
            >
              {file.fileName}
            </h2>
          </div>

          <button
            type="button"
            aria-label="Close object details"
            onClick={() => setInspectedFileId(null)}
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap items-center gap-2 bg-slate-50/70">
          <button
            type="button"
            onClick={() => setPreviewFileId(file.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </button>
          <button
            type="button"
            onClick={() => downloadFile(file.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download</span>
          </button>
          <button
            type="button"
            onClick={() => void toggleObjectHold(file.id, !isHeld)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              isHeld
                ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            {isHeld ? <ShieldOff className="w-3.5 h-3.5" /> : <Shield className="w-3.5 h-3.5" />}
            <span>{isHeld ? 'Release Hold' : 'Apply Hold'}</span>
          </button>
          {file.deletedAt ? (
            <>
              <button
                type="button"
                onClick={() => void restoreFile(file.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Restore</span>
              </button>
              <button
                type="button"
                disabled={isHeld}
                onClick={() => void purgeDeletedFile(file.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-white text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Purge from Telegram</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isHeld}
              title={isHeld ? 'Release Temporary Hold before deleting' : 'Move object to Trash'}
              onClick={() => void deleteFile(file.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-white text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          <section aria-labelledby="sys-meta-heading" className="space-y-3">
            <h3 id="sys-meta-heading" className="text-xs font-semibold text-slate-500">
              System Metadata
            </h3>
            <dl className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white text-xs">
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Object ID</dt>
                <dd className="font-mono text-slate-900 truncate">{file.id}</dd>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Generation (Msg ID)</dt>
                <dd className="font-mono text-slate-900 tabular-nums">#{file.telegramMessageId}</dd>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Bucket / Channel ID</dt>
                <dd className="font-mono text-slate-900 tabular-nums">{file.telegramChannelId}</dd>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Size</dt>
                <dd className="font-mono text-slate-900 tabular-nums">{formatBytes(file.fileSize)}</dd>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Created</dt>
                <dd className="font-mono text-slate-900 tabular-nums">
                  {new Date(file.uploadedAt).toLocaleString()}
                </dd>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Last Updated</dt>
                <dd className="font-mono text-slate-900 tabular-nums">
                  {new Date(file.updatedAt).toLocaleString()}
                </dd>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 shrink-0">SHA-256 Digest</dt>
                <dd className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono text-slate-900 truncate">{file.checksum}</span>
                  <button
                    type="button"
                    aria-label="Copy SHA-256 checksum"
                    onClick={handleCopyChecksum}
                    className="p-1 rounded hover:bg-slate-100 text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer"
                  >
                    {copiedChecksum ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </dd>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Source</dt>
                <dd className="text-slate-900 font-medium">
                  {file.sourceType === 'telegram_direct' ? 'Telegram Direct' : 'TeleVault App'}
                </dd>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Local Encryption</dt>
                <dd className="text-slate-900 font-medium">AES-256-GCM at rest</dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="hold-heading" className="border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Lock className={`w-4 h-4 ${isHeld ? 'text-amber-600' : 'text-slate-400'}`} />
                <h3 id="hold-heading" className="text-xs font-semibold text-slate-900">
                  Temporary Object Hold
                </h3>
              </div>
              <span className={`text-xs font-medium ${isHeld ? 'text-amber-800' : 'text-slate-500'}`}>
                {isHeld ? 'Active (Protected)' : 'Inactive'}
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              When active, this object cannot be deleted individually, via batch actions, folder deletion, or lifecycle retention rules until the hold is released.
            </p>
          </section>

          <form onSubmit={handleSaveMetadata} className="space-y-4">
            <h3 className="text-xs font-semibold text-slate-500">
              Standard & Custom Metadata
            </h3>

            {saveError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {saveError}
              </div>
            )}

            <div>
              <label htmlFor="meta-content-type" className="block text-xs font-medium text-slate-700 mb-1">
                Content-Type
              </label>
              <input
                id="meta-content-type"
                type="text"
                value={mimeInput}
                onChange={(e) => setMimeInput(e.target.value)}
                placeholder="application/octet-stream"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label htmlFor="meta-cache-control" className="block text-xs font-medium text-slate-700 mb-1">
                Cache-Control
              </label>
              <input
                id="meta-cache-control"
                type="text"
                value={cacheControlInput}
                onChange={(e) => setCacheControlInput(e.target.value)}
                placeholder="e.g. private, max-age=86400"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">Custom Key-Value Pairs</span>
                <button
                  type="button"
                  onClick={handleAddPair}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Entry</span>
                </button>
              </div>

              {pairs.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No custom metadata attached. Add key-value labels (e.g. owner, project, env).
                </p>
              ) : (
                <div className="space-y-2">
                  {pairs.map((pair) => (
                    <div key={pair.id} className="flex items-center gap-2">
                      <input
                        type="text"
                        aria-label="Metadata key"
                        value={pair.key}
                        onChange={(e) =>
                          setPairs((prev) =>
                            prev.map((p) => (p.id === pair.id ? { ...p, key: e.target.value } : p))
                          )
                        }
                        placeholder="Key"
                        className="w-2/5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        aria-label="Metadata value"
                        value={pair.value}
                        onChange={(e) =>
                          setPairs((prev) =>
                            prev.map((p) => (p.id === pair.id ? { ...p, value: e.target.value } : p))
                          )
                        }
                        placeholder="Value"
                        className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900"
                      />
                      <button
                        type="button"
                        aria-label="Remove metadata pair"
                        onClick={() => setPairs((prev) => prev.filter((p) => p.id !== pair.id))}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Syncing Metadata to Telegram...' : 'Save Metadata'}
            </button>
          </form>
        </div>
      </aside>
    </div>
  );
}
