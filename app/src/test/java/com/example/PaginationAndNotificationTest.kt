package com.example

import android.app.Notification
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.WorkManager
import com.example.data.model.FolderBackupStatus
import com.example.util.BackupNotificationHelper
import com.example.worker.BackupCancelReceiver
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PaginationAndNotificationTest {

    private lateinit var context: Context

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        if (!WorkManager.isInitialized()) {
            WorkManager.initialize(context, Configuration.Builder().build())
        }
        BackupNotificationHelper.resetLiveProgressSession()
        BackupNotificationHelper.clearAllBackupNotifications(context)
    }

    @Test
    fun scanningNotificationUsesInboxStyleWithZeroDeleteIntentAndCancelAction() {
        val status = FolderBackupStatus(
            running = false,
            scanning = true,
            currentFolder = "Pictures",
            currentSubfolder = "Vacation/2025",
            foldersScanned = 1,
            totalFolders = 3,
            discoveredCount = 42,
            matchingCount = 19
        )

        val lines = BackupNotificationHelper.formatLiveNotificationLines(status)
        assertEquals("Scanning phone folders...", lines[0])
        assertEquals("Current folder: Pictures", lines[1])
        assertEquals("Subfolder: Vacation/2025", lines[2])
        assertEquals("Folders scanned: 1/3", lines[3])
        assertEquals("Files discovered: 42", lines[4])
        assertEquals("Files matched: 19", lines[5])

        val notification = BackupNotificationHelper.buildLiveProgressNotification(context, status)
        assertEquals("Phone Folder Backup", notification.extras.getString(Notification.EXTRA_TITLE))
        assertNull("Swipe-away deleteIntent must never be attached", notification.deleteIntent)
        assertTrue((notification.flags and Notification.FLAG_ONGOING_EVENT) != 0)
        assertEquals(1, NotificationCompat.getActionCount(notification))
        assertEquals("Cancel", NotificationCompat.getAction(notification, 0)?.title?.toString())
    }

    @Test
    fun uploadingNotificationFormatsFolderFileProgressAndRemaining() {
        val status = FolderBackupStatus(
            running = true,
            scanning = false,
            currentFolder = "WhatsApp",
            currentSubfolder = "Media",
            currentFile = "VID_2025.mp4",
            completed = 4,
            total = 10,
            uploadedCount = 4,
            failedCount = 1
        )

        val lines = BackupNotificationHelper.formatLiveNotificationLines(status)
        assertEquals("Uploading: VID_2025.mp4", lines[0])
        assertEquals("Folder: WhatsApp/Media", lines[1])
        assertEquals("Progress: 4/10 files", lines[2])
        assertEquals("Uploaded: 4 · Failed: 1 · Remaining: 6", lines[3])

        val notification = BackupNotificationHelper.buildLiveProgressNotification(context, status)
        assertEquals("Cloud Backup Running", notification.extras.getString(Notification.EXTRA_TITLE))
        assertNotNull(NotificationCompat.getAction(notification, 0))
    }

    @Test
    fun swipeDismissedNotificationSuppressesSubsequentLiveTicksAndContinuesSilently() {
        BackupNotificationHelper.resetLiveProgressSession()
        assertTrue(BackupNotificationHelper.shouldEmitLiveProgressUpdate(context))

        // Simulate OS had active notification shown, then user swiped it away on Android 14+
        BackupNotificationHelper.markLiveNotificationObservedForTest(true)
        assertFalse(BackupNotificationHelper.shouldEmitLiveProgressUpdate(context))
        assertTrue(BackupNotificationHelper.isLiveNotificationDismissedForTest())

        // Resetting for a new session re-enables live progress posting cleanly
        BackupNotificationHelper.resetLiveProgressSession()
        assertFalse(BackupNotificationHelper.isLiveNotificationDismissedForTest())
        assertTrue(BackupNotificationHelper.shouldEmitLiveProgressUpdate(context))
    }

    @Test
    fun cancelBroadcastReceiverHandlesExplicitCancelActionCleanly() {
        val receiver = BackupCancelReceiver()
        receiver.onReceive(context, Intent(BackupCancelReceiver.ACTION_CANCEL_BACKUP))
        // Should cleanly process without throwing or crashing when called synchronously
        receiver.onReceive(context, Intent("unrelated.action"))
    }
}
