package com.example.worker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.example.TeleVaultApplication
import com.example.util.BackupNotificationHelper
import com.example.util.runCatchingNonCancel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class UploadActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as? TeleVaultApplication ?: return
        when (intent.action) {
            BackupNotificationHelper.ACTION_RETRY_FAILED -> {
                val pendingResult = goAsync()
                CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
                    try {
                        runCatchingNonCancel {
                            app.repository.retryAllFailedUploads()
                        }
                    } finally {
                        pendingResult.finish()
                    }
                }
            }
            BackupNotificationHelper.ACTION_DISMISS_SUMMARY -> {
                // Only dismiss finished/summary notifications — never cancel an active upload!
                if (!app.repository.uploadBatchSummaryFlow.value.active) {
                    BackupNotificationHelper.dismissSummaryNotification(context)
                }
            }
            BackupNotificationHelper.ACTION_CANCEL_MANUAL_UPLOADS -> {
                val pendingResult = goAsync()
                CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
                    try {
                        runCatchingNonCancel {
                            BackupWorkScheduler.cancelManualUploads(context)
                            app.repository.cancelAllActiveManualUploads()
                        }
                    } finally {
                        pendingResult.finish()
                    }
                }
            }
        }
    }
}
