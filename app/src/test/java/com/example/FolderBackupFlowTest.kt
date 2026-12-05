package com.example

import android.content.Context
import android.net.Uri
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.data.local.BackupQueueEntity
import com.example.data.local.PreferencesRepository
import com.example.data.local.VaultDatabase
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.model.BackupFolderSource
import com.example.data.model.BackupQueueStatus
import com.example.data.model.FolderBackupConfig
import com.example.data.model.FolderFilterSettings
import com.example.data.model.FolderScanState
import com.example.data.model.FolderSourceKind
import com.example.data.model.MediaCategory
import com.example.data.repository.FolderBackupCoordinator
import com.example.data.repository.WaitingForNetworkException
import com.example.data.scanner.RecursiveSafScanner
import java.io.File
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetworkCapabilities
import java.io.FileNotFoundException

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class FolderBackupFlowTest {

    private lateinit var context: Context
    private lateinit var db: VaultDatabase
    private lateinit var prefs: PreferencesRepository

    @Before
    fun setUp() = runTest {
        context = ApplicationProvider.getApplicationContext()
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val activeNetwork = cm.activeNetwork
        if (activeNetwork != null) {
            val caps = ShadowNetworkCapabilities.newInstance()
            val shadowCaps = Shadows.shadowOf(caps)
            shadowCaps.addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            shadowCaps.addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
            shadowCaps.addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            Shadows.shadowOf(cm).setNetworkCapabilities(activeNetwork, caps)
        }
        db = Room.inMemoryDatabaseBuilder(context, VaultDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        prefs = PreferencesRepository(context)
        prefs.saveBackupConfig(FolderBackupConfig())
        prefs.clearFailedBackupItems()
        db.vaultDao().upsertFolder(VaultFolderEntity("root", "My Cloud", null, createdAt = 1L, updatedAt = 1L))
    }

    @After
    fun tearDown() {
        db.close()
    }

    @Test
    fun perFolderFiltersPersistAcrossRepositoryInstancesWithoutCrossContamination() = runTest {
        val dao = db.vaultDao()
        val coordinator = FolderBackupCoordinator(
            context = context,
            dao = dao,
            prefs = prefs,
            createCloudFolder = { name, parent ->
                VaultFolderEntity("fld_$name", name, parent, createdAt = 1L, updatedAt = 1L).also {
                    dao.upsertFolder(it)
                }
            },
            uploadFileToCloudFolder = { _, _, _ -> error("unused") },
            cancelActiveMtprotoUpload = {}
        )

        val initialConfig = FolderBackupConfig(
            folders = listOf(
                BackupFolderSource(
                    uriString = "content://tree/pictures",
                    name = "Pictures",
                    selected = true,
                    filters = FolderFilterSettings.noneSelected().copy(includePhotos = true),
                    hasPermission = true,
                    scanState = FolderScanState.READY
                ),
                BackupFolderSource(
                    uriString = "content://tree/whatsapp",
                    name = "WhatsApp",
                    selected = true,
                    filters = FolderFilterSettings.noneSelected().copy(includeVideos = true),
                    hasPermission = true,
                    scanState = FolderScanState.READY
                ),
                BackupFolderSource(
                    uriString = "content://tree/downloads",
                    name = "Downloads",
                    selected = true,
                    filters = FolderFilterSettings.allSelected(),
                    hasPermission = true,
                    scanState = FolderScanState.READY
                )
            )
        )
        prefs.saveBackupConfig(initialConfig)

        // Mutate WhatsApp filters only
        coordinator.toggleFolderFilterCategory("content://tree/whatsapp", MediaCategory.PDF)

        // Re-instantiate PreferencesRepository to verify durable DataStore persistence
        val restoredPrefs = PreferencesRepository(context)
        val restored = restoredPrefs.backupConfig.first()
        val pics = restored.folders.first { it.name == "Pictures" }
        val wa = restored.folders.first { it.name == "WhatsApp" }
        val dl = restored.folders.first { it.name == "Downloads" }

        assertEquals(setOf(MediaCategory.IMAGE), pics.filters.allowedCategories())
        assertEquals(setOf(MediaCategory.VIDEO, MediaCategory.PDF), wa.filters.allowedCategories())
        assertTrue(dl.filters.allEnabled)
    }

    @Test
    fun retryQueueHandlesMissingFileRevokedPermissionAndWaitingForNetworkWithoutDuplicates() = runTest {
        val dao = db.vaultDao()
        val folderPicsUri = "content://tree/pictures"
        val folderDocsUri = "content://tree/docs"

        prefs.saveBackupConfig(
            FolderBackupConfig(
                folders = listOf(
                    BackupFolderSource(
                        uriString = folderPicsUri,
                        name = "Pictures",
                        selected = true,
                        filters = FolderFilterSettings.noneSelected().copy(includePhotos = true),
                        hasPermission = true,
                        scanState = FolderScanState.READY
                    ),
                    BackupFolderSource(
                        uriString = folderDocsUri,
                        name = "Docs",
                        selected = true,
                        filters = FolderFilterSettings.noneSelected().copy(includePdfs = true),
                        hasPermission = true,
                        scanState = FolderScanState.READY
                    )
                )
            )
        )

        dao.upsertQueueItems(
            listOf(
                BackupQueueEntity(
                    signature = "sig_ok",
                    folderUriString = folderPicsUri,
                    folderName = "Pictures",
                    relativeSubpath = "Trips",
                    itemUriString = "content://item/ok",
                    fileName = "ok.jpg",
                    mimeType = "image/jpeg",
                    category = MediaCategory.IMAGE.name,
                    fileSize = 512L,
                    lastModified = 100L,
                    status = BackupQueueStatus.FAILED,
                    createdAt = 1L,
                    updatedAt = 1L
                ),
                BackupQueueEntity(
                    signature = "sig_missing",
                    folderUriString = folderPicsUri,
                    folderName = "Pictures",
                    relativeSubpath = "",
                    itemUriString = "content://item/missing",
                    fileName = "deleted.jpg",
                    mimeType = "image/jpeg",
                    category = MediaCategory.IMAGE.name,
                    fileSize = 512L,
                    lastModified = 100L,
                    status = BackupQueueStatus.FAILED,
                    createdAt = 2L,
                    updatedAt = 2L
                ),
                BackupQueueEntity(
                    signature = "sig_perm",
                    folderUriString = folderDocsUri,
                    folderName = "Docs",
                    relativeSubpath = "",
                    itemUriString = "content://item/perm",
                    fileName = "secret.pdf",
                    mimeType = "application/pdf",
                    category = MediaCategory.PDF.name,
                    fileSize = 1024L,
                    lastModified = 100L,
                    status = BackupQueueStatus.FAILED,
                    createdAt = 3L,
                    updatedAt = 3L
                ),
                BackupQueueEntity(
                    signature = "sig_net",
                    folderUriString = folderPicsUri,
                    folderName = "Pictures",
                    relativeSubpath = "",
                    itemUriString = "content://item/net",
                    fileName = "queued.jpg",
                    mimeType = "image/jpeg",
                    category = MediaCategory.IMAGE.name,
                    fileSize = 1024L,
                    lastModified = 100L,
                    status = BackupQueueStatus.WAITING_FOR_NETWORK,
                    createdAt = 4L,
                    updatedAt = 4L
                )
            )
        )

        var uploadedCalls = 0
        var failNetwork = true
        val coordinator = FolderBackupCoordinator(
            context = context,
            dao = dao,
            prefs = prefs,
            createCloudFolder = { name, parent ->
                VaultFolderEntity("fld_${parent}_$name", name, parent, createdAt = 1L, updatedAt = 1L).also {
                    dao.upsertFolder(it)
                }
            },
            uploadFileToCloudFolder = { uri, folderId, _ ->
                when (uri.toString()) {
                    "content://item/missing" -> throw FileNotFoundException("Gone")
                    "content://item/perm" -> throw SecurityException("Permission revoked")
                    "content://item/net" -> if (failNetwork) {
                        throw WaitingForNetworkException("Offline")
                    }
                }
                uploadedCalls++
                VaultFileEntity(
                    id = "vf_$uploadedCalls",
                    folderId = folderId,
                    fileName = uri.lastPathSegment ?: "file",
                    mimeType = "image/jpeg",
                    category = MediaCategory.IMAGE.name,
                    fileSize = 512L,
                    telegramMessageId = 900L + uploadedCalls,
                    checksum = "sum_$uploadedCalls",
                    uploadedAt = 1000L,
                    updatedAt = 1000L
                )
            },
            cancelActiveMtprotoUpload = {}
        )

        val firstRun = coordinator.retryFailedBackupItems()
        assertEquals(1, firstRun.uploadedCount)
        assertEquals(2, firstRun.failedCount)
        assertEquals("Offline", firstRun.deferredReason)

        assertEquals(BackupQueueStatus.UPLOADED, dao.getQueueItem("sig_ok")?.status)
        assertNotNull(dao.getQueueItem("sig_ok")?.targetFolderId)
        assertEquals(BackupQueueStatus.FAILED, dao.getQueueItem("sig_missing")?.status)
        assertEquals(Long.MAX_VALUE, dao.getQueueItem("sig_missing")?.nextRetryAt)
        assertEquals(BackupQueueStatus.WAITING_FOR_NETWORK, dao.getQueueItem("sig_net")?.status)

        val updatedCfg = prefs.backupConfig.first()
        val docsFolder = updatedCfg.folders.first { it.uriString == folderDocsUri }
        assertFalse(docsFolder.hasPermission)
        assertEquals(FolderScanState.PERMISSION_REQUIRED, docsFolder.scanState)

        val failedItems = prefs.failedBackupItems.first()
        assertFalse(failedItems.first { it.signature == "sig_missing" }.retryable)
        assertFalse(failedItems.first { it.signature == "sig_perm" }.retryable)

        // When network returns, retrying picks up sig_net cleanly without duplicating sig_ok
        failNetwork = false
        val secondRun = coordinator.retryFailedBackupItems()
        assertEquals(1, secondRun.uploadedCount)
        assertEquals(BackupQueueStatus.UPLOADED, dao.getQueueItem("sig_net")?.status)
        assertEquals(2, uploadedCalls)
    }

    @Test
    fun emptySelectedFiltersReturnZeroMatchingAndSkipUpload() = runTest {
        val dao = db.vaultDao()
        prefs.saveBackupConfig(
            FolderBackupConfig(
                folders = listOf(
                    BackupFolderSource(
                        uriString = "content://tree/empty_filter",
                        name = "Pictures",
                        selected = true,
                        filters = FolderFilterSettings.noneSelected(),
                        hasPermission = false, // forces scan skip without failing SAF permission check in test
                        scanState = FolderScanState.PERMISSION_REQUIRED
                    )
                )
            )
        )
        val coordinator = FolderBackupCoordinator(
            context = context,
            dao = dao,
            prefs = prefs,
            createCloudFolder = { name, parent ->
                VaultFolderEntity("fld_$name", name, parent, createdAt = 1L, updatedAt = 1L)
            },
            uploadFileToCloudFolder = { _, _, _ -> error("Should never upload when no filters enabled") },
            cancelActiveMtprotoUpload = {}
        )

        val result = coordinator.runSelectedFoldersBackup()
        assertEquals(0, result.uploadedCount)
        assertEquals("No selected media found.", result.lastError)
    }

    @Test
    fun pickedFilesCollectionReplacesRevokedSafFolderAndScansCleanly() = runTest {
        val dao = db.vaultDao()
        val revokedSafUri = "content://com.android.externalstorage.documents/tree/primary%3ADownload"
        prefs.saveBackupConfig(
            FolderBackupConfig(
                folders = listOf(
                    BackupFolderSource(
                        uriString = revokedSafUri,
                        name = "Download",
                        selected = true,
                        sourceKind = FolderSourceKind.SAF_TREE,
                        filters = FolderFilterSettings.noneSelected().copy(includePhotos = true),
                        hasPermission = false,
                        scanState = FolderScanState.PERMISSION_REQUIRED
                    )
                )
            )
        )

        val tempImg = File(context.cacheDir, "sample_download.jpg").apply {
            writeBytes(byteArrayOf(1, 2, 3, 4, 5, 6))
        }
        try {
            val coordinator = FolderBackupCoordinator(
                context = context,
                dao = dao,
                prefs = prefs,
                createCloudFolder = { name, parent ->
                    VaultFolderEntity("fld_$name", name, parent, createdAt = 1L, updatedAt = 1L).also {
                        dao.upsertFolder(it)
                    }
                },
                uploadFileToCloudFolder = { _, _, _ -> error("unused") },
                cancelActiveMtprotoUpload = {}
            )

            val updatedConfig = coordinator.registerPickedFilesBackupFolder(
                folderName = "Downloads Selection",
                uris = listOf(Uri.fromFile(tempImg)),
                filters = FolderFilterSettings.noneSelected().copy(includePhotos = true),
                replaceFolderUri = revokedSafUri
            )

            assertFalse(updatedConfig.folders.any { it.uriString == revokedSafUri })
            val replacement = updatedConfig.folders.single()
            assertEquals("Downloads Selection", replacement.name)
            assertEquals(FolderSourceKind.PICKED_FILES, replacement.sourceKind)
            assertTrue(RecursiveSafScanner.isPickedCollectionUri(replacement.uriString))
            assertTrue(replacement.hasPermission)
            assertEquals(FolderScanState.READY, replacement.scanState)
            assertEquals(1, replacement.totalCount)
            assertTrue(
                RecursiveSafScanner.defaultDocumentsInitialTreeUri().toString()
                    .contains("primary%3ADocuments")
            )

            // Re-scanning picked collections preserves permission and file discovery
            val rescanned = coordinator.scanBackupFolders()
            val rescannedFolder = rescanned.folders.single()
            assertTrue(rescannedFolder.hasPermission)
            assertEquals(1, rescannedFolder.totalCount)
        } finally {
            tempImg.delete()
        }
    }
}
