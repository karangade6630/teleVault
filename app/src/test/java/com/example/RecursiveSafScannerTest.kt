package com.example

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.provider.DocumentsContract
import androidx.test.core.app.ApplicationProvider
import com.example.data.model.MediaCategory
import com.example.data.scanner.RecursiveSafScanner
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RecursiveSafScannerTest {

    private lateinit var context: Context

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        Robolectric.buildContentProvider(FakeDocumentsProvider::class.java)
            .create("com.example.test.docs")
    }

    @Test
    fun recursiveScanDiscoversNestedSubfoldersSkipsHiddenAndIsolatesUnreadableDirs() = runTest {
        val treeUri = DocumentsContract.buildTreeDocumentUri("com.example.test.docs", "root_pics")
        context.contentResolver.takePersistableUriPermission(
            treeUri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION
        )

        val progressSnapshots = mutableListOf<Triple<String, Int, Int>>()
        val result = RecursiveSafScanner.scanFolder(
            context = context,
            folderUriString = treeUri.toString(),
            folderNameHint = "Pictures",
            allowedCategories = setOf(MediaCategory.IMAGE, MediaCategory.PDF),
            onProgress = { subpath, discovered, matching, _ ->
                progressSnapshots += Triple(subpath, discovered, matching)
            }
        )

        assertTrue(result.hasPermission)
        assertEquals("Pictures", result.folderName)

        // Should discover:
        // - root: top_doc.pdf (PDF), ignore .nomedia
        // - Trips: dup.jpg (IMAGE), clip.mp4 (VIDEO - discovered even if not in allowed)
        // - Trips/2025: dup.jpg (IMAGE), nested.png (IMAGE)
        // Ignored: .thumbnails/*, unreadable_dir (throws SecurityException safely isolated)
        val namesAndSubpaths = result.files.map { it.relativeSubpath to it.fileName }.toSet()
        assertTrue(("" to "top_doc.pdf") in namesAndSubpaths)
        assertTrue(("Trips" to "dup.jpg") in namesAndSubpaths)
        assertTrue(("Trips" to "clip.mp4") in namesAndSubpaths)
        assertTrue(("Trips/2025" to "dup.jpg") in namesAndSubpaths)
        assertTrue(("Trips/2025" to "nested.png") in namesAndSubpaths)

        assertFalse(result.files.any { it.fileName.startsWith(".") })
        assertFalse(result.files.any { it.relativeSubpath.contains(".thumbnails") })

        // Same filename in different subfolders produces distinct signatures
        val dupRootSig = result.files.first { it.relativeSubpath == "Trips" && it.fileName == "dup.jpg" }.signature
        val dupDeepSig = result.files.first { it.relativeSubpath == "Trips/2025" && it.fileName == "dup.jpg" }.signature
        assertNotEquals(dupRootSig, dupDeepSig)

        // Progress callbacks reported live matching count excluding clip.mp4 (VIDEO)
        assertTrue(progressSnapshots.isNotEmpty())
        assertEquals(5, progressSnapshots.last().second)
        assertEquals(4, progressSnapshots.last().third)
    }

    class FakeDocumentsProvider : ContentProvider() {
        private val cols = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            DocumentsContract.Document.COLUMN_FLAGS
        )

        private data class Node(
            val id: String,
            val name: String,
            val mime: String,
            val size: Long,
            val modified: Long
        )

        private val nodes = mapOf(
            "root_pics" to Node("root_pics", "Pictures", DocumentsContract.Document.MIME_TYPE_DIR, 0L, 100L),
            "dir_trips" to Node("dir_trips", "Trips", DocumentsContract.Document.MIME_TYPE_DIR, 0L, 101L),
            "dir_2025" to Node("dir_2025", "2025", DocumentsContract.Document.MIME_TYPE_DIR, 0L, 102L),
            "dir_hidden" to Node("dir_hidden", ".thumbnails", DocumentsContract.Document.MIME_TYPE_DIR, 0L, 103L),
            "dir_locked" to Node("dir_locked", "Protected", DocumentsContract.Document.MIME_TYPE_DIR, 0L, 104L),
            "f_nomedia" to Node("f_nomedia", ".nomedia", "application/octet-stream", 10L, 105L),
            "f_top_pdf" to Node("f_top_pdf", "top_doc.pdf", "application/pdf", 2048L, 106L),
            "f_dup1" to Node("f_dup1", "dup.jpg", "image/jpeg", 4096L, 107L),
            "f_vid" to Node("f_vid", "clip.mp4", "video/mp4", 8192L, 108L),
            "f_dup2" to Node("f_dup2", "dup.jpg", "image/jpeg", 4096L, 107L),
            "f_nested" to Node("f_nested", "nested.png", "image/png", 1024L, 109L),
            "f_hidden_img" to Node("f_hidden_img", "secret_thumb.jpg", "image/jpeg", 512L, 110L)
        )

        private val children = mapOf(
            "root_pics" to listOf("f_nomedia", "f_top_pdf", "dir_trips", "dir_hidden", "dir_locked"),
            "dir_trips" to listOf("f_dup1", "f_vid", "dir_2025"),
            "dir_2025" to listOf("f_dup2", "f_nested"),
            "dir_hidden" to listOf("f_hidden_img")
        )

        override fun onCreate(): Boolean = true

        override fun query(
            uri: Uri,
            projection: Array<out String>?,
            selection: String?,
            selectionArgs: Array<out String>?,
            sortOrder: String?
        ): Cursor? {
            val segments = uri.pathSegments
            val isChildrenQuery = segments.lastOrNull() == "children"
            val docId = if (isChildrenQuery && segments.size >= 4) {
                segments[segments.size - 2]
            } else {
                segments.lastOrNull()
            } ?: return null

            if (isChildrenQuery && docId == "dir_locked") {
                throw SecurityException("Subfolder unreadable")
            }

            val requestedCols = projection?.takeIf { it.isNotEmpty() } ?: cols
            val cursor = MatrixCursor(requestedCols)

            fun Node.toRow(): Array<Any?> = requestedCols.map { col ->
                when (col) {
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID -> id
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME -> name
                    DocumentsContract.Document.COLUMN_MIME_TYPE -> mime
                    DocumentsContract.Document.COLUMN_SIZE -> size
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED -> modified
                    DocumentsContract.Document.COLUMN_FLAGS -> 0
                    else -> null
                }
            }.toTypedArray()

            if (isChildrenQuery) {
                children[docId].orEmpty().forEach { childId ->
                    nodes[childId]?.let { n -> cursor.addRow(n.toRow()) }
                }
            } else {
                nodes[docId]?.let { n -> cursor.addRow(n.toRow()) }
            }
            return cursor
        }

        override fun getType(uri: Uri): String? = nodes[uri.lastPathSegment]?.mime
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
    }
}
