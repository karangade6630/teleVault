package com.example.util

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.ForegroundInfo
import com.example.MainActivity
import com.example.data.model.FolderBackupStatus
import com.example.data.model.UploadBatchSummary
import com.example.worker.BackupCancelReceiver
import com.example.worker.UploadActionReceiver
import java.util.UUID

object BackupNotificationHelper {
    private const val CHANNEL_PROGRESS_ID = "televault_backup_progress"
    private const val CHANNEL_PROGRESS_NAME = "Active Backup Progress"
    private const val CHANNEL_COMPLETE_ID = "televault_folder_backup"
    private const val CHANNEL_COMPLETE_NAME = "Folder Backup Status"

    const val LIVE_BACKUP_NOTIFICATION_ID = 1001
    private const val SUMMARY_BACKUP_NOTIFICATION_ID = 1002

    const val ACTION_RETRY_FAILED = "com.example.televault.ACTION_RETRY_FAILED"
    const val ACTION_DISMISS_SUMMARY = "com.example.televault.ACTION_DISMISS_SUMMARY"
    const val ACTION_CANCEL_MANUAL_UPLOADS = "com.example.televault.ACTION_CANCEL_MANUAL_UPLOADS"

    @Volatile
    private var observedLiveNotification = false
    @Volatile
    private var liveNotificationDismissedByUser = false

    fun resetLiveProgressSession() {
        observedLiveNotification = false
        liveNotificationDismissedByUser = false
    }

    fun shouldEmitLiveProgressUpdate(context: Context): Boolean {
        if (liveNotificationDismissedByUser) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val nm = context.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            if (nm != null) {
                val activeNow = runCatchingNonCancel {
                    nm.activeNotifications.any { it.id == LIVE_BACKUP_NOTIFICATION_ID }
                }.getOrDefault(true)
                if (activeNow) {
                    observedLiveNotification = true
                } else if (observedLiveNotification) {
                    liveNotificationDismissedByUser = true
                    return false
                }
            }
        }
        return true
    }

    fun isLiveNotificationDismissedForTest(): Boolean = liveNotificationDismissedByUser

    fun markLiveNotificationObservedForTest(observed: Boolean) {
        observedLiveNotification = observed
    }

    fun hasNotificationPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return
            if (nm.getNotificationChannel(CHANNEL_PROGRESS_ID) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_PROGRESS_ID,
                        CHANNEL_PROGRESS_NAME,
                        NotificationManager.IMPORTANCE_LOW
                    ).apply {
                        description = "Shows one silent live progress notification while selected folders or manual queues upload."
                        setShowBadge(false)
                    }
                )
            }
            if (nm.getNotificationChannel(CHANNEL_COMPLETE_ID) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_COMPLETE_ID,
                        CHANNEL_COMPLETE_NAME,
                        NotificationManager.IMPORTANCE_DEFAULT
                    ).apply {
                        description = "Notifies once when backups or uploads finish or pause."
                    }
                )
            }
        }
    }

    private fun openAppPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        return PendingIntent.getActivity(
            context,
            200,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun explicitCancelBackupPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, BackupCancelReceiver::class.java).apply {
            action = BackupCancelReceiver.ACTION_CANCEL_BACKUP
        }
        return PendingIntent.getBroadcast(
            context,
            201,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun uploadActionPendingIntent(
        context: Context,
        action: String,
        requestCode: Int
    ): PendingIntent {
        val intent = Intent(context, UploadActionReceiver::class.java).apply {
            this.action = action
        }
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun formatLiveNotificationLines(
        status: FolderBackupStatus,
        statusOverride: String? = null
    ): List<String> {
        val folderTag = status.currentFolder?.trim()?.takeIf { it.isNotBlank() }
        val subfolderTag = status.currentSubfolder?.trim()?.takeIf { it.isNotBlank() }
        val pathLabel = when {
            folderTag != null && subfolderTag != null -> "$folderTag/$subfolderTag"
            folderTag != null -> folderTag
            else -> null
        }

        return if (status.scanning) {
            val totalF = status.totalFolders.coerceAtLeast(1)
            val lines = mutableListOf(
                "Scanning phone folders...",
                "Current folder: ${folderTag ?: "Preparing..."}"
            )
            if (subfolderTag != null) {
                lines += "Subfolder: $subfolderTag"
            }
            lines += "Folders scanned: ${status.foldersScanned}/$totalF"
            lines += "Files discovered: ${status.discoveredCount}"
            lines += "Files matched: ${status.matchingCount}"
            lines
        } else {
            val remaining = (status.total - status.completed).coerceAtLeast(0)
            val lines = mutableListOf(
                if (!statusOverride.isNullOrBlank()) {
                    statusOverride
                } else {
                    "Uploading: ${status.currentFile ?: "Preparing queue..."}"
                },
                "Folder: ${pathLabel ?: "My Cloud Storage"}",
                "Progress: ${status.completed}/${status.total} files",
                "Uploaded: ${status.uploadedCount} · Failed: ${status.failedCount} · Remaining: $remaining"
            )
            lines
        }
    }

    fun buildLiveProgressNotification(
        context: Context,
        status: FolderBackupStatus,
        statusOverride: String? = null
    ): Notification {
        val appCtx = context.applicationContext
        ensureChannels(appCtx)

        val folderTag = status.currentFolder?.trim()?.takeIf { it.isNotBlank() }
        val subfolderTag = status.currentSubfolder?.trim()?.takeIf { it.isNotBlank() }
        val pathLabel = when {
            folderTag != null && subfolderTag != null -> "$folderTag/$subfolderTag"
            folderTag != null -> folderTag
            else -> null
        }

        val title = when {
            status.scanning -> "Phone Folder Backup"
            !statusOverride.isNullOrBlank() -> "Cloud Backup Running"
            else -> "Cloud Backup Running"
        }

        val body = when {
            !statusOverride.isNullOrBlank() -> statusOverride
            status.scanning -> {
                val totalF = status.totalFolders.coerceAtLeast(1)
                val prefix = pathLabel?.let { "$it · " } ?: ""
                "$prefix${status.foldersScanned}/$totalF folders · ${status.matchingCount} matching"
            }
            !status.currentFile.isNullOrBlank() && status.total > 0 ->
                "${status.currentFile} (${status.completed}/${status.total} files)"
            !status.currentFile.isNullOrBlank() -> status.currentFile
            !status.message.isNullOrBlank() -> status.message
            else -> "Preparing backup queue..."
        }

        val inboxStyle = NotificationCompat.InboxStyle()
            .setBigContentTitle(title)
            .setSummaryText(
                if (status.scanning) {
                    "${status.matchingCount} matched · ${status.discoveredCount} discovered"
                } else {
                    val remaining = (status.total - status.completed).coerceAtLeast(0)
                    "${status.uploadedCount} uploaded · $remaining remaining"
                }
            )
        formatLiveNotificationLines(status, statusOverride).forEach { line ->
            inboxStyle.addLine(line)
        }

        val builder = NotificationCompat.Builder(appCtx, CHANNEL_PROGRESS_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(inboxStyle)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openAppPendingIntent(appCtx))
            .addAction(
                android.R.drawable.ic_menu_close_clear_cancel,
                "Cancel",
                explicitCancelBackupPendingIntent(appCtx)
            )
        // Intentionally never setDeleteIntent so swiping or "Clear All" cannot cancel active backups.

        if (!status.scanning && status.total > 0) {
            builder.setProgress(status.total, status.completed.coerceIn(0, status.total), false)
        } else {
            builder.setProgress(0, 0, true)
        }

        return builder.build()
    }

    @Suppress("UNUSED_PARAMETER")
    fun buildLiveProgressNotification(
        context: Context,
        workId: UUID,
        folderName: String?,
        fileName: String?,
        completed: Int,
        total: Int,
        statusOverride: String? = null
    ): Notification {
        return buildLiveProgressNotification(
            context = context,
            status = FolderBackupStatus(
                running = true,
                scanning = total <= 0 && fileName.isNullOrBlank(),
                currentFolder = folderName,
                currentFile = fileName,
                completed = completed,
                total = total
            ),
            statusOverride = statusOverride
        )
    }

    fun createForegroundInfo(
        context: Context,
        workId: UUID,
        folderName: String?,
        fileName: String?,
        completed: Int,
        total: Int,
        statusOverride: String? = null
    ): ForegroundInfo {
        val notification = buildLiveProgressNotification(
            context = context,
            workId = workId,
            folderName = folderName,
            fileName = fileName,
            completed = completed,
            total = total,
            statusOverride = statusOverride
        )
        return wrapForegroundInfo(notification)
    }

    fun createManualUploadForegroundInfo(
        context: Context,
        summary: UploadBatchSummary?
    ): ForegroundInfo {
        val notification = buildManualUploadProgressNotification(context, summary)
        return wrapForegroundInfo(notification)
    }

    private fun buildManualUploadProgressNotification(
        context: Context,
        summary: UploadBatchSummary?
    ): Notification {
        val appCtx = context.applicationContext
        ensureChannels(appCtx)

        val doneCount = (summary?.completedCount ?: 0) + (summary?.updatedCount ?: 0)
        val totalCount = summary?.totalCount ?: 0
        val currentName = summary?.currentFileName
        val pct = ((summary?.overallProgress ?: 0f) * 100f).toInt().coerceIn(0, 100)

        val title = if (totalCount > 0) {
            "Uploading Files ($doneCount/$totalCount)"
        } else {
            "Uploading Files"
        }
        val body = when {
            !summary?.pausedReason.isNullOrBlank() -> summary!!.pausedReason!!
            !currentName.isNullOrBlank() && totalCount > 0 -> "$currentName · $pct%"
            !currentName.isNullOrBlank() -> currentName
            else -> "Uploading queued files to My Cloud Storage..."
        }

        val cancelIntent = uploadActionPendingIntent(appCtx, ACTION_CANCEL_MANUAL_UPLOADS, 202)
        val builder = NotificationCompat.Builder(appCtx, CHANNEL_PROGRESS_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openAppPendingIntent(appCtx))
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Cancel", cancelIntent)

        if (totalCount > 0) {
            builder.setProgress(100, pct, false)
        } else {
            builder.setProgress(0, 0, true)
        }
        return builder.build()
    }

    fun notifyUploadBatchState(context: Context, summary: UploadBatchSummary) {
        if (summary.totalCount <= 0) return
        if (!hasNotificationPermission(context)) return

        runCatchingNonCancel {
            val appCtx = context.applicationContext
            ensureChannels(appCtx)
            val nm = NotificationManagerCompat.from(appCtx)

            if (summary.active) {
                nm.notify(LIVE_BACKUP_NOTIFICATION_ID, buildManualUploadProgressNotification(appCtx, summary))
                return
            }

            nm.cancel(LIVE_BACKUP_NOTIFICATION_ID)
            val uploaded = summary.completedCount + summary.updatedCount
            val failed = summary.failedCount
            val title = when {
                !summary.pausedReason.isNullOrBlank() -> "Uploads Paused"
                uploaded > 0 && failed == 0 -> "Uploads Complete · $uploaded file(s)"
                uploaded > 0 && failed > 0 -> "Uploads Finished · $uploaded done, $failed failed"
                failed > 0 -> "Uploads Need Retry ($failed failed)"
                else -> "Uploads Updated"
            }
            val body = summary.pausedReason ?: when {
                failed > 0 -> "$uploaded uploaded cleanly; $failed failed. Tap Retry Failed to resume."
                else -> "All $uploaded selected file(s) synced to My Cloud Storage."
            }

            val builder = NotificationCompat.Builder(appCtx, CHANNEL_COMPLETE_ID)
                .setSmallIcon(
                    if (failed > 0) android.R.drawable.stat_notify_error
                    else android.R.drawable.stat_sys_upload_done
                )
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setOngoing(false)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setContentIntent(openAppPendingIntent(appCtx))

            if (failed > 0) {
                builder.addAction(
                    android.R.drawable.ic_menu_rotate,
                    "Retry Failed",
                    uploadActionPendingIntent(appCtx, ACTION_RETRY_FAILED, 203)
                )
            }
            builder.addAction(
                android.R.drawable.ic_menu_close_clear_cancel,
                "Dismiss",
                uploadActionPendingIntent(appCtx, ACTION_DISMISS_SUMMARY, 204)
            )

            nm.notify(SUMMARY_BACKUP_NOTIFICATION_ID, builder.build())
        }
    }

    private fun wrapForegroundInfo(notification: Notification): ForegroundInfo {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(
                LIVE_BACKUP_NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            ForegroundInfo(LIVE_BACKUP_NOTIFICATION_ID, notification)
        }
    }

    fun cancelLiveProgressNotification(context: Context) {
        runCatchingNonCancel {
            NotificationManagerCompat.from(context.applicationContext)
                .cancel(LIVE_BACKUP_NOTIFICATION_ID)
        }
    }

    fun clearPreviousSummary(context: Context) {
        runCatchingNonCancel {
            NotificationManagerCompat.from(context.applicationContext)
                .cancel(SUMMARY_BACKUP_NOTIFICATION_ID)
        }
    }

    fun dismissSummaryNotification(context: Context) {
        clearPreviousSummary(context)
    }

    fun notifyBackupCompleteSummary(
        context: Context,
        folderNames: Set<String>,
        uploadedCount: Int,
        failedCount: Int
    ) {
        if (uploadedCount <= 0 && failedCount <= 0) return
        if (!hasNotificationPermission(context)) return

        runCatchingNonCancel {
            val appCtx = context.applicationContext
            ensureChannels(appCtx)
            val nm = NotificationManagerCompat.from(appCtx)
            nm.cancel(LIVE_BACKUP_NOTIFICATION_ID)

            val folderSummary = when {
                folderNames.size == 1 -> folderNames.first()
                folderNames.size > 1 -> "${folderNames.size} folders"
                else -> "Selected folders"
            }
            val fileWord = if (uploadedCount == 1) "file" else "files"
            val title = if (uploadedCount > 0 && failedCount == 0) {
                "Backup Done · $folderSummary"
            } else if (uploadedCount > 0) {
                "Backup Done · $uploadedCount uploaded, $failedCount failed"
            } else {
                "Backup Needs Retry"
            }
            val text = if (uploadedCount > 0 && failedCount == 0) {
                "Done backing up $uploadedCount $fileWord to TeleVault Cloud."
            } else if (uploadedCount > 0) {
                "Uploaded $uploadedCount $fileWord cleanly; $failedCount item(s) will retry."
            } else {
                "Could not upload $failedCount item(s). Tap Retry Failed or check connection."
            }

            val builder = NotificationCompat.Builder(appCtx, CHANNEL_COMPLETE_ID)
                .setSmallIcon(
                    if (uploadedCount > 0) android.R.drawable.stat_sys_upload_done
                    else android.R.drawable.stat_notify_error
                )
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setOngoing(false)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setContentIntent(openAppPendingIntent(appCtx))

            if (failedCount > 0) {
                builder.addAction(
                    android.R.drawable.ic_menu_rotate,
                    "Retry Failed",
                    uploadActionPendingIntent(appCtx, ACTION_RETRY_FAILED, 205)
                )
            }

            nm.notify(SUMMARY_BACKUP_NOTIFICATION_ID, builder.build())
        }
    }

    fun notifyBackupPaused(
        context: Context,
        reason: String
    ) {
        if (!hasNotificationPermission(context)) return
        runCatchingNonCancel {
            val appCtx = context.applicationContext
            ensureChannels(appCtx)
            val nm = NotificationManagerCompat.from(appCtx)
            nm.cancel(LIVE_BACKUP_NOTIFICATION_ID)

            val notification = NotificationCompat.Builder(appCtx, CHANNEL_COMPLETE_ID)
                .setSmallIcon(android.R.drawable.stat_sys_warning)
                .setContentTitle("Backup Paused Safely")
                .setContentText(reason)
                .setStyle(NotificationCompat.BigTextStyle().bigText(reason))
                .setAutoCancel(true)
                .setOngoing(false)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(openAppPendingIntent(appCtx))
                .build()

            nm.notify(SUMMARY_BACKUP_NOTIFICATION_ID, notification)
        }
    }

    fun clearAllBackupNotifications(context: Context) {
        runCatchingNonCancel {
            val nm = NotificationManagerCompat.from(context.applicationContext)
            nm.cancel(LIVE_BACKUP_NOTIFICATION_ID)
            nm.cancel(SUMMARY_BACKUP_NOTIFICATION_ID)
        }
    }
}
