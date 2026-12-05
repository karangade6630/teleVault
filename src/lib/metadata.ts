import { z } from 'zod';

export const METADATA_SCHEMA_VERSION = 1;
export const TELEGRAM_CAPTION_LIMIT = 1024;
export const TELEGRAM_FILE_PART_SIZE_BYTES = 512 * 1024; // 512 KiB max MTProto part size

export const CustomMetadataMapSchema = z.record(
  z.string().min(1).max(40),
  z.string().max(120)
);

export const FileMetadataSchema = z.object({
  schemaVersion: z.literal(METADATA_SCHEMA_VERSION),
  type: z.literal('file'),
  fileId: z.string().min(1),
  fileName: z.string().min(1).max(255),
  folderId: z.string().min(1),
  mimeType: z.string().min(1),
  fileSize: z.number().int().nonnegative(),
  checksum: z.string().min(8),
  uploadedAt: z.string().datetime(),
  updatedAt: z.string().datetime().optional(),
  cacheControl: z.string().max(120).optional(),
  customMetadata: CustomMetadataMapSchema.optional(),
  temporaryHold: z.boolean().optional(),
});

export const ObjectMetaUpdateSchema = z.object({
  schemaVersion: z.literal(METADATA_SCHEMA_VERSION),
  type: z.literal('object_meta'),
  fileId: z.string().min(1),
  mimeType: z.string().min(1).max(120).optional(),
  cacheControl: z.string().max(120).optional(),
  customMetadata: CustomMetadataMapSchema.optional(),
  temporaryHold: z.boolean().optional(),
  updatedAt: z.string().datetime(),
});

export const FolderMetadataSchema = z.object({
  schemaVersion: z.literal(METADATA_SCHEMA_VERSION),
  type: z.literal('folder'),
  folderId: z.string().min(1),
  name: z.string().min(1).max(120),
  parentId: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const TombstoneMetadataSchema = z.object({
  schemaVersion: z.literal(METADATA_SCHEMA_VERSION),
  type: z.literal('tombstone'),
  targetType: z.enum(['file', 'folder']),
  targetId: z.string().min(1),
  deletedAt: z.string().datetime(),
});

export const RestoreMetadataSchema = z.object({
  schemaVersion: z.literal(METADATA_SCHEMA_VERSION),
  type: z.literal('restore'),
  targetType: z.enum(['file', 'folder']),
  targetId: z.string().min(1),
  restoredAt: z.string().datetime(),
});

export const ChannelConfigMetadataSchema = z.object({
  schemaVersion: z.literal(METADATA_SCHEMA_VERSION),
  type: z.literal('channel_manifest'),
  appIdentifier: z.literal('televault-cloud'),
  channelTitle: z.string().min(1),
  createdAt: z.string().datetime(),
});

export const TelegramChannelPayloadSchema = z.discriminatedUnion('type', [
  FileMetadataSchema,
  ObjectMetaUpdateSchema,
  FolderMetadataSchema,
  TombstoneMetadataSchema,
  RestoreMetadataSchema,
  ChannelConfigMetadataSchema,
]);

export type CustomMetadataMap = z.infer<typeof CustomMetadataMapSchema>;
export type FileMetadata = z.infer<typeof FileMetadataSchema>;
export type ObjectMetaUpdate = z.infer<typeof ObjectMetaUpdateSchema>;
export type FolderMetadata = z.infer<typeof FolderMetadataSchema>;
export type TombstoneMetadata = z.infer<typeof TombstoneMetadataSchema>;
export type RestoreMetadata = z.infer<typeof RestoreMetadataSchema>;
export type ChannelConfigMetadata = z.infer<typeof ChannelConfigMetadataSchema>;
export type TelegramChannelPayload = z.infer<typeof TelegramChannelPayloadSchema>;

export type FileCategory = 'all' | 'images' | 'videos' | 'documents' | 'music' | 'other';
export type SortField = 'name' | 'size' | 'date' | 'type' | 'generation' | 'hold';
export type SortDirection = 'asc' | 'desc';

export interface LifecycleRule {
  id: string;
  folderId: string;
  folderName: string;
  action: 'soft_delete';
  expireAfterDays: number;
  enabled: boolean;
  createdAt: string;
}

export function serializeCaptionMetadata(payload: TelegramChannelPayload): {
  caption: string;
  requiresSidecarManifest: boolean;
} {
  const validated = TelegramChannelPayloadSchema.parse(payload);
  const encoded = JSON.stringify(validated);

  if (encoded.length <= TELEGRAM_CAPTION_LIMIT) {
    return {
      caption: encoded,
      requiresSidecarManifest: false,
    };
  }

  // Safely compact fileName if needed while preserving schema validity
  if (validated.type === 'file') {
    const overhead = encoded.length - validated.fileName.length;
    const maxNameLen = Math.max(16, TELEGRAM_CAPTION_LIMIT - overhead - 16);
    const trimmedName =
      validated.fileName.length > maxNameLen
        ? `${validated.fileName.slice(0, maxNameLen - 1)}…`
        : validated.fileName;
    const compactPayload: FileMetadata = {
      ...validated,
      fileName: trimmedName,
    };
    const compactEncoded = JSON.stringify(compactPayload);
    if (compactEncoded.length <= TELEGRAM_CAPTION_LIMIT) {
      return {
        caption: compactEncoded,
        requiresSidecarManifest: true,
      };
    }
  }

  throw new Error('Metadata payload exceeds Telegram 1024-character caption limit. Trim custom metadata entries.');
}

export function parseCaptionMetadata(rawCaption: string | null | undefined): TelegramChannelPayload | null {
  if (!rawCaption || typeof rawCaption !== 'string') {
    return null;
  }
  const trimmed = rawCaption.trim();
  if (!trimmed.startsWith('{')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    const result = TelegramChannelPayloadSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function classifyMimeType(mimeType: string, fileName = ''): Exclude<FileCategory, 'all'> {
  const mime = mimeType.toLowerCase();
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';

  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'svg'].includes(ext)) {
    return 'images';
  }
  if (mime.startsWith('video/') || ['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(ext)) {
    return 'videos';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg'].includes(ext)) {
    return 'music';
  }
  if (
    mime === 'application/pdf' ||
    mime.includes('document') ||
    mime.includes('spreadsheet') ||
    mime.includes('presentation') ||
    mime.startsWith('text/') ||
    ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'json'].includes(ext)
  ) {
    return 'documents';
  }
  return 'other';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exponent);
  return `${value >= 100 || exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 KB/s';
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatEta(remainingBytes: number, bytesPerSec: number): string {
  if (!Number.isFinite(remainingBytes) || remainingBytes <= 0) return '0s';
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return 'Calculating';
  const seconds = Math.ceil(remainingBytes / bytesPerSec);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remSec = seconds % 60;
  if (minutes < 60) return `${minutes}m ${remSec}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}
