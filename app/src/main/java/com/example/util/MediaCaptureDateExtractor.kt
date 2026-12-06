package com.example.util

import android.content.Context
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import com.example.data.model.MediaCategory
import java.io.File
import java.text.SimpleDateFormat
import java.time.Instant
import java.util.Locale
import java.util.TimeZone

object MediaCaptureDateExtractor {
    private val exifFormats = listOf(
        "yyyy:MM:dd HH:mm:ss",
        "yyyy-MM-dd HH:mm:ss",
        "yyyy:MM:dd HH:mm",
        "yyyy-MM-dd'T'HH:mm:ss"
    )

    private val videoFormats = listOf(
        "yyyyMMdd'T'HHmmss.SSS'Z'",
        "yyyyMMdd'T'HHmmss'Z'",
        "yyyyMMdd'T'HHmmss",
        "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
        "yyyy-MM-dd'T'HH:mm:ss'Z'",
        "yyyy-MM-dd HH:mm:ss"
    )

    fun extractCaptureTimestamp(
        context: Context,
        sourceFile: File,
        sourceUri: Uri?,
        mimeType: String,
        fileName: String,
        fallbackModifiedAt: Long = 0L
    ): Long {
        val category = FileClassifier.classify(mimeType, fileName)
        if (category == MediaCategory.IMAGE) {
            extractImageExifMillis(sourceFile)?.takeIf { it > 0L }?.let { return it }
            if (sourceUri != null && sourceUri.scheme == "content") {
                extractImageExifMillis(context, sourceUri)?.takeIf { it > 0L }?.let { return it }
            }
        } else if (category == MediaCategory.VIDEO) {
            extractVideoMetadataMillis(sourceFile)?.takeIf { it > 0L }?.let { return it }
        }

        if (fallbackModifiedAt > 0L) return fallbackModifiedAt
        if (sourceUri != null) {
            resolveSourceLastModified(context, sourceUri).takeIf { it > 0L }?.let { return it }
        }
        return sourceFile.lastModified().takeIf { it > 0L } ?: 0L
    }

    fun resolveSourceLastModified(context: Context, uri: Uri): Long {
        if (uri.scheme == "file") {
            val path = uri.path ?: return 0L
            return runCatchingNonCancel { File(path).lastModified() }.getOrDefault(0L)
        }
        runCatchingNonCancel {
            context.contentResolver.query(
                uri,
                arrayOf(DocumentsContract.Document.COLUMN_LAST_MODIFIED),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                    if (idx >= 0) {
                        val value = cursor.getLong(idx)
                        if (value > 0L) return value
                    }
                }
            }
        }
        return runCatchingNonCancel {
            DocumentFile.fromSingleUri(context, uri)?.lastModified() ?: 0L
        }.getOrDefault(0L)
    }

    private fun extractImageExifMillis(file: File): Long? {
        return runCatchingNonCancel {
            file.inputStream().use { input ->
                parseExifTags(ExifInterface(input))
            }
        }.getOrNull()
    }

    private fun extractImageExifMillis(context: Context, uri: Uri): Long? {
        return runCatchingNonCancel {
            context.contentResolver.openInputStream(uri)?.use { input ->
                parseExifTags(ExifInterface(input))
            }
        }.getOrNull()
    }

    private fun parseExifTags(exif: ExifInterface): Long? {
        val raw = exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)
            ?: exif.getAttribute(ExifInterface.TAG_DATETIME_DIGITIZED)
            ?: exif.getAttribute(ExifInterface.TAG_DATETIME)
            ?: return null
        val cleaned = raw.trim()
        if (cleaned.isEmpty() || cleaned.startsWith("0000")) return null
        for (pattern in exifFormats) {
            val parsed = runCatchingNonCancel {
                val fmt = SimpleDateFormat(pattern, Locale.US).apply {
                    isLenient = false
                }
                fmt.parse(cleaned)?.time
            }.getOrNull()
            if (parsed != null && parsed > 0L) return parsed
        }
        return runCatchingNonCancel { Instant.parse(cleaned).toEpochMilli() }.getOrNull()
    }

    private fun extractVideoMetadataMillis(file: File): Long? {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(file.absolutePath)
            val raw = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE)?.trim()
                ?: return null
            if (raw.isEmpty() || raw.startsWith("0000") || raw.startsWith("1904")) return null
            runCatchingNonCancel { Instant.parse(raw).toEpochMilli() }.getOrNull()
                ?.takeIf { it > 0L }
                ?.let { return it }
            for (pattern in videoFormats) {
                val parsed = runCatchingNonCancel {
                    val fmt = SimpleDateFormat(pattern, Locale.US).apply {
                        isLenient = false
                        if (pattern.endsWith("'Z'")) {
                            timeZone = TimeZone.getTimeZone("UTC")
                        }
                    }
                    fmt.parse(raw)?.time
                }.getOrNull()
                if (parsed != null && parsed > 0L) return parsed
            }
            null
        } catch (_: Exception) {
            null
        } finally {
            runCatchingNonCancel { retriever.release() }
        }
    }
}
