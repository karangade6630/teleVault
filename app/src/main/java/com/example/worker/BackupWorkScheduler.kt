package com.example.worker

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.os.Build
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.workDataOf
import com.example.data.model.FolderBackupConfig
import com.example.util.runCatchingNonCancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import java.util.concurrent.TimeUnit

object BackupWorkScheduler {
    const val WORK_NAME_IMMEDIATE_BACKUP = "televault_immediate_folder_backup"
    const val WORK_NAME_PERIODIC_BACKUP = "televault_periodic_folder_backup"
    const val WORK_NAME_MANUAL_UPLOADS = "televault_manual_uploads"
    const val UIDT_BACKUP_JOB_ID = 4101

    const val KEY_TRIGGER_SOURCE = "trigger_source"
    const val TRIGGER_MANUAL = "manual"
    const val TRIGGER_PERIODIC = "periodic"
    const val TRIGGER_RESUME = "resume"

    fun enqueueImmediateBackup(
        context: Context,
        wifiOnly: Boolean,
        pauseOnLowBattery: Boolean,
        userInitiated: Boolean = true
    ) {
        val appCtx = context.applicationContext

        if (userInitiated && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val scheduledUidt = runCatchingNonCancel {
                val scheduler = appCtx.getSystemService(JobScheduler::class.java)
                if (scheduler != null) {
                    val netType = if (wifiOnly) {
                        JobInfo.NETWORK_TYPE_UNMETERED
                    } else {
                        JobInfo.NETWORK_TYPE_ANY
                    }
                    val job = JobInfo.Builder(
                        UIDT_BACKUP_JOB_ID,
                        ComponentName(appCtx, BackupTransferJobService::class.java)
                    )
                        .setUserInitiated(true)
                        .setRequiredNetworkType(netType)
                        .setBackoffCriteria(30_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                        .setPersisted(true)
                        .build()
                    scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS
                } else {
                    false
                }
            }.getOrDefault(false)
            if (scheduledUidt) return
        }

        val constraints = Constraints.Builder()
            .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
            .apply {
                if (pauseOnLowBattery) {
                    setRequiresBatteryNotLow(false) // Let worker inspect threshold & pause cleanly
                }
            }
            .build()

        val builder = OneTimeWorkRequestBuilder<FolderBackupWorker>()
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .setInputData(
                workDataOf(
                    KEY_TRIGGER_SOURCE to if (userInitiated) TRIGGER_MANUAL else TRIGGER_RESUME
                )
            )
            .addTag(WORK_NAME_IMMEDIATE_BACKUP)

        if (userInitiated) {
            builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
        }

        WorkManager.getInstance(appCtx).enqueueUniqueWork(
            WORK_NAME_IMMEDIATE_BACKUP,
            ExistingWorkPolicy.KEEP,
            builder.build()
        )
    }

    fun syncPeriodicSchedule(context: Context, config: FolderBackupConfig) {
        val appCtx = context.applicationContext
        val wm = WorkManager.getInstance(appCtx)
        val hasSelectedFolders = config.folders.any { it.selected }
        if (!config.backgroundSyncEnabled || !hasSelectedFolders) {
            wm.cancelUniqueWork(WORK_NAME_PERIODIC_BACKUP)
            return
        }

        val intervalHours = config.syncIntervalHours.coerceIn(6, 24).toLong()
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(if (config.wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
            .setRequiresBatteryNotLow(config.pauseOnLowBattery)
            .build()

        val request = PeriodicWorkRequestBuilder<FolderBackupWorker>(
            repeatInterval = intervalHours,
            repeatIntervalTimeUnit = TimeUnit.HOURS
        )
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 2, TimeUnit.MINUTES)
            .setInputData(workDataOf(KEY_TRIGGER_SOURCE to TRIGGER_PERIODIC))
            .addTag(WORK_NAME_PERIODIC_BACKUP)
            .build()

        wm.enqueueUniquePeriodicWork(
            WORK_NAME_PERIODIC_BACKUP,
            ExistingPeriodicWorkPolicy.UPDATE,
            request
        )
    }

    fun cancelActiveBackup(context: Context) {
        val appCtx = context.applicationContext
        WorkManager.getInstance(appCtx).cancelUniqueWork(WORK_NAME_IMMEDIATE_BACKUP)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            runCatchingNonCancel {
                val scheduler = appCtx.getSystemService(JobScheduler::class.java)
                scheduler?.cancel(UIDT_BACKUP_JOB_ID)
            }
        }
    }

    fun enqueueManualUploads(context: Context) {
        val appCtx = context.applicationContext
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val request = OneTimeWorkRequestBuilder<ManualUploadWorker>()
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 20, TimeUnit.SECONDS)
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .addTag(WORK_NAME_MANUAL_UPLOADS)
            .build()
        WorkManager.getInstance(appCtx).enqueueUniqueWork(
            WORK_NAME_MANUAL_UPLOADS,
            ExistingWorkPolicy.KEEP,
            request
        )
    }

    fun cancelManualUploads(context: Context) {
        WorkManager.getInstance(context.applicationContext)
            .cancelUniqueWork(WORK_NAME_MANUAL_UPLOADS)
    }

    fun observeImmediateRunning(context: Context): Flow<Boolean> {
        return WorkManager.getInstance(context.applicationContext)
            .getWorkInfosForUniqueWorkFlow(WORK_NAME_IMMEDIATE_BACKUP)
            .map { infos ->
                infos.any {
                    it.state == WorkInfo.State.RUNNING || it.state == WorkInfo.State.ENQUEUED
                }
            }
    }
}
