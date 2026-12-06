package com.example.data.local

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import com.example.data.model.BackupQueueStatus
import com.example.data.model.MediaCategory
import com.example.data.model.TransferStatus

@Entity(tableName = "folders")
data class VaultFolderEntity(
    @PrimaryKey val id: String,
    val name: String,
    val parentId: String?,
    val telegramMessageId: Long? = null,
    val createdAt: Long,
    val updatedAt: Long,
    val deletedAt: Long? = null,
    val telegramChannelId: String = ""
)

@Entity(
    tableName = "files",
    indices = [
        Index(value = ["deletedAt", "uploadedAt", "id"], name = "idx_files_deleted_uploaded"),
        Index(value = ["deletedAt", "folderId", "uploadedAt", "id"], name = "idx_files_deleted_folder_uploaded"),
        Index(value = ["deletedAt", "category", "uploadedAt", "id"], name = "idx_files_deleted_category_uploaded"),
        Index(value = ["deletedAt", "fileSize", "id"], name = "idx_files_deleted_size"),
        Index(value = ["deletedAt", "telegramChannelId", "uploadedAt", "id"], name = "idx_files_deleted_channel_uploaded"),
        Index(value = ["deletedAt", "telegramChannelId", "capturedAt", "id"], name = "idx_files_deleted_channel_captured"),
        Index(value = ["telegramChannelId", "telegramMessageId"], name = "idx_files_channel_msgid")
    ]
)
data class VaultFileEntity(
    @PrimaryKey val id: String,
    val folderId: String,
    val fileName: String,
    val mimeType: String,
    val category: String = MediaCategory.OTHER.name,
    val fileSize: Long,
    val telegramMessageId: Long? = null,
    val telegramFileId: String? = null,
    val telegramChannelId: String = "",
    val checksum: String,
    val localCachePath: String? = null,
    val uploadedAt: Long,
    val updatedAt: Long,
    val deletedAt: Long? = null,
    val temporaryHold: Boolean = false,
    val cacheControl: String = "",
    val customMetadataJson: String = "{}",
    val syncState: String = "SYNCED",
    val sourceModifiedAt: Long = 0L,
    val capturedAt: Long = 0L
)

@Entity(
    tableName = "tombstones",
    indices = [
        Index(value = ["channelId", "targetType", "targetId"], name = "idx_tombstones_channel_target"),
        Index(value = ["channelId", "telegramMessageId"], name = "idx_tombstones_channel_msgid")
    ]
)
data class ChannelTombstoneEntity(
    @PrimaryKey val tombstoneKey: String,
    val channelId: String,
    val targetType: String,
    val targetId: String,
    val telegramMessageId: Long? = null,
    val deletedAt: Long
)

@Entity(tableName = "transfers")
data class TransferJobEntity(
    @PrimaryKey val id: String,
    val fileId: String,
    val fileName: String,
    val mimeType: String,
    val fileSize: Long,
    val folderId: String,
    val progress: Float,
    val status: TransferStatus,
    val errorMessage: String? = null,
    val createdAt: Long,
    val updatedAt: Long,
    val batchId: String = "",
    val telegramFileId: String? = null,
    val partCompleted: Int = 0,
    val totalParts: Int = 0
)

@Entity(
    tableName = "backup_queue",
    indices = [
        Index(value = ["status", "nextRetryAt", "updatedAt"], name = "idx_backup_queue_status_retry_updated"),
        Index(value = ["folderUriString", "status"], name = "idx_backup_queue_folder_status")
    ]
)
data class BackupQueueEntity(
    @PrimaryKey val signature: String,
    val folderUriString: String,
    val folderName: String,
    val relativeSubpath: String = "",
    val itemUriString: String,
    val fileName: String,
    val mimeType: String,
    val category: String = MediaCategory.OTHER.name,
    val fileSize: Long,
    val lastModified: Long,
    val status: BackupQueueStatus = BackupQueueStatus.PENDING,
    val attemptCount: Int = 0,
    val lastError: String? = null,
    val targetFolderId: String? = null,
    val telegramMessageId: Long? = null,
    val nextRetryAt: Long = 0L,
    val createdAt: Long,
    val updatedAt: Long
)

@Entity(
    tableName = "scanned_phone_files",
    indices = [
        Index(value = ["folderUriString", "category", "fileName"], name = "idx_scanned_folder_cat_name"),
        Index(value = ["folderUriString", "lastModified"], name = "idx_scanned_folder_modified")
    ]
)
data class ScannedPhoneFileEntity(
    @PrimaryKey val signature: String,
    val folderUriString: String,
    val folderName: String,
    val relativeSubpath: String = "",
    val itemUriString: String,
    val fileName: String,
    val mimeType: String,
    val category: String = MediaCategory.OTHER.name,
    val fileSize: Long,
    val lastModified: Long,
    val scannedAt: Long
)
