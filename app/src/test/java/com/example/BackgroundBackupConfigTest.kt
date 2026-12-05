package com.example

import com.example.data.model.FolderBackupConfig
import com.example.worker.BackupWorkScheduler
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundBackupConfigTest {
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }

    @Test
    fun legacyFolderBackupJsonDecodesWithSafeBackgroundDefaults() {
        val legacyJson = """
            {
              "includePhotos": true,
              "includeVideos": false,
              "wifiOnly": true,
              "totalBackedUp": 12
            }
        """.trimIndent()

        val decoded = json.decodeFromString<FolderBackupConfig>(legacyJson)
        assertTrue(decoded.backgroundSyncEnabled)
        assertEquals(6, decoded.syncIntervalHours)
        assertTrue(decoded.pauseOnLowBattery)
        assertEquals(12, decoded.totalBackedUp)
    }

    @Test
    fun workNamesAreDistinctAndStable() {
        assertTrue(
            BackupWorkScheduler.WORK_NAME_IMMEDIATE_BACKUP !=
                BackupWorkScheduler.WORK_NAME_PERIODIC_BACKUP
        )
    }
}
