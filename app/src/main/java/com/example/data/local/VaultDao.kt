package com.example.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.RawQuery
import androidx.sqlite.db.SupportSQLiteQuery
import com.example.data.model.BackupQueueStatus
import kotlinx.coroutines.flow.Flow

data class CategoryAggregate(
    val category: String,
    val itemCount: Int,
    val totalBytes: Long
)

data class FolderFileCount(
    val folderId: String,
    val fileCount: Int
)

data class ScannedCategoryCount(
    val category: String,
    val itemCount: Int
)

data class QueueFolderStatusCount(
    val folderUriString: String,
    val status: String,
    val itemCount: Int
)

@Dao
interface VaultDao {
    @Query("SELECT * FROM folders WHERE deletedAt IS NULL ORDER BY CASE WHEN id = 'root' THEN 0 ELSE 1 END, name COLLATE NOCASE ASC")
    fun observeActiveFolders(): Flow<List<VaultFolderEntity>>

    @Query("SELECT * FROM folders WHERE deletedAt IS NULL ORDER BY CASE WHEN id = 'root' THEN 0 ELSE 1 END, name COLLATE NOCASE ASC")
    suspend fun getAllActiveFolders(): List<VaultFolderEntity>

    @Query("SELECT * FROM files WHERE deletedAt IS NULL ORDER BY uploadedAt DESC")
    fun observeActiveFiles(): Flow<List<VaultFileEntity>>

    @Query("SELECT * FROM files WHERE deletedAt IS NULL ORDER BY uploadedAt DESC LIMIT :limit")
    fun observeRecentActiveFiles(limit: Int = 6): Flow<List<VaultFileEntity>>

    @Query("SELECT * FROM files WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC")
    fun observeTrashedFiles(): Flow<List<VaultFileEntity>>

    @Query("SELECT * FROM files WHERE id = :fileId LIMIT 1")
    fun observeFileById(fileId: String): Flow<VaultFileEntity?>

    @Query("SELECT * FROM files WHERE id = :fileId LIMIT 1")
    suspend fun getFileById(fileId: String): VaultFileEntity?

    @Query("SELECT * FROM folders WHERE id = :folderId LIMIT 1")
    suspend fun getFolderById(folderId: String): VaultFolderEntity?

    @Query("SELECT * FROM folders WHERE deletedAt IS NULL AND parentId = :parentId AND LOWER(name) = LOWER(:name) LIMIT 1")
    suspend fun findChildFolderByName(parentId: String, name: String): VaultFolderEntity?

    @Query("SELECT * FROM transfers ORDER BY updatedAt DESC")
    fun observeTransfers(): Flow<List<TransferJobEntity>>

    @Query("SELECT * FROM transfers WHERE status IN ('QUEUED', 'ACTIVE') ORDER BY updatedAt DESC")
    fun observeActiveTransfers(): Flow<List<TransferJobEntity>>

    @Query("SELECT COUNT(*) FROM transfers WHERE status IN ('COMPLETED', 'CANCELLED')")
    fun observeFinishedTransferCount(): Flow<Int>

    @Query("SELECT COALESCE(MAX(updatedAt), 0) || ':' || COUNT(*) FROM transfers")
    fun observeTransferMutationToken(): Flow<String>

    @Query("SELECT category, COUNT(*) AS itemCount, COALESCE(SUM(fileSize), 0) AS totalBytes FROM files WHERE deletedAt IS NULL GROUP BY category")
    fun observeCategoryAggregates(): Flow<List<CategoryAggregate>>

    @Query("SELECT folderId, COUNT(*) AS fileCount FROM files WHERE deletedAt IS NULL GROUP BY folderId")
    fun observeFolderFileCounts(): Flow<List<FolderFileCount>>

    @Query("SELECT COUNT(*) FROM files WHERE deletedAt IS NULL")
    fun observeTotalFileCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM files WHERE deletedAt IS NULL AND folderId = 'root'")
    fun observeRootFileCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM files WHERE deletedAt IS NOT NULL")
    fun observeTrashedCount(): Flow<Int>

    @Query("SELECT COALESCE(MAX(updatedAt), 0) || ':' || COUNT(*) FROM files WHERE deletedAt IS NULL")
    fun observeFilesMutationToken(): Flow<String>

    @RawQuery
    suspend fun getPagedFiles(query: SupportSQLiteQuery): List<VaultFileEntity>

    @RawQuery
    suspend fun getPagedTransfers(query: SupportSQLiteQuery): List<TransferJobEntity>

    @RawQuery
    suspend fun getPagedScannedFiles(query: SupportSQLiteQuery): List<ScannedPhoneFileEntity>

    @RawQuery
    suspend fun getPagedQueue(query: SupportSQLiteQuery): List<BackupQueueEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertFolder(folder: VaultFolderEntity)

    @Query("UPDATE folders SET name = :newName, updatedAt = :updatedAt WHERE id = :folderId")
    suspend fun renameFolder(folderId: String, newName: String, updatedAt: Long)

    @Query("UPDATE folders SET deletedAt = :deletedAt, updatedAt = :deletedAt WHERE id = :folderId AND id != 'root'")
    suspend fun softDeleteFolder(folderId: String, deletedAt: Long)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertFile(file: VaultFileEntity)

    @Query("UPDATE files SET folderId = :targetFolderId, updatedAt = :updatedAt WHERE id IN (:fileIds)")
    suspend fun moveFiles(fileIds: List<String>, targetFolderId: String, updatedAt: Long)

    @Query("UPDATE files SET temporaryHold = :hold, updatedAt = :updatedAt WHERE id IN (:fileIds)")
    suspend fun setFilesHold(fileIds: List<String>, hold: Boolean, updatedAt: Long)

    @Query("UPDATE files SET deletedAt = :deletedAt, updatedAt = :deletedAt WHERE id = :fileId AND temporaryHold = 0")
    suspend fun softDeleteFile(fileId: String, deletedAt: Long)

    @Query("UPDATE files SET deletedAt = NULL, updatedAt = :restoredAt WHERE id = :fileId")
    suspend fun restoreFile(fileId: String, restoredAt: Long)

    @Query("DELETE FROM files WHERE id = :fileId AND temporaryHold = 0")
    suspend fun purgeFile(fileId: String)

    @Query("UPDATE files SET localCachePath = :cachePath, updatedAt = :updatedAt WHERE id = :fileId")
    suspend fun updateLocalCachePath(fileId: String, cachePath: String?, updatedAt: Long)

    @Query("UPDATE files SET localCachePath = NULL, updatedAt = :updatedAt WHERE localCachePath IS NOT NULL")
    suspend fun clearAllLocalCachePaths(updatedAt: Long)

    @Query("UPDATE files SET mimeType = :mimeType, cacheControl = :cacheControl, customMetadataJson = :customMetadataJson, updatedAt = :updatedAt WHERE id = :fileId")
    suspend fun updateFileMetadata(
        fileId: String,
        mimeType: String,
        cacheControl: String,
        customMetadataJson: String,
        updatedAt: Long
    )

    @Query("UPDATE files SET fileName = :newName, category = :category, updatedAt = :updatedAt WHERE id = :fileId")
    suspend fun renameFile(fileId: String, newName: String, category: String, updatedAt: Long)

    @Query("UPDATE files SET fileName = :newName, updatedAt = :updatedAt WHERE id = :fileId")
    suspend fun renameFile(fileId: String, newName: String, updatedAt: Long)

    @Query("UPDATE files SET syncState = :syncState, updatedAt = :updatedAt WHERE id = :fileId")
    suspend fun updateFileSyncState(fileId: String, syncState: String, updatedAt: Long)

    @Query("SELECT * FROM transfers ORDER BY updatedAt DESC")
    suspend fun getAllTransfers(): List<TransferJobEntity>

    @Query("SELECT * FROM transfers WHERE id = :transferId LIMIT 1")
    suspend fun getTransferById(transferId: String): TransferJobEntity?

    @Query(
        "UPDATE transfers SET telegramFileId = :telegramFileId, partCompleted = :partCompleted, totalParts = :totalParts, progress = :progress, updatedAt = :updatedAt WHERE id = :transferId"
    )
    suspend fun updateTransferCheckpoint(
        transferId: String,
        telegramFileId: String?,
        partCompleted: Int,
        totalParts: Int,
        progress: Float,
        updatedAt: Long
    )

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertTransfer(job: TransferJobEntity)

    @Query("DELETE FROM transfers WHERE id = :transferId")
    suspend fun deleteTransfer(transferId: String)

    @Query("DELETE FROM transfers WHERE id IN (:ids)")
    suspend fun deleteTransfersByIds(ids: List<String>)

    @Query("DELETE FROM transfers WHERE status IN ('COMPLETED', 'CANCELLED')")
    suspend fun clearFinishedTransfers()

    // Scanned phone files persistence
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertScannedFiles(items: List<ScannedPhoneFileEntity>)

    @Query("DELETE FROM scanned_phone_files WHERE folderUriString = :folderUriString")
    suspend fun clearScannedFilesForFolder(folderUriString: String)

    @Query("DELETE FROM scanned_phone_files WHERE folderUriString = :folderUriString AND scannedAt < :scanStartedAt")
    suspend fun deleteStaleScannedFiles(folderUriString: String, scanStartedAt: Long)

    @Query("SELECT category, COUNT(*) AS itemCount FROM scanned_phone_files WHERE folderUriString = :folderUriString GROUP BY category")
    suspend fun getScannedCategoryCounts(folderUriString: String): List<ScannedCategoryCount>

    @Query("SELECT * FROM scanned_phone_files WHERE folderUriString = :folderUriString ORDER BY lastModified DESC, signature DESC")
    suspend fun getAllScannedFilesForFolder(folderUriString: String): List<ScannedPhoneFileEntity>

    // Persistent folder backup queue
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertQueueItem(item: BackupQueueEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertQueueItems(items: List<BackupQueueEntity>)

    @Query("SELECT * FROM backup_queue WHERE signature = :signature LIMIT 1")
    suspend fun getQueueItem(signature: String): BackupQueueEntity?

    @Query("SELECT folderUriString, status, COUNT(*) AS itemCount FROM backup_queue GROUP BY folderUriString, status")
    suspend fun getQueueCountsByFolder(): List<QueueFolderStatusCount>

    @Query("SELECT '' AS folderUriString, status, COUNT(*) AS itemCount FROM backup_queue GROUP BY status")
    fun observeQueueStatusCounts(): Flow<List<QueueFolderStatusCount>>

    @Query(
        """
        SELECT * FROM backup_queue
        WHERE status IN (:statuses) AND nextRetryAt <= :nowMs
        ORDER BY updatedAt ASC, createdAt ASC
        LIMIT :limit
        """
    )
    suspend fun getRunnableQueueBatch(
        statuses: List<String>,
        nowMs: Long,
        limit: Int = 250
    ): List<BackupQueueEntity>

    @Query(
        """
        SELECT * FROM backup_queue
        WHERE folderUriString IN (:folderUris) AND status IN (:statuses) AND nextRetryAt <= :nowMs
        ORDER BY updatedAt ASC, createdAt ASC
        """
    )
    suspend fun getRunnableQueueForFolders(
        folderUris: List<String>,
        statuses: List<String>,
        nowMs: Long
    ): List<BackupQueueEntity>

    @Query(
        """
        UPDATE backup_queue
        SET status = :status,
            attemptCount = :attemptCount,
            lastError = :lastError,
            targetFolderId = :targetFolderId,
            telegramMessageId = :telegramMessageId,
            nextRetryAt = :nextRetryAt,
            updatedAt = :updatedAt
        WHERE signature = :signature
        """
    )
    suspend fun updateQueueState(
        signature: String,
        status: BackupQueueStatus,
        attemptCount: Int,
        lastError: String?,
        targetFolderId: String?,
        telegramMessageId: Long?,
        nextRetryAt: Long,
        updatedAt: Long
    )

    @Query("UPDATE backup_queue SET status = :status, lastError = :lastError, updatedAt = :updatedAt WHERE status = 'UPLOADING'")
    suspend fun resetStaleUploadingItems(
        status: BackupQueueStatus = BackupQueueStatus.WAITING_FOR_NETWORK,
        lastError: String? = "Interrupted — ready to resume",
        updatedAt: Long = System.currentTimeMillis()
    )

    @Query("UPDATE backup_queue SET status = 'CANCELLED', lastError = 'Cancelled by user', updatedAt = :updatedAt WHERE status IN ('PENDING', 'UPLOADING')")
    suspend fun cancelActiveQueueItems(updatedAt: Long = System.currentTimeMillis())

    @Query("DELETE FROM backup_queue WHERE folderUriString = :folderUriString")
    suspend fun deleteQueueForFolder(folderUriString: String)
}
