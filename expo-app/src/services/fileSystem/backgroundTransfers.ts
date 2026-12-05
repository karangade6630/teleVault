import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type {
  UploadBatchItem,
  UploadBatchKind,
  UploadBatchSummary,
} from '../../types/domain';
import {
  buildUploadBatchSummary,
  formatConsolidatedNotificationContent,
} from './uploadBatchFormatter';

let notificationChannelConfigured = false;

export const BACKUP_LIVE_NOTIFICATION_ID = 'televault-backup-live';
export const UPLOAD_NOTIFICATION_CATEGORY_ID = 'televault-upload-actions';
export const UPLOAD_NOTIFICATION_COMPLETE_CATEGORY_ID = 'televault-upload-complete-actions';
export const UPLOAD_ACTION_VIEW_UPLOADS = 'view_uploads';
export const UPLOAD_ACTION_RETRY_FAILED = 'retry_failed';
export const UPLOAD_ACTION_DISMISS = 'dismiss_summary';

export async function configureTransferNotifications(): Promise<void> {
  if (notificationChannelConfigured) return;
  notificationChannelConfigured = true;

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('televault-transfers', {
      name: 'Cloud Transfers & Backup',
      importance: Notifications.AndroidImportance.LOW,
      vibrationPattern: [0],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }

  await Notifications.setNotificationCategoryAsync(UPLOAD_NOTIFICATION_CATEGORY_ID, [
    {
      identifier: UPLOAD_ACTION_VIEW_UPLOADS,
      buttonTitle: 'View Uploads',
      options: { opensAppToForeground: true },
    },
    {
      identifier: UPLOAD_ACTION_DISMISS,
      buttonTitle: 'Dismiss',
      options: { opensAppToForeground: false },
    },
  ]).catch(() => undefined);

  await Notifications.setNotificationCategoryAsync(UPLOAD_NOTIFICATION_COMPLETE_CATEGORY_ID, [
    {
      identifier: UPLOAD_ACTION_VIEW_UPLOADS,
      buttonTitle: 'View Uploads',
      options: { opensAppToForeground: true },
    },
    {
      identifier: UPLOAD_ACTION_RETRY_FAILED,
      buttonTitle: 'Retry Failed',
      options: { opensAppToForeground: true },
    },
    {
      identifier: UPLOAD_ACTION_DISMISS,
      buttonTitle: 'Dismiss',
      options: { opensAppToForeground: false },
    },
  ]).catch(() => undefined);
}

export async function requestTransferNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'android' || Platform.OS === 'ios') {
    await configureTransferNotifications();
    const { status } = await Notifications.requestPermissionsAsync();
    return status === 'granted';
  }
  return false;
}

export async function dismissUploadBatchNotification(): Promise<void> {
  try {
    await Notifications.dismissNotificationAsync(BACKUP_LIVE_NOTIFICATION_ID);
  } catch {
    // Safe fallback if already cleared
  }
}

export function setupUploadNotificationResponseListener(handlers: {
  onViewUploads: () => void;
  onRetryFailed: () => void;
}): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const actionId = response.actionIdentifier;
    const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;
    if (data.scope !== 'televault-upload') return;

    if (actionId === UPLOAD_ACTION_DISMISS) {
      // Dismissing notification MUST NOT cancel an active upload; just hide the banner.
      void dismissUploadBatchNotification();
      return;
    }
    if (actionId === UPLOAD_ACTION_RETRY_FAILED) {
      handlers.onRetryFailed();
      handlers.onViewUploads();
      return;
    }
    // Default tap or View Uploads action navigates straight to Uploads screen.
    handlers.onViewUploads();
  });

  return () => sub.remove();
}

const PROGRESS_THROTTLE_MS = 1000;

/**
 * UI-independent unified upload coordinator & consolidated notification controller.
 * Keeps single-file, multi-file, and folder uploads synchronized under one notification slot.
 */
class UnifiedUploadBatchCoordinator {
  private batchId = '';
  private kind: UploadBatchKind = 'single';
  private folderName = 'My Cloud';
  private items: UploadBatchItem[] = [];
  private paceLabel: string | null = null;
  private pausedReason: string | null = null;
  private lastNotificationAt = 0;
  private listeners = new Set<(summary: UploadBatchSummary) => void>();

  startBatch(params: {
    batchId: string;
    kind: UploadBatchKind;
    folderName: string;
    items: Array<{ key: string; fileName: string; folderName: string; size: number }>;
  }): UploadBatchSummary {
    this.batchId = params.batchId;
    this.kind = params.kind;
    this.folderName = params.folderName;
    this.pausedReason = null;
    this.items = params.items.map((item) => ({
      key: item.key,
      fileName: item.fileName,
      folderName: item.folderName,
      size: item.size,
      progress: 0,
      status: 'pending',
      error: null,
    }));
    const summary = this.getSummary();
    this.emit(summary);
    void this.publishNotification(summary, true);
    return summary;
  }

  markUploading(key: string): void {
    const item = this.items.find((x) => x.key === key);
    if (!item) return;
    item.status = 'uploading';
    item.error = null;
    const summary = this.getSummary();
    this.emit(summary);
    void this.publishNotification(summary, false);
  }

  updateProgress(key: string, percent: number): void {
    const item = this.items.find((x) => x.key === key);
    if (!item || item.status !== 'uploading') return;
    const clamped = Math.max(0, Math.min(99, Math.round(percent)));
    if (Math.abs(clamped - item.progress) < 2) return;
    item.progress = clamped;
    const summary = this.getSummary();
    this.emit(summary);
    void this.publishNotification(summary, false);
  }

  markCompleted(key: string, updated = false): void {
    const item = this.items.find((x) => x.key === key);
    if (!item) return;
    item.status = updated ? 'updated' : 'completed';
    item.progress = 100;
    item.error = null;
    const summary = this.getSummary();
    this.emit(summary);
    void this.publishNotification(summary, summary.uploadingCount === 0 && summary.pendingCount === 0);
  }

  markFailed(key: string, error: string): void {
    const item = this.items.find((x) => x.key === key);
    if (!item) return;
    item.status = 'failed';
    item.error = error;
    const summary = this.getSummary();
    this.emit(summary);
    void this.publishNotification(summary, true);
  }

  setPace(label: string | null): void {
    this.paceLabel = label;
  }

  markPaused(reason: string): void {
    this.pausedReason = reason;
    const summary = this.getSummary();
    this.emit(summary);
    void this.publishNotification(summary, true);
  }

  finishBatch(): UploadBatchSummary {
    const summary = this.getSummary();
    this.emit(summary);
    if (summary.totalCount > 0) {
      void this.publishNotification(summary, true);
    }
    return summary;
  }

  getSummary(): UploadBatchSummary {
    return buildUploadBatchSummary({
      batchId: this.batchId,
      kind: this.kind,
      folderName: this.folderName,
      items: this.items.map((x) => ({ ...x })),
      paceLabel: this.paceLabel,
      pausedReason: this.pausedReason,
    });
  }

  subscribe(listener: (summary: UploadBatchSummary) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(summary: UploadBatchSummary): void {
    for (const listener of this.listeners) {
      listener(summary);
    }
  }

  private async publishNotification(summary: UploadBatchSummary, force: boolean): Promise<void> {
    if (summary.totalCount === 0) return;
    const now = Date.now();
    if (!force && now - this.lastNotificationAt < PROGRESS_THROTTLE_MS) {
      return;
    }
    this.lastNotificationAt = now;

    try {
      await configureTransferNotifications();
      const formatted = formatConsolidatedNotificationContent(summary);
      const categoryIdentifier =
        !formatted.ongoing && summary.failedCount > 0
          ? UPLOAD_NOTIFICATION_COMPLETE_CATEGORY_ID
          : UPLOAD_NOTIFICATION_CATEGORY_ID;

      await Notifications.scheduleNotificationAsync({
        identifier: BACKUP_LIVE_NOTIFICATION_ID,
        content: {
          title: formatted.title,
          body: formatted.body,
          sticky: Platform.OS === 'android' && formatted.ongoing,
          categoryIdentifier,
          data: {
            scope: 'televault-upload',
            batchId: summary.batchId,
            route: '/(tabs)/uploads',
          },
        },
        trigger: null,
      });
    } catch {
      // Non-fatal if notifications are disabled by the user
    }
  }
}

export const uploadBatchCoordinator = new UnifiedUploadBatchCoordinator();

export async function showTransferProgressNotification(params: {
  fileName: string;
  percent: number;
}): Promise<void> {
  uploadBatchCoordinator.updateProgress(params.fileName, params.percent);
}

export async function showBackupPausedNotification(reason: string): Promise<void> {
  try {
    await configureTransferNotifications();
    await Notifications.scheduleNotificationAsync({
      identifier: BACKUP_LIVE_NOTIFICATION_ID,
      content: {
        title: 'Backup Paused Safely',
        body: reason,
        sticky: false,
        categoryIdentifier: UPLOAD_NOTIFICATION_COMPLETE_CATEGORY_ID,
        data: { scope: 'televault-upload', route: '/(tabs)/uploads' },
      },
      trigger: null,
    });
  } catch {
    // Non-fatal
  }
}

export function getPlatformBackgroundTransferNote(): string {
  if (Platform.OS === 'ios') {
    return 'iOS runs scheduled BGProcessingTask windows when Background App Refresh is enabled and keeps one consolidated upload notification synchronized. Interrupted transfers resume cleanly from SQLite 512 KiB checkpoints.';
  }
  return 'Android keeps one consolidated expandable upload notification active via foreground/WorkManager execution and SQLite 512 KiB checkpoints to survive backgrounding and device restarts.';
}
