import type { MediaCategory, VaultFolder } from '../types/domain';

export function formatBytes(bytes: number | null | undefined): string {
  const safe = Math.max(0, Number(bytes || 0));
  if (safe === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(safe) / Math.log(1024)), units.length - 1);
  const value = safe / Math.pow(1024, idx);
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number | null | undefined): string {
  const safe = Math.max(0, Number(bytesPerSec || 0));
  if (safe <= 0) return '0 KB/s';
  return `${formatBytes(safe)}/s`;
}

export function formatDurationSeconds(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function classifyMimeType(
  mimeType: string | null | undefined,
  fileName?: string | null
): Exclude<MediaCategory, 'all'> {
  const mime = (mimeType || '').toLowerCase();
  const name = (fileName || '').toLowerCase();

  if (
    mime.startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|gif|heic|heif|bmp|svg)$/.test(name)
  ) {
    return 'image';
  }
  if (
    mime.startsWith('video/') ||
    /\.(mp4|mov|m4v|webm|mkv|avi)$/.test(name)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('audio/') ||
    /\.(mp3|m4a|aac|wav|ogg|flac|opus)$/.test(name)
  ) {
    return 'audio';
  }
  return 'document';
}

export function isTextPreviewable(mimeType: string | null | undefined, fileName?: string | null): boolean {
  const mime = (mimeType || '').toLowerCase();
  const name = (fileName || '').toLowerCase();
  return (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript' ||
    /\.(txt|md|json|csv|log|ts|tsx|js|jsx|py|kt|xml|yaml|yml|ini|env)$/.test(name)
  );
}

export function inferExtensionFromMime(mimeType: string | null | undefined): string {
  const m = String(mimeType || '').toLowerCase();
  if (m === 'image/jpeg' || m === 'image/jpg') return 'jpg';
  if (m === 'image/png') return 'png';
  if (m === 'image/webp') return 'webp';
  if (m === 'image/gif') return 'gif';
  if (m === 'image/heic') return 'heic';
  if (m === 'video/mp4') return 'mp4';
  if (m === 'video/quicktime') return 'mov';
  if (m === 'video/webm') return 'webm';
  if (m === 'audio/mpeg') return 'mp3';
  if (m === 'audio/ogg') return 'ogg';
  if (m === 'audio/mp4' || m === 'audio/m4a') return 'm4a';
  if (m === 'application/pdf') return 'pdf';
  if (m === 'application/zip') return 'zip';
  if (m === 'text/plain') return 'txt';
  return 'bin';
}

export function buildFolderBreadcrumbs(
  folders: VaultFolder[],
  folderId: string
): VaultFolder[] {
  const byId = new Map<string, VaultFolder>();
  for (const f of folders) {
    byId.set(f.id, f);
  }
  const trail: VaultFolder[] = [];
  const seen = new Set<string>();
  let currId: string | null = folderId;

  while (currId && !seen.has(currId)) {
    seen.add(currId);
    const node = byId.get(currId);
    if (!node) break;
    trail.unshift(node);
    currId = node.parent_id;
  }
  return trail;
}

export function buildFolderPathMap(folders: VaultFolder[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const folder of folders) {
    const trail = buildFolderBreadcrumbs(folders, folder.id);
    if (trail.length === 0) {
      map.set(folder.id, folder.name);
    } else {
      map.set(
        folder.id,
        trail.map((f) => (f.id === 'root' ? 'My Cloud' : f.name)).join(' / ')
      );
    }
  }
  return map;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Google Drive style date: "Today", "Yesterday", "Nov 30", or "Nov 30, 2025" for other years. */
export function formatDriveDate(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayDiff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Yesterday';
  const label = `${MONTHS[d.getMonth()] ?? ''} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? label : `${label}, ${d.getFullYear()}`;
}
