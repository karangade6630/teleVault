package com.example.worker

import android.app.job.JobParameters
import android.app.job.JobService
import android.os.Build
import android.os.SystemClock
import com.example.TeleVaultApplication
import com.example.data.model.FolderBackupStatus
import com.example.util.BackupNotificationHelper
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class BackupTransferJobService : JobService() {
    private val serviceJob = SupervisorJob()
    private val serviceScope = CoroutineScope(serviceJob + Dispatchers.IO)
    private var activeTask: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val app = applicationContext as? TeleVaultApplication ?: return false
        val repository = app.repository

        BackupNotificationHelper.clearPreviousSummary(applicationContext)
        BackupNotificationHelper.resetLiveProgressSession()
        updateJobNotification(
            params = params,
            status = FolderBackupStatus(
                running = true,
                scanning = true,
                backgroundActive = true,
                message = "Preparing folder backup..."
            )
        )

        activeTask?.cancel()
        activeTask = serviceScope.launch {
            var wantsReschedule = false
            var lastNotifiedAtMs = 0L
            var lastCompleted = -1
            var lastScanning = true
            var lastFolder: String? = null
            var lastDiscovered = -1
            var lastMatching = -1

            try {
                repository.restoreSavedSessionIfPresent()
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
                            updateJobNotification(params, status)
                        }
                    }
                }

                when {
                    repository.isBackupCancelRequested() -> {
                        repository.saveBackgroundTelemetry("Backup cancelled by user")
                        BackupNotificationHelper.cancelLiveProgressNotification(applicationContext)
                    }
                    result.deferredReason != null -> {
                        repository.saveBackgroundTelemetry(result.deferredReason)
                        BackupNotificationHelper.notifyBackupPaused(applicationContext, result.deferredReason)
                        wantsReschedule = true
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
                        wantsReschedule = result.failedCount > 0
                    }
                    result.failedCount > 0 -> {
                        val reason = result.lastError ?: "${result.failedCount} file(s) failed to upload."
                        repository.saveBackgroundTelemetry(reason)
                        BackupNotificationHelper.notifyBackupCompleteSummary(
                            context = applicationContext,
                            folderNames = emptySet(),
                            uploadedCount = 0,
                            failedCount = result.failedCount
                        )
                        wantsReschedule = true
                    }
                    else -> {
                        repository.saveBackgroundTelemetry("Up to date · No new files")
                        BackupNotificationHelper.cancelLiveProgressNotification(applicationContext)
                    }
                }
            } catch (_: CancellationException) {
                if (repository.isBackupCancelRequested()) {
                    BackupNotificationHelper.cancelLiveProgressNotification(applicationContext)
                }
                wantsReschedule = !repository.isBackupCancelRequested()
            } catch (err: Exception) {
                val msg = err.message ?: "Background backup interrupted."
                repository.saveBackgroundTelemetry(msg)
                BackupNotificationHelper.notifyBackupPaused(applicationContext, msg)
                wantsReschedule = true
            } finally {
                jobFinished(params, wantsReschedule)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        val app = applicationContext as? TeleVaultApplication
        val userCancelled = app?.repository?.isBackupCancelRequested() == true
        activeTask?.cancel()
        return !userCancelled
    }

    override fun onDestroy() {
        serviceJob.cancel()
        super.onDestroy()
    }

    private fun updateJobNotification(params: JobParameters, status: FolderBackupStatus) {
        if (!BackupNotificationHelper.hasNotificationPermission(applicationContext)) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val notification = BackupNotificationHelper.buildLiveProgressNotification(
                context = applicationContext,
                status = status,
                statusOverride = status.thermalNote
            )
            setNotification(
                params,
                BackupNotificationHelper.LIVE_BACKUP_NOTIFICATION_ID,
                notification,
                JobService.JOB_END_NOTIFICATION_POLICY_DETACH
            )
        }
    }
}
