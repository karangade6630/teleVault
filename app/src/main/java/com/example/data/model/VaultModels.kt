package com.example.data.model

import com.example.util.FileClassifier
import kotlinx.serialization.Serializable
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow

enum class ThemePreference(val label: String) {
    SYSTEM("System"),
    LIGHT("Light"),
    DARK("Dark")
}

enum class MediaCategory(val label: String) {
    ALL("All"),
    IMAGE("Photos"),
    VIDEO("Videos"),
    PDF("PDFs"),
    DOCUMENT("Docs"),
    AUDIO("Audio"),
    OTHER("Other")
}

enum class SortOption(val label: String) {
    NAME_ASC("Name A–Z"),
    NAME_DESC("Name Z–A"),
    NEWEST("Newest"),
    OLDEST("Oldest"),
    LARGEST("Largest"),
    SMALLEST("Smallest"),
    FILE_TYPE("File Type")
}

enum class FilesViewMode {
    GRID,
    LIST
}

data class PagedListState<T>(
    val items: List<T> = emptyList(),
    val isInitialLoading: Boolean = false,
    val isLoadingMore: Boolean = false,
    val hasMore: Boolean = false,
    val error: String? = null,
    val totalLoaded: Int = 0
)

enum class TransferStatus(val label: String) {
    QUEUED("Queued"),
    ACTIVE("Uploading"),
    COMPLETED("Completed"),
    FAILED("Failed"),
    CANCELLED("Cancelled")
}

enum class BackupQueueStatus {
    PENDING,
    WAITING_FOR_NETWORK,
    UPLOADING,
    UPLOADED,
    FAILED,
    SKIPPED,
    CANCELLED
}

enum class FolderScanState {
    IDLE,
    SCANNING,
    READY,
    PERMISSION_REQUIRED,
    ERROR
}

@Serializable
enum class FolderSourceKind(val label: String) {
    SAF_TREE("Device Folder"),
    PICKED_FILES("Direct Selection")
}

enum class BackupItemStatus(val label: String) {
    PENDING("Pending"),
    UPLOADING("Uploading"),
    COMPLETED("Uploaded"),
    UPDATED("Updated"),
    FAILED("Failed")
}

enum class UploadBatchKind {
    SINGLE_FILE,
    MULTIPLE_FILES,
    FOLDER_BACKUP
}

data class LiveBackupItem(
    val id: String,
    val fileName: String,
    val mimeType: String,
    val fileSize: Long,
    val progress: Float = 0f,
    val status: BackupItemStatus = BackupItemStatus.PENDING,
    val isUpdate: Boolean = false,
    val errorReason: String? = null,
    val updatedAt: Long = System.currentTimeMillis()
)

data class UploadBatchItemState(
    val itemId: String,
    val fileName: String,
    val mimeType: String,
    val fileSize: Long,
    val progress: Float = 0f,
    val status: BackupItemStatus = BackupItemStatus.PENDING,
    val isUpdate: Boolean = false,
    val errorReason: String? = null
)

data class UploadBatchSummary(
    val batchId: String = "",
    val kind: UploadBatchKind = UploadBatchKind.SINGLE_FILE,
    val folderName: String? = null,
    val active: Boolean = false,
    val pausedReason: String? = null,
    val totalCount: Int = 0,
    val completedCount: Int = 0,
    val updatedCount: Int = 0,
    val uploadingCount: Int = 0,
    val pendingCount: Int = 0,
    val failedCount: Int = 0,
    val overallProgress: Float = 0f,
    val currentFileName: String? = null,
    val items: List<UploadBatchItemState> = emptyList()
)

@Serializable
data class TelegramChannelConfig(
    val userId: String = "",
    val phone: String = "",
    val displayName: String = "",
    val username: String = "",
    val isPremium: Boolean = false,
    val apiId: Int = 0,
    val encryptedSession: String = "",
    val channelId: String = "",
    val accessHash: String = "",
    val channelTitle: String = "",
    val lastPts: Int = 0,
    val oldestSyncedMessageId: Long = 0L,
    val channelHistoryExhausted: Boolean = false
) {
    val isSignedIn: Boolean
        get() = encryptedSession.isNotBlank() && apiId > 0

    val isConnected: Boolean
        get() = isSignedIn && channelId.isNotBlank() && accessHash.isNotBlank()
}

@Serializable
data class FileCaptionPayload(
    val schemaVersion: Int = 1,
    val type: String = "file",
    val fileId: String,
    val fileName: String,
    val folderId: String,
    val mimeType: String,
    val fileSize: Long,
    val checksum: String,
    val uploadedAt: String,
    val temporaryHold: Boolean = false,
    val cacheControl: String = "",
    val customMetadata: Map<String, String> = emptyMap()
)

@Serializable
data class ObjectMetaCaptionPayload(
    val schemaVersion: Int = 1,
    val type: String = "object_meta",
    val fileId: String,
    val mimeType: String? = null,
    val cacheControl: String? = null,
    val customMetadata: Map<String, String>? = null,
    val temporaryHold: Boolean? = null,
    val updatedAt: String
)

@Serializable
data class FolderCaptionPayload(
    val schemaVersion: Int = 1,
    val type: String = "folder",
    val folderId: String,
    val name: String,
    val parentId: String?,
    val createdAt: String,
    val updatedAt: String
)

@Serializable
data class TombstoneCaptionPayload(
    val schemaVersion: Int = 1,
    val type: String = "tombstone",
    val targetType: String,
    val targetId: String,
    val deletedAt: String
)

@Serializable
data class RestoreCaptionPayload(
    val schemaVersion: Int = 1,
    val type: String = "restore",
    val targetType: String,
    val targetId: String,
    val restoredAt: String
)

@Serializable
data class FolderFilterSettings(
    val includePhotos: Boolean = true,
    val includeVideos: Boolean = true,
    val includePdfs: Boolean = true,
    val includeDocuments: Boolean = true,
    val includeAudio: Boolean = true,
    val includeOther: Boolean = false
) {
    fun allows(category: MediaCategory): Boolean = when (category) {
        MediaCategory.ALL -> anyEnabled
        MediaCategory.IMAGE -> includePhotos
        MediaCategory.VIDEO -> includeVideos
        MediaCategory.PDF -> includePdfs
        MediaCategory.DOCUMENT -> includeDocuments
        MediaCategory.AUDIO -> includeAudio
        MediaCategory.OTHER -> includeOther
    }

    fun toggle(category: MediaCategory): FolderFilterSettings = when (category) {
        MediaCategory.ALL -> if (allEnabled) noneSelected() else allSelected()
        MediaCategory.IMAGE -> copy(includePhotos = !includePhotos)
        MediaCategory.VIDEO -> copy(includeVideos = !includeVideos)
        MediaCategory.PDF -> copy(includePdfs = !includePdfs)
        MediaCategory.DOCUMENT -> copy(includeDocuments = !includeDocuments)
        MediaCategory.AUDIO -> copy(includeAudio = !includeAudio)
        MediaCategory.OTHER -> copy(includeOther = !includeOther)
    }

    fun allowedCategories(): Set<MediaCategory> = buildSet {
        if (includePhotos) add(MediaCategory.IMAGE)
        if (includeVideos) add(MediaCategory.VIDEO)
        if (includePdfs) add(MediaCategory.PDF)
        if (includeDocuments) add(MediaCategory.DOCUMENT)
        if (includeAudio) add(MediaCategory.AUDIO)
        if (includeOther) add(MediaCategory.OTHER)
    }

    val allEnabled: Boolean
        get() = includePhotos && includeVideos && includePdfs && includeDocuments && includeAudio && includeOther

    val anyEnabled: Boolean
        get() = includePhotos || includeVideos || includePdfs || includeDocuments || includeAudio || includeOther

    val enabledCount: Int
        get() = listOf(includePhotos, includeVideos, includePdfs, includeDocuments, includeAudio, includeOther).count { it }

    companion object {
        fun allSelected() = FolderFilterSettings(
            includePhotos = true,
            includeVideos = true,
            includePdfs = true,
            includeDocuments = true,
            includeAudio = true,
            includeOther = true
        )

        fun noneSelected() = FolderFilterSettings(
            includePhotos = false,
            includeVideos = false,
            includePdfs = false,
            includeDocuments = false,
            includeAudio = false,
            includeOther = false
        )
    }
}

@Serializable
data class BackupFolderSource(
    val uriString: String,
    val name: String,
    val selected: Boolean = true,
    val sourceKind: FolderSourceKind = FolderSourceKind.SAF_TREE,
    val filters: FolderFilterSettings = FolderFilterSettings.allSelected(),
    val matchingCount: Int = 0,
    val totalCount: Int = 0,
    val skippedCount: Int = 0,
    val waitingCount: Int = 0,
    val uploadedCount: Int = 0,
    val failedCount: Int = 0,
    val hasPermission: Boolean = true,
    val scanState: FolderScanState = FolderScanState.IDLE,
    val lastError: String? = null
)

@Serializable
data class FolderBackupStats(
    val folderUriString: String,
    val folderName: String,
    val sourceKind: FolderSourceKind = FolderSourceKind.SAF_TREE,
    val scannedCount: Int = 0,
    val matchingCount: Int = 0,
    val uploadedCount: Int = 0,
    val waitingCount: Int = 0,
    val skippedCount: Int = 0,
    val failedCount: Int = 0,
    val hasPermission: Boolean = true,
    val lastError: String? = null
)

@Serializable
data class FailedBackupItem(
    val signature: String,
    val folderUriString: String,
    val folderName: String,
    val itemUriString: String,
    val fileName: String,
    val mimeType: String,
    val fileSize: Long,
    val errorReason: String,
    val retryable: Boolean = true,
    val failedAt: Long = System.currentTimeMillis()
)

@Serializable
data class FolderBackupConfig(
    val includePhotos: Boolean = true,
    val includeVideos: Boolean = true,
    val includePdfs: Boolean = true,
    val includeDocuments: Boolean = true,
    val includeAudio: Boolean = true,
    val includeOther: Boolean = false,
    val wifiOnly: Boolean = true,
    val backgroundSyncEnabled: Boolean = true,
    val syncIntervalHours: Int = 6,
    val pauseOnLowBattery: Boolean = true,
    val folders: List<BackupFolderSource> = emptyList(),
    val totalBackedUp: Int = 0,
    val lastBackupAt: Long? = null,
    val lastBackgroundRunAt: Long? = null,
    val lastBackgroundOutcome: String? = null,
    val lastFolderStats: List<FolderBackupStats> = emptyList()
) {
    fun defaultFilters(): FolderFilterSettings = FolderFilterSettings(
        includePhotos = includePhotos,
        includeVideos = includeVideos,
        includePdfs = includePdfs,
        includeDocuments = includeDocuments,
        includeAudio = includeAudio,
        includeOther = includeOther
    )
}

data class FolderBackupStatus(
    val running: Boolean = false,
    val scanning: Boolean = false,
    val backgroundActive: Boolean = false,
    val currentFolder: String? = null,
    val currentSubfolder: String? = null,
    val currentFile: String? = null,
    val foldersScanned: Int = 0,
    val totalFolders: Int = 0,
    val discoveredCount: Int = 0,
    val matchingCount: Int = 0,
    val completed: Int = 0,
    val total: Int = 0,
    val uploadedCount: Int = 0,
    val waitingCount: Int = 0,
    val skippedCount: Int = 0,
    val failedCount: Int = 0,
    val thermalNote: String? = null,
    val lastError: String? = null,
    val cancelled: Boolean = false,
    val message: String? = null
)

object VaultFormatters {
    fun formatBytes(bytes: Long): String {
        val safe = bytes.coerceAtLeast(0L)
        if (safe == 0L) return "0 B"
        val units = arrayOf("B", "KB", "MB", "GB", "TB")
        val idx = floor(log10(safe.toDouble()) / log10(1024.0))
            .toInt()
            .coerceIn(0, units.lastIndex)
        val value = safe / 1024.0.pow(idx.toDouble())
        return if (idx == 0) {
            "$safe B"
        } else {
            String.format(Locale.US, "%.1f %s", value, units[idx])
        }
    }

    fun formatDurationMs(durationMs: Int): String {
        val totalSeconds = (durationMs.coerceAtLeast(0)) / 1000
        val minutes = totalSeconds / 60
        val seconds = totalSeconds % 60
        return String.format(Locale.US, "%d:%02d", minutes, seconds)
    }

    fun formatShortDate(epochMs: Long): String {
        if (epochMs <= 0L) return ""
        return SimpleDateFormat("MMM d, yyyy", Locale.US).format(Date(epochMs))
    }

    fun effectiveCaptureMillis(sourceModifiedAt: Long, uploadedAt: Long): Long {
        return if (sourceModifiedAt > 0L) sourceModifiedAt else uploadedAt
    }

    fun monthYearBucket(epochMs: Long): Pair<Int, String> {
        if (epochMs <= 0L) return -1 to "Unknown Date"
        val cal = Calendar.getInstance().apply { timeInMillis = epochMs }
        val sortKey = cal.get(Calendar.YEAR) * 12 + cal.get(Calendar.MONTH)
        val label = SimpleDateFormat("MMMM yyyy", Locale.US).format(Date(epochMs))
        return sortKey to label
    }

    fun classifyMimeType(mimeType: String?, fileName: String?): MediaCategory {
        return FileClassifier.classify(mimeType, fileName)
    }

    fun sha256Hex(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)
        FileInputStream(file).use { input ->
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}
