import { useEffect, useState } from 'react';
import type { VaultFile } from '../../types/domain';
import { classifyMimeType } from '../../utils/formatters';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { getExistingInlineThumbnailUri } from '../../services/thumbnails/thumbnailService';

const attemptedInlineIds = new Set<string>();

/**
 * Thumbnail for a file row/tile. Uses narrow store selectors so a row does NOT re-render every time
 * unrelated state (upload progress, sync notices...) changes.
 */
export function useFileThumbnail(file: VaultFile): string | null {
  const channel = useAuthStore((s) => s.channel);
  const ensureFileThumbnail = useDriveStore((s) => s.ensureFileThumbnail);
  const kind = classifyMimeType(file.mime_type, file.file_name);
  const [thumbUri, setThumbUri] = useState<string | null>(file.thumbnail_path || null);

  useEffect(() => {
    let mounted = true;
    if (file.thumbnail_path) {
      setThumbUri(file.thumbnail_path);
      return;
    }
    if (kind !== 'image' && kind !== 'video' && kind !== 'document') {
      setThumbUri(null);
      return;
    }

    void (async () => {
      const existing = await getExistingInlineThumbnailUri(file.id);
      if (mounted && existing) setThumbUri(existing);
      if (
        mounted &&
        channel &&
        (!existing || existing.endsWith('_inline.jpg')) &&
        !attemptedInlineIds.has(file.id)
      ) {
        attemptedInlineIds.add(file.id);
        const fetched = await ensureFileThumbnail(channel, file);
        if (mounted && fetched) setThumbUri(fetched);
      }
    })();

    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id, file.thumbnail_path, kind, channel]);

  return thumbUri;
}
