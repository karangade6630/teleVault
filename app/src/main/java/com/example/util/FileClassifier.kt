package com.example.util

import com.example.data.model.MediaCategory
import java.util.Locale

object FileClassifier {

    private val imageExtensions = setOf(
        "jpg", "jpeg", "png", "gif", "webp", "bmp", "heic", "heif",
        "tiff", "tif", "svg", "dng", "raw", "avif", "ico"
    )

    private val videoExtensions = setOf(
        "mp4", "mkv", "avi", "mov", "webm", "3gp", "3gpp", "m4v",
        "ts", "flv", "wmv", "mpg", "mpeg", "ogv"
    )

    private val pdfExtensions = setOf("pdf")

    private val documentExtensions = setOf(
        "txt", "doc", "docx", "rtf", "odt", "xls", "xlsx", "csv",
        "ppt", "pptx", "md", "json", "xml", "log", "epub", "pages", "numbers", "key"
    )

    private val audioExtensions = setOf(
        "mp3", "wav", "aac", "m4a", "flac", "ogg", "opus", "wma",
        "amr", "mid", "midi", "aiff", "alac"
    )

    private val extensionMimeMap = mapOf(
        "jpg" to "image/jpeg",
        "jpeg" to "image/jpeg",
        "png" to "image/png",
        "gif" to "image/gif",
        "webp" to "image/webp",
        "bmp" to "image/bmp",
        "heic" to "image/heic",
        "heif" to "image/heif",
        "tiff" to "image/tiff",
        "tif" to "image/tiff",
        "svg" to "image/svg+xml",
        "avif" to "image/avif",
        "dng" to "image/x-adobe-dng",
        "mp4" to "video/mp4",
        "m4v" to "video/x-m4v",
        "mkv" to "video/x-matroska",
        "avi" to "video/x-msvideo",
        "mov" to "video/quicktime",
        "webm" to "video/webm",
        "3gp" to "video/3gpp",
        "3gpp" to "video/3gpp",
        "ts" to "video/mp2t",
        "flv" to "video/x-flv",
        "wmv" to "video/x-ms-wmv",
        "mpg" to "video/mpeg",
        "mpeg" to "video/mpeg",
        "pdf" to "application/pdf",
        "txt" to "text/plain",
        "md" to "text/markdown",
        "csv" to "text/csv",
        "json" to "application/json",
        "xml" to "application/xml",
        "rtf" to "application/rtf",
        "doc" to "application/msword",
        "docx" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" to "application/vnd.ms-excel",
        "xlsx" to "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" to "application/vnd.ms-powerpoint",
        "pptx" to "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "odt" to "application/vnd.oasis.opendocument.text",
        "epub" to "application/epub+zip",
        "mp3" to "audio/mpeg",
        "wav" to "audio/wav",
        "aac" to "audio/aac",
        "m4a" to "audio/mp4",
        "flac" to "audio/flac",
        "ogg" to "audio/ogg",
        "opus" to "audio/opus",
        "wma" to "audio/x-ms-wma",
        "amr" to "audio/amr"
    )

    fun isHiddenDotName(name: String?): Boolean {
        val trimmed = name?.trim().orEmpty()
        return trimmed.startsWith(".")
    }

    fun extractExtension(fileName: String?): String {
        val clean = fileName?.trim().orEmpty()
        val dotIdx = clean.lastIndexOf('.')
        if (dotIdx <= 0 || dotIdx >= clean.lastIndex) return ""
        return clean.substring(dotIdx + 1).lowercase(Locale.US)
    }

    fun effectiveMimeType(rawMime: String?, fileName: String?): String {
        val normalizedRaw = rawMime?.trim()?.lowercase(Locale.US).orEmpty()
        val ext = extractExtension(fileName)
        val isGeneric = normalizedRaw.isBlank() ||
            normalizedRaw == "application/octet-stream" ||
            normalizedRaw == "binary/octet-stream" ||
            normalizedRaw == "application/unknown" ||
            normalizedRaw == "*/*"
        if (!isGeneric) {
            return normalizedRaw
        }
        return extensionMimeMap[ext] ?: "application/octet-stream"
    }

    fun classify(mimeType: String?, fileName: String?): MediaCategory {
        val ext = extractExtension(fileName)
        when {
            ext in imageExtensions -> return MediaCategory.IMAGE
            ext in videoExtensions -> return MediaCategory.VIDEO
            ext in pdfExtensions -> return MediaCategory.PDF
            ext in documentExtensions -> return MediaCategory.DOCUMENT
            ext in audioExtensions -> return MediaCategory.AUDIO
        }

        val mime = mimeType?.trim()?.lowercase(Locale.US).orEmpty()
        return when {
            mime.startsWith("image/") -> MediaCategory.IMAGE
            mime.startsWith("video/") -> MediaCategory.VIDEO
            mime == "application/pdf" || mime == "application/x-pdf" -> MediaCategory.PDF
            mime.startsWith("audio/") -> MediaCategory.AUDIO
            (mime.startsWith("text/") && mime != "text/html") ||
                mime.contains("msword") ||
                mime.contains("wordprocessingml") ||
                mime.contains("spreadsheetml") ||
                mime.contains("ms-excel") ||
                mime.contains("presentationml") ||
                mime.contains("ms-powerpoint") ||
                mime.contains("opendocument") ||
                mime == "application/csv" ||
                mime == "application/json" ||
                mime == "application/xml" ||
                mime == "application/rtf" ||
                mime == "application/epub+zip" -> MediaCategory.DOCUMENT
            else -> MediaCategory.OTHER
        }
    }

    fun matchesAllowedCategories(
        mimeType: String?,
        fileName: String?,
        allowedCategories: Set<MediaCategory>
    ): Boolean {
        if (allowedCategories.isEmpty()) return false
        if (MediaCategory.ALL in allowedCategories) return true
        return classify(mimeType, fileName) in allowedCategories
    }
}
