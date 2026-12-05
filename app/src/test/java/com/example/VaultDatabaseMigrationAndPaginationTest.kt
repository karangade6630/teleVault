package com.example

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.data.local.PreferencesRepository
import com.example.data.local.ScannedFileCursor
import com.example.data.local.ScannedPhoneFileEntity
import com.example.data.local.VaultDatabase
import com.example.data.local.VaultFileCursor
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.local.VaultQueryBuilder
import com.example.data.model.MediaCategory
import com.example.data.model.SortOption
import com.example.data.remote.BackendAuthClient
import com.example.data.remote.TelegramMtprotoClient
import com.example.data.repository.VaultRepository
import com.example.data.security.SessionCryptoManager
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class VaultDatabaseMigrationAndPaginationTest {

    private var dbToClose: VaultDatabase? = null

    @After
    fun tearDown() {
        dbToClose?.close()
    }

    @Test
    fun keysetPaginationReturnsDisjointCompletePagesForFilesAndScannedFiles() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val db = Room.inMemoryDatabaseBuilder(context, VaultDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        dbToClose = db
        val dao = db.vaultDao()

        dao.upsertFolder(VaultFolderEntity("root", "My Cloud", null, createdAt = 1L, updatedAt = 1L))
        for (i in 1..7) {
            dao.upsertFile(
                VaultFileEntity(
                    id = "f_$i",
                    folderId = "root",
                    fileName = "photo_$i.jpg",
                    mimeType = "image/jpeg",
                    category = MediaCategory.IMAGE.name,
                    fileSize = i * 1024L,
                    checksum = "sum_$i",
                    uploadedAt = 1000L + i,
                    updatedAt = 1000L + i
                )
            )
            dao.upsertScannedFiles(
                listOf(
                    ScannedPhoneFileEntity(
                        signature = "sig_$i",
                        folderUriString = "content://tree/pics",
                        folderName = "Pictures",
                        relativeSubpath = if (i % 2 == 0) "Trips" else "",
                        itemUriString = "content://doc/$i",
                        fileName = if (i <= 4) "vid_$i.mp4" else "img_$i.jpg",
                        mimeType = if (i <= 4) "video/mp4" else "image/jpeg",
                        category = if (i <= 4) MediaCategory.VIDEO.name else MediaCategory.IMAGE.name,
                        fileSize = i * 2048L,
                        lastModified = 2000L + i,
                        scannedAt = 3000L
                    )
                )
            )
        }

        val page1 = dao.getPagedFiles(
            VaultQueryBuilder.buildPagedFilesQuery(
                folderIds = null,
                category = MediaCategory.ALL,
                searchQuery = "",
                matchingFolderIds = emptyList(),
                sortOption = SortOption.NEWEST,
                cursor = null,
                limit = 4
            )
        )
        assertEquals(listOf("f_7", "f_6", "f_5", "f_4"), page1.map { it.id })

        val last1 = page1.last()
        val page2 = dao.getPagedFiles(
            VaultQueryBuilder.buildPagedFilesQuery(
                folderIds = null,
                category = MediaCategory.ALL,
                searchQuery = "",
                matchingFolderIds = emptyList(),
                sortOption = SortOption.NEWEST,
                cursor = VaultFileCursor(last1.id, last1.fileName, last1.category, last1.fileSize, last1.uploadedAt),
                limit = 4
            )
        )
        assertEquals(listOf("f_3", "f_2", "f_1"), page2.map { it.id })

        // Verify strict allowedCategories in scanned_phone_files query
        val videoPage = dao.getPagedScannedFiles(
            VaultQueryBuilder.buildPagedScannedFilesQuery(
                folderUriString = "content://tree/pics",
                allowedCategories = setOf(MediaCategory.VIDEO),
                categoryFilter = MediaCategory.ALL,
                searchQuery = "",
                sortOption = SortOption.OLDEST,
                cursor = null,
                limit = 10
            )
        )
        assertEquals(4, videoPage.size)
        assertTrue(videoPage.all { it.category == MediaCategory.VIDEO.name })

        // Verify empty allowedCategories returns 0 rows cleanly
        val emptyAllowed = dao.getPagedScannedFiles(
            VaultQueryBuilder.buildPagedScannedFilesQuery(
                folderUriString = "content://tree/pics",
                allowedCategories = emptySet(),
                categoryFilter = MediaCategory.ALL,
                searchQuery = "",
                sortOption = SortOption.NEWEST,
                cursor = ScannedFileCursor("", "", "", 0L, 0L),
                limit = 10
            )
        )
        assertTrue(emptyAllowed.isEmpty())
    }

    @Test
    fun multiThousandRowCursorPaginationAndAllSortModesReturnZeroDuplicatesOrGaps() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val db = Room.inMemoryDatabaseBuilder(context, VaultDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        dbToClose = db
        val dao = db.vaultDao()
        dao.upsertFolder(VaultFolderEntity("root", "My Cloud", null, createdAt = 1L, updatedAt = 1L))

        val totalRows = 2200
        val categories = listOf(
            MediaCategory.IMAGE,
            MediaCategory.VIDEO,
            MediaCategory.PDF,
            MediaCategory.DOCUMENT,
            MediaCategory.AUDIO,
            MediaCategory.OTHER
        )
        for (i in 0 until totalRows) {
            val cat = categories[i % categories.size]
            val ext = when (cat) {
                MediaCategory.IMAGE -> "jpg"
                MediaCategory.VIDEO -> "mp4"
                MediaCategory.PDF -> "pdf"
                MediaCategory.DOCUMENT -> "docx"
                MediaCategory.AUDIO -> "mp3"
                else -> "zip"
            }
            dao.upsertFile(
                VaultFileEntity(
                    id = "row_%04d".format(i),
                    folderId = "root",
                    fileName = "${cat.name.lowercase()}_${(totalRows - i)}.$ext",
                    mimeType = when (cat) {
                        MediaCategory.IMAGE -> "image/jpeg"
                        MediaCategory.VIDEO -> "video/mp4"
                        MediaCategory.PDF -> "application/pdf"
                        MediaCategory.DOCUMENT -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        MediaCategory.AUDIO -> "audio/mpeg"
                        else -> "application/zip"
                    },
                    category = cat.name,
                    fileSize = ((i * 37L) % 5000L) + 128L,
                    checksum = "chk_$i",
                    uploadedAt = 10_000L + (i / 3L), // intentional timestamp ties to exercise tie-breakers
                    updatedAt = 10_000L + i
                )
            )
        }

        for (sortOption in SortOption.entries) {
            val collected = mutableListOf<String>()
            var cursor: VaultFileCursor? = null
            var safetyPages = 0
            do {
                safetyPages++
                assertTrue("Excessive pagination loop for $sortOption", safetyPages <= 40)
                val rows = dao.getPagedFiles(
                    VaultQueryBuilder.buildPagedFilesQuery(
                        folderIds = null,
                        category = MediaCategory.ALL,
                        searchQuery = "",
                        matchingFolderIds = emptyList(),
                        sortOption = sortOption,
                        cursor = cursor,
                        limit = 101
                    )
                )
                val hasMore = rows.size > 100
                val page = if (hasMore) rows.take(100) else rows
                collected += page.map { it.id }
                cursor = page.lastOrNull()?.let {
                    VaultFileCursor(it.id, it.fileName, it.category, it.fileSize, it.uploadedAt)
                }
            } while (hasMore)

            assertEquals("Complete row count mismatch for $sortOption", totalRows, collected.size)
            assertEquals("Duplicate rows found during $sortOption pagination", totalRows, collected.toSet().size)
        }
    }

    @Test
    fun repositoryRecursiveFolderSearchIncludesDeepSubfoldersAndCategoryKeywords() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val db = Room.inMemoryDatabaseBuilder(context, VaultDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        dbToClose = db
        val dao = db.vaultDao()
        val prefs = PreferencesRepository(context)
        val repo = VaultRepository(
            context = context,
            dao = dao,
            prefs = prefs,
            backendAuthClient = BackendAuthClient(),
            mtprotoClient = TelegramMtprotoClient(context, SessionCryptoManager())
        )

        dao.upsertFolder(VaultFolderEntity("root", "My Cloud", null, createdAt = 1L, updatedAt = 1L))
        dao.upsertFolder(VaultFolderEntity("fld_pics", "Pictures", "root", createdAt = 2L, updatedAt = 2L))
        dao.upsertFolder(VaultFolderEntity("fld_vac", "Vacation", "fld_pics", createdAt = 3L, updatedAt = 3L))
        dao.upsertFolder(VaultFolderEntity("fld_2025", "2025", "fld_vac", createdAt = 4L, updatedAt = 4L))
        dao.upsertFolder(VaultFolderEntity("fld_other", "Work", "root", createdAt = 5L, updatedAt = 5L))

        dao.upsertFile(
            VaultFileEntity(
                id = "f_top",
                folderId = "fld_pics",
                fileName = "cover.jpg",
                mimeType = "image/jpeg",
                category = MediaCategory.IMAGE.name,
                fileSize = 100L,
                checksum = "c1",
                uploadedAt = 100L,
                updatedAt = 100L
            )
        )
        dao.upsertFile(
            VaultFileEntity(
                id = "f_nested_img",
                folderId = "fld_2025",
                fileName = "BEACH_SUNSET.png",
                mimeType = "image/png",
                category = MediaCategory.IMAGE.name,
                fileSize = 200L,
                checksum = "c2",
                uploadedAt = 200L,
                updatedAt = 200L
            )
        )
        dao.upsertFile(
            VaultFileEntity(
                id = "f_nested_pdf",
                folderId = "fld_vac",
                fileName = "boarding_pass.pdf",
                mimeType = "application/pdf",
                category = MediaCategory.PDF.name,
                fileSize = 300L,
                checksum = "c3",
                uploadedAt = 300L,
                updatedAt = 300L
            )
        )
        dao.upsertFile(
            VaultFileEntity(
                id = "f_unrelated",
                folderId = "fld_other",
                fileName = "beach_invoice.jpg",
                mimeType = "image/jpeg",
                category = MediaCategory.IMAGE.name,
                fileSize = 400L,
                checksum = "c4",
                uploadedAt = 400L,
                updatedAt = 400L
            )
        )

        // Direct children only when non-recursive
        val (directOnly, _) = repo.loadFilesPage(
            folderIds = listOf("fld_pics"),
            includeSubfolders = false
        )
        assertEquals(listOf("f_top"), directOnly.map { it.id })

        // Case-insensitive recursive search inside Pictures finds deep nested 2025/BEACH_SUNSET.png, excludes Work/
        val (beachHits, moreBeach) = repo.loadFilesPage(
            folderIds = listOf("fld_pics"),
            includeSubfolders = true,
            searchQuery = "beach"
        )
        assertFalse(moreBeach)
        assertEquals(listOf("f_nested_img"), beachHits.map { it.id })

        // Category keyword "pdfs" matches PDF inside nested Vacation subfolder
        val (pdfHits, _) = repo.loadFilesPage(
            folderIds = listOf("fld_pics"),
            includeSubfolders = true,
            searchQuery = "pdfs"
        )
        assertEquals(listOf("f_nested_pdf"), pdfHits.map { it.id })

        // Folder name "Vacation" matches files stored inside Vacation subfolder subtree
        val (folderHits, _) = repo.loadFilesPage(
            folderIds = listOf("fld_pics"),
            includeSubfolders = true,
            searchQuery = "vacation"
        )
        assertTrue(folderHits.map { it.id }.contains("f_nested_pdf"))
    }
}
