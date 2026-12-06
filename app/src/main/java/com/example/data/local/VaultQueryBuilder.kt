package com.example.data.local

import androidx.sqlite.db.SimpleSQLiteQuery
import androidx.sqlite.db.SupportSQLiteQuery
import com.example.data.model.MediaCategory
import com.example.data.model.SortOption
import com.example.data.model.TransferStatus

data class VaultFileCursor(
    val id: String,
    val fileName: String,
    val category: String,
    val fileSize: Long,
    val uploadedAt: Long,
    val effectiveCapturedAt: Long = 0L
)

data class TransferCursor(
    val id: String,
    val fileName: String,
    val mimeType: String,
    val fileSize: Long,
    val updatedAt: Long
)

data class ScannedFileCursor(
    val signature: String,
    val fileName: String,
    val category: String,
    val fileSize: Long,
    val lastModified: Long
)

object VaultQueryBuilder {
    const val DEFAULT_PAGE_SIZE = 30
    private const val PHOTO_DATE_EXPR = "COALESCE(NULLIF(capturedAt, 0), NULLIF(sourceModifiedAt, 0), 0)"

    internal fun matchingCategoriesForQuery(cleanQuery: String): List<MediaCategory> {
        if (cleanQuery.length < 2) return emptyList()
        val matched = mutableListOf<MediaCategory>()
        if (cleanQuery in setOf("photo", "photos", "image", "images", "img", "pic", "pics", "picture", "pictures") ||
            "photos".contains(cleanQuery) || "image".contains(cleanQuery)
        ) {
            matched += MediaCategory.IMAGE
        }
        if (cleanQuery in setOf("video", "videos", "vid", "movie", "movies", "clip", "clips") ||
            "videos".contains(cleanQuery)
        ) {
            matched += MediaCategory.VIDEO
        }
        if (cleanQuery in setOf("pdf", "pdfs")) {
            matched += MediaCategory.PDF
        }
        if (cleanQuery in setOf("doc", "docs", "document", "documents", "text", "sheet", "sheets", "spreadsheet", "excel", "word") ||
            "documents".contains(cleanQuery)
        ) {
            matched += MediaCategory.DOCUMENT
        }
        if (cleanQuery in setOf("audio", "music", "song", "songs", "sound", "voice") ||
            "audio".contains(cleanQuery)
        ) {
            matched += MediaCategory.AUDIO
        }
        if (cleanQuery in setOf("other", "archive", "zip")) {
            matched += MediaCategory.OTHER
        }
        return matched.distinct()
    }

    fun buildPagedFilesQuery(
        activeChannelId: String? = null,
        folderIds: List<String>?,
        category: MediaCategory,
        searchQuery: String,
        matchingFolderIds: List<String>,
        sortOption: SortOption,
        dateSource: com.example.data.model.DateGroupingSource = com.example.data.model.DateGroupingSource.PHOTO_DATE,
        cursor: VaultFileCursor?,
        limit: Int = DEFAULT_PAGE_SIZE
    ): SupportSQLiteQuery {
        val where = mutableListOf("deletedAt IS NULL")
        val args = mutableListOf<Any>()

        if (activeChannelId.isNullOrBlank()) {
            where += "1 = 0"
        } else {
            where += "telegramChannelId = ?"
            args += activeChannelId
        }

        if (folderIds != null) {
            if (folderIds.isEmpty()) {
                where += "1 = 0"
            } else {
                val placeholders = folderIds.joinToString(",") { "?" }
                where += "folderId IN ($placeholders)"
                args.addAll(folderIds)
            }
        }

        if (category != MediaCategory.ALL) {
            where += "category = ?"
            args += category.name
        }

        val cleanSearch = searchQuery.trim().lowercase()
        if (cleanSearch.isNotEmpty()) {
            val like = "%$cleanSearch%"
            val clauses = mutableListOf("LOWER(fileName) LIKE ?", "LOWER(mimeType) LIKE ?")
            args += like
            args += like
            if (matchingFolderIds.isNotEmpty()) {
                val folderPlaceholders = matchingFolderIds.joinToString(",") { "?" }
                clauses += "folderId IN ($folderPlaceholders)"
                args.addAll(matchingFolderIds)
            }
            val matchedCategories = matchingCategoriesForQuery(cleanSearch)
            if (matchedCategories.isNotEmpty()) {
                val catPlaceholders = matchedCategories.joinToString(",") { "?" }
                clauses += "category IN ($catPlaceholders)"
                matchedCategories.forEach { args += it.name }
            }
            where += "(${clauses.joinToString(" OR ")})"
        }

        val usePhotoDate = dateSource == com.example.data.model.DateGroupingSource.PHOTO_DATE
        val dateExpr = if (usePhotoDate) PHOTO_DATE_EXPR else "uploadedAt"

        if (cursor != null) {
            val cursorDate = if (usePhotoDate) cursor.effectiveCapturedAt else cursor.uploadedAt
            when (sortOption) {
                SortOption.NAME_ASC -> {
                    where += "(LOWER(fileName) > LOWER(?) OR (LOWER(fileName) = LOWER(?) AND id > ?))"
                    args += cursor.fileName
                    args += cursor.fileName
                    args += cursor.id
                }
                SortOption.NAME_DESC -> {
                    where += "(LOWER(fileName) < LOWER(?) OR (LOWER(fileName) = LOWER(?) AND id < ?))"
                    args += cursor.fileName
                    args += cursor.fileName
                    args += cursor.id
                }
                SortOption.NEWEST -> {
                    where += "($dateExpr < ? OR ($dateExpr = ? AND id < ?))"
                    args += cursorDate
                    args += cursorDate
                    args += cursor.id
                }
                SortOption.OLDEST -> {
                    val cursorUnknownRank = if (cursorDate > 0L) 0 else 1
                    val rankExpr = "CASE WHEN $dateExpr > 0 THEN 0 ELSE 1 END"
                    where += "($rankExpr > ? OR ($rankExpr = ? AND ($dateExpr > ? OR ($dateExpr = ? AND id > ?))))"
                    args += cursorUnknownRank
                    args += cursorUnknownRank
                    args += cursorDate
                    args += cursorDate
                    args += cursor.id
                }
                SortOption.LARGEST -> {
                    where += "(fileSize < ? OR (fileSize = ? AND id < ?))"
                    args += cursor.fileSize
                    args += cursor.fileSize
                    args += cursor.id
                }
                SortOption.SMALLEST -> {
                    where += "(fileSize > ? OR (fileSize = ? AND id > ?))"
                    args += cursor.fileSize
                    args += cursor.fileSize
                    args += cursor.id
                }
                SortOption.FILE_TYPE -> {
                    where += "(category > ? OR (category = ? AND LOWER(fileName) > LOWER(?)) OR (category = ? AND LOWER(fileName) = LOWER(?) AND id > ?))"
                    args += cursor.category
                    args += cursor.category
                    args += cursor.fileName
                    args += cursor.category
                    args += cursor.fileName
                    args += cursor.id
                }
            }
        }

        val orderBy = when (sortOption) {
            SortOption.NAME_ASC -> "LOWER(fileName) ASC, id ASC"
            SortOption.NAME_DESC -> "LOWER(fileName) DESC, id DESC"
            SortOption.NEWEST -> "$dateExpr DESC, id DESC"
            SortOption.OLDEST -> "CASE WHEN $dateExpr > 0 THEN 0 ELSE 1 END ASC, $dateExpr ASC, id ASC"
            SortOption.LARGEST -> "fileSize DESC, id DESC"
            SortOption.SMALLEST -> "fileSize ASC, id ASC"
            SortOption.FILE_TYPE -> "category ASC, LOWER(fileName) ASC, id ASC"
        }

        val sql = "SELECT * FROM files WHERE ${where.joinToString(" AND ")} ORDER BY $orderBy LIMIT ?"
        args += limit.coerceAtLeast(1)
        return SimpleSQLiteQuery(sql, args.toTypedArray())
    }

    fun buildPagedTransfersQuery(
        statusFilter: TransferStatus?,
        searchQuery: String,
        sortOption: SortOption,
        cursor: TransferCursor?,
        limit: Int = DEFAULT_PAGE_SIZE
    ): SupportSQLiteQuery {
        val where = mutableListOf("1 = 1")
        val args = mutableListOf<Any>()

        if (statusFilter != null) {
            where += "status = ?"
            args += statusFilter.name
        }

        val cleanSearch = searchQuery.trim().lowercase()
        if (cleanSearch.isNotEmpty()) {
            val like = "%$cleanSearch%"
            where += "(LOWER(fileName) LIKE ? OR LOWER(mimeType) LIKE ?)"
            args += like
            args += like
        }

        if (cursor != null) {
            when (sortOption) {
                SortOption.NAME_ASC -> {
                    where += "(LOWER(fileName) > LOWER(?) OR (LOWER(fileName) = LOWER(?) AND id > ?))"
                    args += cursor.fileName
                    args += cursor.fileName
                    args += cursor.id
                }
                SortOption.NAME_DESC -> {
                    where += "(LOWER(fileName) < LOWER(?) OR (LOWER(fileName) = LOWER(?) AND id < ?))"
                    args += cursor.fileName
                    args += cursor.fileName
                    args += cursor.id
                }
                SortOption.NEWEST -> {
                    where += "(updatedAt < ? OR (updatedAt = ? AND id < ?))"
                    args += cursor.updatedAt
                    args += cursor.updatedAt
                    args += cursor.id
                }
                SortOption.OLDEST -> {
                    where += "(updatedAt > ? OR (updatedAt = ? AND id > ?))"
                    args += cursor.updatedAt
                    args += cursor.updatedAt
                    args += cursor.id
                }
                SortOption.LARGEST -> {
                    where += "(fileSize < ? OR (fileSize = ? AND id < ?))"
                    args += cursor.fileSize
                    args += cursor.fileSize
                    args += cursor.id
                }
                SortOption.SMALLEST -> {
                    where += "(fileSize > ? OR (fileSize = ? AND id > ?))"
                    args += cursor.fileSize
                    args += cursor.fileSize
                    args += cursor.id
                }
                SortOption.FILE_TYPE -> {
                    where += "(LOWER(mimeType) > LOWER(?) OR (LOWER(mimeType) = LOWER(?) AND LOWER(fileName) > LOWER(?)) OR (LOWER(mimeType) = LOWER(?) AND LOWER(fileName) = LOWER(?) AND id > ?))"
                    args += cursor.mimeType
                    args += cursor.mimeType
                    args += cursor.fileName
                    args += cursor.mimeType
                    args += cursor.fileName
                    args += cursor.id
                }
            }
        }

        val orderBy = when (sortOption) {
            SortOption.NAME_ASC -> "LOWER(fileName) ASC, id ASC"
            SortOption.NAME_DESC -> "LOWER(fileName) DESC, id DESC"
            SortOption.NEWEST -> "updatedAt DESC, id DESC"
            SortOption.OLDEST -> "updatedAt ASC, id ASC"
            SortOption.LARGEST -> "fileSize DESC, id DESC"
            SortOption.SMALLEST -> "fileSize ASC, id ASC"
            SortOption.FILE_TYPE -> "LOWER(mimeType) ASC, LOWER(fileName) ASC, id ASC"
        }

        val sql = "SELECT * FROM transfers WHERE ${where.joinToString(" AND ")} ORDER BY $orderBy LIMIT ?"
        args += limit.coerceAtLeast(1)
        return SimpleSQLiteQuery(sql, args.toTypedArray())
    }

    fun buildPagedScannedFilesQuery(
        folderUriString: String,
        allowedCategories: Set<MediaCategory>?,
        categoryFilter: MediaCategory,
        searchQuery: String,
        sortOption: SortOption,
        cursor: ScannedFileCursor?,
        limit: Int = DEFAULT_PAGE_SIZE
    ): SupportSQLiteQuery {
        val where = mutableListOf("folderUriString = ?")
        val args = mutableListOf<Any>(folderUriString)

        if (allowedCategories != null) {
            val concrete = allowedCategories.filter { it != MediaCategory.ALL }
            if (MediaCategory.ALL !in allowedCategories) {
                if (concrete.isEmpty()) {
                    where += "1 = 0"
                } else {
                    val placeholders = concrete.joinToString(",") { "?" }
                    where += "category IN ($placeholders)"
                    concrete.forEach { args += it.name }
                }
            }
        }

        if (categoryFilter != MediaCategory.ALL) {
            where += "category = ?"
            args += categoryFilter.name
        }

        val cleanSearch = searchQuery.trim().lowercase()
        if (cleanSearch.isNotEmpty()) {
            val like = "%$cleanSearch%"
            val clauses = mutableListOf(
                "LOWER(fileName) LIKE ?",
                "LOWER(relativeSubpath) LIKE ?",
                "LOWER(mimeType) LIKE ?"
            )
            args += like
            args += like
            args += like
            val matchedCategories = matchingCategoriesForQuery(cleanSearch)
            if (matchedCategories.isNotEmpty()) {
                val catPlaceholders = matchedCategories.joinToString(",") { "?" }
                clauses += "category IN ($catPlaceholders)"
                matchedCategories.forEach { args += it.name }
            }
            where += "(${clauses.joinToString(" OR ")})"
        }

        if (cursor != null) {
            when (sortOption) {
                SortOption.NAME_ASC -> {
                    where += "(LOWER(fileName) > LOWER(?) OR (LOWER(fileName) = LOWER(?) AND signature > ?))"
                    args += cursor.fileName
                    args += cursor.fileName
                    args += cursor.signature
                }
                SortOption.NAME_DESC -> {
                    where += "(LOWER(fileName) < LOWER(?) OR (LOWER(fileName) = LOWER(?) AND signature < ?))"
                    args += cursor.fileName
                    args += cursor.fileName
                    args += cursor.signature
                }
                SortOption.NEWEST -> {
                    where += "(lastModified < ? OR (lastModified = ? AND signature < ?))"
                    args += cursor.lastModified
                    args += cursor.lastModified
                    args += cursor.signature
                }
                SortOption.OLDEST -> {
                    where += "(lastModified > ? OR (lastModified = ? AND signature > ?))"
                    args += cursor.lastModified
                    args += cursor.lastModified
                    args += cursor.signature
                }
                SortOption.LARGEST -> {
                    where += "(fileSize < ? OR (fileSize = ? AND signature < ?))"
                    args += cursor.fileSize
                    args += cursor.fileSize
                    args += cursor.signature
                }
                SortOption.SMALLEST -> {
                    where += "(fileSize > ? OR (fileSize = ? AND signature > ?))"
                    args += cursor.fileSize
                    args += cursor.fileSize
                    args += cursor.signature
                }
                SortOption.FILE_TYPE -> {
                    where += "(category > ? OR (category = ? AND LOWER(fileName) > LOWER(?)) OR (category = ? AND LOWER(fileName) = LOWER(?) AND signature > ?))"
                    args += cursor.category
                    args += cursor.category
                    args += cursor.fileName
                    args += cursor.category
                    args += cursor.fileName
                    args += cursor.signature
                }
            }
        }

        val orderBy = when (sortOption) {
            SortOption.NAME_ASC -> "LOWER(fileName) ASC, signature ASC"
            SortOption.NAME_DESC -> "LOWER(fileName) DESC, signature DESC"
            SortOption.NEWEST -> "lastModified DESC, signature DESC"
            SortOption.OLDEST -> "lastModified ASC, signature ASC"
            SortOption.LARGEST -> "fileSize DESC, signature DESC"
            SortOption.SMALLEST -> "fileSize ASC, signature ASC"
            SortOption.FILE_TYPE -> "category ASC, LOWER(fileName) ASC, signature ASC"
        }

        val sql = "SELECT * FROM scanned_phone_files WHERE ${where.joinToString(" AND ")} ORDER BY $orderBy LIMIT ?"
        args += limit.coerceAtLeast(1)
        return SimpleSQLiteQuery(sql, args.toTypedArray())
    }
}
