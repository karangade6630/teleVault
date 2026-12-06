package com.example.worker

import android.app.ForegroundServiceStartNotAllowedException
import android.content.Context
import android.os.Build
import android.os.SystemClock
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.example.TeleVaultApplication
import com.example.data.model.UploadBatchSummary
import com.example.util.BackupNotificationHelper
import kotlinx.coroutines.CancellationException

/**
 * Runs queued manual uploads (+ Queue / Retry) in background WorkManager with a dataSync
 * foreground notification, controlled concurrency, chunk checkpoint resume, and instant cancellation.
 */
class ManualUploadWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as? TeleVaultApplication
            ?: return Result.failure()
        val repository = app.repository

        if (!repository.hasPendingManualUploads()) {
            return Result.success()
        }

        BackupNotificationHelper.clearPreviousSummary(applicationContext)
        promoteForegroundSafely(repository.uploadBatchSummaryFlow.value)

        var lastNotifiedAtMs = 0L
        return try {
            repository.restoreSavedSessionIfPresent()
            val channelCheck = repository.verifyConnectedChannel(forceRefresh = true)
            if (!channelCheck.accessible || !channelCheck.canPost) {
                repository.cancelAllActiveManualUploads()
                BackupNotificationHelper.clearAllBackupNotifications(applicationContext)
                return Result.failure()
            }
            repository.processPendingManualUploads { summary ->
                val nowMs = SystemClock.elapsedRealtime()
                if (summary.totalCount > 0 && summary.active && (nowMs - lastNotifiedAtMs) >= 420L) {
                    lastNotifiedAtMs = nowMs
                    promoteForegroundSafely(summary)
                }
            }
            Result.success()
        } catch (cancel: CancellationException) {
            repository.cancelAllActiveManualUploads()
            BackupNotificationHelper.clearAllBackupNotifications(applicationContext)
            throw cancel
        } catch (err: Exception) {
            val summary = repository.uploadBatchSummaryFlow.value
            if (summary.totalCount > 0) {
                BackupNotificationHelper.notifyUploadBatchState(applicationContext, summary)
            } else {
                BackupNotificationHelper.clearAllBackupNotifications(applicationContext)
            }
            if (runAttemptCount < 2 && repository.hasPendingManualUploads()) {
                Result.retry()
            } else {
                Result.failure()
            }
        }
    }

    private suspend fun promoteForegroundSafely(summary: UploadBatchSummary?) {
        if (!BackupNotificationHelper.hasNotificationPermission(applicationContext)) {
            return
        }
        val info = BackupNotificationHelper.createManualUploadForegroundInfo(
            context = applicationContext,
            summary = summary
        )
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
