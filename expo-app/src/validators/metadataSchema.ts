import { z } from 'zod';
import { TELEGRAM_CAPTION_LIMIT } from '../constants/telegram';

export const METADATA_SCHEMA_VERSION = 1 as const;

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
  capturedAt: z.string().datetime().optional(),
  sourceModifiedAt: z.string().datetime().optional(),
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

export const ChannelManifestSchema = z.object({
  schemaVersion: z.literal(METADATA_SCHEMA_VERSION),
  type: z.literal('channel_manifest'),
  appIdentifier: z.literal('televault-cloud'),
  channelTitle: z.string().min(1),
  createdAt: z.string().datetime(),
});

export const TelegramPayloadSchema = z.discriminatedUnion('type', [
  FileMetadataSchema,
  ObjectMetaUpdateSchema,
  FolderMetadataSchema,
  TombstoneMetadataSchema,
  RestoreMetadataSchema,
  ChannelManifestSchema,
]);

export type TelegramMetadataPayload = z.infer<typeof TelegramPayloadSchema>;

export function encodeCaptionMetadata(payload: TelegramMetadataPayload): string {
  const validated = TelegramPayloadSchema.parse(payload);
  const raw = JSON.stringify(validated);
  if (raw.length <= TELEGRAM_CAPTION_LIMIT) {
    return raw;
  }
  if (validated.type === 'file') {
    const overhead = raw.length - validated.fileName.length;
    const allowedNameLen = Math.max(16, TELEGRAM_CAPTION_LIMIT - overhead - 12);
    const compacted: TelegramMetadataPayload = {
      ...validated,
      fileName: `${validated.fileName.slice(0, allowedNameLen)}…`,
    };
    return JSON.stringify(compacted);
  }
  throw new Error('Metadata exceeds Telegram 1024-character caption limit');
}

export function decodeCaptionMetadata(caption: string | null | undefined): TelegramMetadataPayload | null {
  if (!caption || typeof caption !== 'string') return null;
  const trimmed = caption.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const res = TelegramPayloadSchema.safeParse(parsed);
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}
