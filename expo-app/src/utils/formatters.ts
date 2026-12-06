import type {
  DateGroupingSource,
  FileCategoryFilter,
  MediaCategory,
  VaultFile,
  VaultFolder,
} from '../types/domain';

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

export function isPdfFile(mimeType: string | null | undefined, fileName?: string | null): boolean {
  const mime = (mimeType || '').trim().toLowerCase();
  const name = (fileName || '').trim().toLowerCase();
  return mime === 'application/pdf' || mime === 'application/x-pdf' || name.endsWith('.pdf');
}

export type DetailedMediaKind = 'image' | 'video' | 'pdf' | 'document' | 'audio' | 'other';

export function classifyDetailedMediaKind(
  mimeType: string | null | undefined,
  fileName?: string | null
): DetailedMediaKind {
  const base = classifyMimeType(mimeType, fileName);
  if (base === 'image' || base === 'video' || base === 'audio') return base;
  if (isPdfFile(mimeType, fileName)) return 'pdf';

  const mime = (mimeType || '').trim().toLowerCase();
  const name = (fileName || '').trim().toLowerCase();
  if (
    (mime.startsWith('text/') && mime !== 'text/html') ||
    mime.includes('msword') ||
    mime.includes('wordprocessingml') ||
    mime.includes('spreadsheetml') ||
    mime.includes('ms-excel') ||
    mime.includes('presentationml') ||
    mime.includes('ms-powerpoint') ||
    mime.includes('opendocument') ||
    mime === 'application/csv' ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/rtf' ||
    mime === 'application/epub+zip' ||
    /\.(txt|doc|docx|rtf|odt|xls|xlsx|csv|ppt|pptx|md|json|xml|log|epub|pages|numbers|key)$/.test(
      name
    )
  ) {
    return 'document';
  }
  return 'other';
}

export function matchesFileCategory(file: Pick<VaultFile, 'mime_type' | 'file_name'>, filter: FileCategoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'pdf') return isPdfFile(file.mime_type, file.file_name);
  if (filter === 'document') {
    return classifyDetailedMediaKind(file.mime_type, file.file_name) === 'document';
  }
  return classifyMimeType(file.mime_type, file.file_name) === filter;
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
const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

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

function parseTimestampCandidate(raw: string | number | null | undefined): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && asNumber > 1_000_000_000) {
    return asNumber < 10_000_000_000 ? asNumber * 1000 : asNumber;
  }
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 0;
}

export function getEffectiveCaptureTimestamp(
  file: VaultFile,
  dateSource: DateGroupingSource = 'photo_date'
): number {
  if (dateSource === 'upload_date') {
    for (const raw of [file.uploaded_at, file.updated_at]) {
      const ts = parseTimestampCandidate(raw);
      if (ts > 0) return ts;
    }
    return 0;
  }

  const meta = file.customMetadata || {};
  const photoCandidates = [
    file.captured_at,
    meta.capture_date,
    meta.captureDate,
    meta.date_taken,
    meta.dateTaken,
    meta.taken_at,
    meta.takenAt,
    meta.source_modified_at,
    meta.sourceModifiedAt,
    meta.lastModified,
  ];
  for (const raw of photoCandidates) {
    const ts = parseTimestampCandidate(raw);
    if (ts > 0) return ts;
  }
  return 0;
}

export interface FileMonthGroup {
  key: string;
  label: string;
  sortKey: number;
  files: VaultFile[];
}

export function groupFilesByMonthYear(
  files: VaultFile[],
  sortOrder: 'desc' | 'asc' = 'desc',
  dateSource: DateGroupingSource = 'photo_date'
): FileMonthGroup[] {
  if (files.length === 0) return [];
  const buckets = new Map<string, FileMonthGroup>();

  for (const file of files) {
    const ts = getEffectiveCaptureTimestamp(file, dateSource);
    let sortKey = -1;
    let label = 'Unknown Date';
    if (ts > 0) {
      const date = new Date(ts);
      if (!Number.isNaN(date.getTime())) {
        const year = date.getFullYear();
        const month = date.getMonth();
        sortKey = year * 100 + month;
        label = `${FULL_MONTHS[month] ?? ''} ${year}`.trim();
      }
    }
    const key = `${sortKey}_${label}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.files.push(file);
    } else {
      buckets.set(key, { key, label, sortKey, files: [file] });
    }
  }

  const groups = Array.from(buckets.values());
  groups.sort((a, b) => {
    if (sortOrder === 'asc') {
      const sa = a.sortKey < 0 ? Number.MAX_SAFE_INTEGER : a.sortKey;
      const sb = b.sortKey < 0 ? Number.MAX_SAFE_INTEGER : b.sortKey;
      return sa - sb;
    }
    if (a.sortKey < 0 && b.sortKey >= 0) return 1;
    if (b.sortKey < 0 && a.sortKey >= 0) return -1;
    return b.sortKey - a.sortKey;
  });
  return groups;
}

