package com.example.worker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.example.TeleVaultApplication
import com.example.util.BackupNotificationHelper

class BackupCancelReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_CANCEL_BACKUP = "com.example.televault.ACTION_CANCEL_BACKUP"
    }

    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != ACTION_CANCEL_BACKUP) return
        val app = context.applicationContext as? TeleVaultApplication
        app?.repository?.requestCancelBackup()
        BackupWorkScheduler.cancelActiveBackup(context)
        BackupNotificationHelper.cancelLiveProgressNotification(context)
    }
}
