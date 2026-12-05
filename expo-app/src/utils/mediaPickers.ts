import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import type { StorageChannel } from '../types/domain';
import { useDriveStore } from '../stores/driveStore';

export interface PickedUploadAsset {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

export async function pickDocumentAssets(): Promise<PickedUploadAsset[]> {
  const picked = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (picked.canceled || !picked.assets) return [];

  return picked.assets.map((asset) => ({
    uri: asset.uri,
    name: asset.name,
    mimeType: asset.mimeType || 'application/octet-stream',
    size: Number(asset.size || 0),
  }));
}

export async function pickVisualMediaAssets(): Promise<PickedUploadAsset[]> {
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: true,
    quality: 1,
  });
  if (picked.canceled || !picked.assets) return [];

  const results: PickedUploadAsset[] = [];
  for (const asset of picked.assets) {
    let fileSize = Number(asset.fileSize || 0);
    if (fileSize <= 0) {
      const info = await FileSystem.getInfoAsync(asset.uri);
      if (info.exists && !info.isDirectory) {
        fileSize = Number(info.size || 0);
      }
    }
    const fallbackName =
      asset.type === 'video' ? `video_${Date.now()}.mp4` : `photo_${Date.now()}.jpg`;
    results.push({
      uri: asset.uri,
      name: asset.fileName || fallbackName,
      mimeType:
        asset.mimeType || (asset.type === 'video' ? 'video/mp4' : 'image/jpeg'),
      size: fileSize,
    });
  }
  return results;
}

/**
 * Queues every picked file at once (all show as "queued" immediately) and uploads them in parallel
 * with a pool size that follows battery state. `queueAndUploadFile` is accepted only so existing
 * callers keep compiling; it is no longer needed.
 */
export async function enqueuePickedAssets(params: {
  assets: PickedUploadAsset[];
  channel: StorageChannel;
  folderId?: string;
  queueAndUploadFile?: unknown;
}): Promise<number> {
  const { assets, channel, folderId = 'root' } = params;
  if (assets.length === 0) return 0;
  return useDriveStore.getState().enqueueUploads({ channel, assets, folderId });
}
