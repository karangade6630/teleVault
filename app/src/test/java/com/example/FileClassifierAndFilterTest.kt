package com.example

import com.example.data.model.BackupFolderSource
import com.example.data.model.FolderBackupConfig
import com.example.data.model.FolderFilterSettings
import com.example.data.model.MediaCategory
import com.example.data.scanner.RecursiveSafScanner
import com.example.util.FileClassifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FileClassifierAndFilterTest {

    @Test
    fun classifiesAllSupportedMediaExtensionsEvenWithGenericMime() {
        assertEquals(MediaCategory.IMAGE, FileClassifier.classify("application/octet-stream", "vacation.HEIC"))
        assertEquals(MediaCategory.VIDEO, FileClassifier.classify("application/octet-stream", "clip_01.MKV"))
        assertEquals(MediaCategory.PDF, FileClassifier.classify("application/octet-stream", "statement.pdf"))
        assertEquals(MediaCategory.DOCUMENT, FileClassifier.classify("application/octet-stream", "budget.xlsx"))
        assertEquals(MediaCategory.DOCUMENT, FileClassifier.classify("application/json", "config.bin"))
        assertEquals(MediaCategory.DOCUMENT, FileClassifier.classify("application/xml", "manifest.bin"))
        assertEquals(MediaCategory.AUDIO, FileClassifier.classify("application/octet-stream", "voice_note.opus"))
        assertEquals(MediaCategory.OTHER, FileClassifier.classify("application/octet-stream", "archive.zip"))
    }

    @Test
    fun effectiveMimeTypeResolvesSpecificMimeFromExtension() {
        assertEquals("image/heic", FileClassifier.effectiveMimeType("application/octet-stream", "photo.heic"))
        assertEquals("video/mp4", FileClassifier.effectiveMimeType(null, "movie.mp4"))
        assertEquals("application/pdf", FileClassifier.effectiveMimeType("", "doc.pdf"))
        assertEquals("image/png", FileClassifier.effectiveMimeType("image/png", "image.png"))
    }

    @Test
    fun strictFolderFiltersOnlyMatchSelectedCategories() {
        val videoOnly = FolderFilterSettings.noneSelected().copy(includeVideos = true)
        val allowed = videoOnly.allowedCategories()
        assertEquals(setOf(MediaCategory.VIDEO), allowed)
        assertTrue(FileClassifier.matchesAllowedCategories("video/mp4", "clip.mp4", allowed))
        assertFalse(FileClassifier.matchesAllowedCategories("image/jpeg", "pic.jpg", allowed))
        assertFalse(FileClassifier.matchesAllowedCategories("application/pdf", "doc.pdf", allowed))

        val empty = FolderFilterSettings.noneSelected()
        assertFalse(empty.anyEnabled)
        assertFalse(FileClassifier.matchesAllowedCategories("image/jpeg", "pic.jpg", empty.allowedCategories()))
    }

    @Test
    fun mixedFolder15FilesMatchesStrictCountsPerFilterSelection() {
        val mixedFiles = buildList {
            repeat(5) { idx -> add("photo_$idx.jpg" to "image/jpeg") }
            repeat(5) { idx -> add("shot_$idx.png" to "image/png") }
            repeat(3) { idx -> add("clip_$idx.mp4" to "video/mp4") }
            repeat(2) { idx -> add("report_$idx.pdf" to "application/pdf") }
        }
        assertEquals(15, mixedFiles.size)

        val photosOnly = FolderFilterSettings.noneSelected().copy(includePhotos = true).allowedCategories()
        val photosMatches = mixedFiles.count { (name, mime) ->
            FileClassifier.matchesAllowedCategories(mime, name, photosOnly)
        }
        assertEquals(10, photosMatches)

        val pdfsOnly = FolderFilterSettings.noneSelected().copy(includePdfs = true).allowedCategories()
        val pdfMatches = mixedFiles.count { (name, mime) ->
            FileClassifier.matchesAllowedCategories(mime, name, pdfsOnly)
        }
        assertEquals(2, pdfMatches)

        val noneSelected = FolderFilterSettings.noneSelected().allowedCategories()
        val zeroMatches = mixedFiles.count { (name, mime) ->
            FileClassifier.matchesAllowedCategories(mime, name, noneSelected)
        }
        assertEquals(0, zeroMatches)
    }

    @Test
    fun perFolderFiltersAreIsolatedAcrossMultipleFolders() {
        val pictures = BackupFolderSource(
            uriString = "content://tree/pictures",
            name = "Pictures",
            selected = true,
            filters = FolderFilterSettings.noneSelected().copy(includePhotos = true)
        )
        val whatsapp = BackupFolderSource(
            uriString = "content://tree/whatsapp",
            name = "WhatsApp",
            selected = true,
            filters = FolderFilterSettings.noneSelected().copy(includeVideos = true, includeDocuments = true)
        )
        val downloads = BackupFolderSource(
            uriString = "content://tree/downloads",
            name = "Downloads",
            selected = true,
            filters = FolderFilterSettings.allSelected()
        )
        val config = FolderBackupConfig(folders = listOf(pictures, whatsapp, downloads))
        val updated = config.copy(
            folders = config.folders.map {
                if (it.uriString == whatsapp.uriString) {
                    it.copy(filters = it.filters.toggle(MediaCategory.PDF))
                } else it
            }
        )

        assertEquals(setOf(MediaCategory.IMAGE), updated.folders[0].filters.allowedCategories())
        assertEquals(
            setOf(MediaCategory.VIDEO, MediaCategory.DOCUMENT, MediaCategory.PDF),
            updated.folders[1].filters.allowedCategories()
        )
        assertTrue(updated.folders[2].filters.allEnabled)
    }

    @Test
    fun hiddenDotNamesDetectedCorrectly() {
        assertTrue(FileClassifier.isHiddenDotName(".nomedia"))
        assertTrue(FileClassifier.isHiddenDotName(".thumbnails"))
        assertFalse(FileClassifier.isHiddenDotName("Vacation.jpg"))
    }

    @Test
    fun duplicateFilesInDifferentSubfoldersKeepDistinctStableSignatures() {
        val sigA = RecursiveSafScanner.computeStableSignature(
            folderUriString = "content://tree/pictures",
            relativeSubpath = "Trips/2025",
            fileName = "IMG_001.jpg",
            fileSize = 20480L,
            lastModified = 1700000000L
        )
        val sigB = RecursiveSafScanner.computeStableSignature(
            folderUriString = "content://tree/pictures",
            relativeSubpath = "Family/2025",
            fileName = "IMG_001.jpg",
            fileSize = 20480L,
            lastModified = 1700000000L
        )
        val sigSame = RecursiveSafScanner.computeStableSignature(
            folderUriString = "content://tree/pictures",
            relativeSubpath = "Trips/2025",
            fileName = "IMG_001.jpg",
            fileSize = 20480L,
            lastModified = 1700000000L
        )
        assertNotEquals(sigA, sigB)
        assertEquals(sigA, sigSame)
    }
}
