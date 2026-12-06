package com.example.worker

import android.app.ForegroundServiceStartNotAllowedException
import android.content.Context
import android.os.Build
import android.os.SystemClock
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import com.example.TeleVaultApplication
import com.example.data.model.FolderBackupStatus
import com.example.util.BackupNotificationHelper
import kotlinx.coroutines.CancellationException

class FolderBackupWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun getForegroundInfo(): ForegroundInfo {
        return BackupNotificationHelper.createForegroundInfo(
            context = applicationContext,
            workId = id,
            folderName = null,
            fileName = null,
            completed = 0,
            total = 0,
            statusOverride = "Preparing folder backup..."
        )
    }

    override suspend fun doWork(): Result {
        val app = applicationContext as? TeleVaultApplication
            ?: return Result.failure()
        val repository = app.repository
        val trigger = inputData.getString(BackupWorkScheduler.KEY_TRIGGER_SOURCE)
            ?: BackupWorkScheduler.TRIGGER_MANUAL
        val isManual = trigger == BackupWorkScheduler.TRIGGER_MANUAL

        BackupNotificationHelper.clearPreviousSummary(applicationContext)
        BackupNotificationHelper.resetLiveProgressSession()
        promoteForegroundSafely(
            status = FolderBackupStatus(
                running = true,
                scanning = true,
                backgroundActive = true,
                message = "Preparing folder backup..."
            )
        )

        var lastNotifiedAtMs = 0L
        var lastFolder: String? = null
        var lastCompleted = -1
        var lastScanning = true
        var lastDiscovered = -1
        var lastMatching = -1

        return try {
            repository.restoreSavedSessionIfPresent()
            val channelCheck = repository.verifyConnectedChannel(forceRefresh = true)
            if (!channelCheck.accessible || !channelCheck.canPost) {
                val reason = channelCheck.message ?: "No Telegram channel connected — backup waiting for channel."
                repository.saveBackgroundTelemetry(reason)
                BackupNotificationHelper.cancelLiveProgressNotification(applicationContext)
                return Result.success()
            }
            val result = repository.runSelectedFoldersBackup(isBackgroundRun = true) { status ->
                val nowMs = SystemClock.elapsedRealtime()
                val shouldUpdate = (status.running || status.scanning) && (
                    status.completed != lastCompleted ||
                        status.scanning != lastScanning ||
                        status.currentFolder != lastFolder ||
                        status.discoveredCount != lastDiscovered ||
                        status.matchingCount != lastMatching ||
                        (nowMs - lastNotifiedAtMs) >= 450L
                    )
                if (shouldUpdate) {
                    lastNotifiedAtMs = nowMs
                    lastCompleted = status.completed
                    lastScanning = status.scanning
                    lastFolder = status.currentFolder
                    lastDiscovered = status.discoveredCount
                    lastMatching = status.matchingCount
                    if (BackupNotificationHelper.shouldEmitLiveProgressUpdate(applicationContext)) {
                        promoteForegroundSafely(status)
                    }
                }
            }

            when {
                repository.isBackupCancelRequested() -> {
                    repository.saveBackgroundTelemetry("Backup cancelled by user")
                    BackupNotificationHelper.cancelLiveProgressNotification(applicationContext)
                    Result.success()
                }
                result.deferredReason != null -> {
                    repository.saveBackgroundTelemetry(result.deferredReason)
                    val channelDeferred = result.deferredReason.contains("channel", ignoreCase = true) ||
                        result.deferredReason.contains("permission", ignoreCase = true)
                    if (isManual || result.uploadedCount > 0) {
                        BackupNotificationHelper.notifyBackupPaused(
                            context = applicationContext,
                            reason = result.deferredReason
                        )
                    }
                    if (!channelDeferred && runAttemptCount < 4) Result.retry() else Result.success()
                }
                result.uploadedCount > 0 -> {
                    val outcome = if (result.failedCount > 0) {
                        "Backed up ${result.uploadedCount} file(s); ${result.failedCount} failed"
                    } else {
                        "Done · Backed up ${result.uploadedCount} file(s)"
                    }
                    repository.saveBackgroundTelemetry(outcome)
                    BackupNotificationHelper.notifyBackupCompleteSummary(
                        context = applicationContext,
                        folderNames = result.completedFolders,
                        uploadedCount = result.uploadedCount,
                        failedCount = result.failedCount
                    )
                    if (result.failedCount > 0 && runAttemptCount < 3) {
                        Result.retry()
                    } else {
                        Result.success()
                    }
                }
                result.failedCount > 0 -> {
                    val reason = result.lastError ?: "${result.failedCount} file(s) failed to upload."
                    repository.saveBackgroundTelemetry(reason)
                    if (runAttemptCount < 3) {
                        BackupNotificationHelper.notifyBackupPaused(
                            context = applicationContext,
                            reason = "Temporary network error ($reason). Retrying shortly."
                        )
                        Result.retry()
                    } else {
                        BackupNotificationHelper.notifyBackupCompleteSummary(
                            context = applicationContext,
                            folderNames = emptySet(),
                            uploadedCount = 0,
                            failedCount = result.failedCount
                        )
                        Result.failure()
                    }
                }
                else -> {
                    if (isManual) {
                        repository.saveBackgroundTelemetry("Up to date · No new files")
                    }
                    BackupNotificationHelper.cancelLiveProgressNotification(applicationContext)
                    Result.success()
                }
            }
        } catch (cancel: CancellationException) {
            repository.publishBackupStatus(
                FolderBackupStatus(
                    running = false,
                    backgroundActive = false,
                    cancelled = repository.isBackupCancelRequested(),
                    message = if (repository.isBackupCancelRequested()) "Backup cancelled." else "Paused by system — queued to resume."
                )
            )
            repository.saveBackgroundTelemetry("Backup paused or cancelled")
            BackupNotificationHelper.cancelLiveProgressNotification(applicationContext)
            throw cancel
        } catch (err: Exception) {
            val msg = err.message ?: "Background backup interrupted."
            repository.publishBackupStatus(
                FolderBackupStatus(
                    running = false,
                    backgroundActive = false,
                    lastError = msg,
                    message = msg
                )
            )
            repository.saveBackgroundTelemetry(msg)
            if (runAttemptCount < 3) {
                BackupNotificationHelper.notifyBackupPaused(
                    context = applicationContext,
                    reason = "Interrupted ($msg). Retrying automatically."
                )
                Result.retry()
            } else {
                Result.failure()
            }
        }
    }

    private suspend fun promoteForegroundSafely(status: FolderBackupStatus) {
        if (!BackupNotificationHelper.hasNotificationPermission(applicationContext)) {
            return
        }
        val notification = BackupNotificationHelper.buildLiveProgressNotification(
            context = applicationContext,
            status = status,
            statusOverride = status.thermalNote
        )
        val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(
                BackupNotificationHelper.LIVE_BACKUP_NOTIFICATION_ID,
                notification,
                android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            ForegroundInfo(BackupNotificationHelper.LIVE_BACKUP_NOTIFICATION_ID, notification)
        }
        try {
            setForeground(info)
        } catch (err: Exception) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                err is ForegroundServiceStartNotAllowedException
            ) {
                return
            }
            if (err !is IllegalStateException) {
                return
            }
        }
    }
}
