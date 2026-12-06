package com.example.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.TypeConverter
import androidx.room.TypeConverters
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import com.example.data.model.BackupQueueStatus
import com.example.data.model.TransferStatus
import com.example.util.runCatchingNonCancel

class VaultTypeConverters {
    @TypeConverter
    fun fromTransferStatus(value: TransferStatus): String = value.name

    @TypeConverter
    fun toTransferStatus(value: String): TransferStatus =
        runCatchingNonCancel { TransferStatus.valueOf(value) }.getOrDefault(TransferStatus.FAILED)

    @TypeConverter
    fun fromBackupQueueStatus(value: BackupQueueStatus): String = value.name

    @TypeConverter
    fun toBackupQueueStatus(value: String): BackupQueueStatus =
        runCatchingNonCancel { BackupQueueStatus.valueOf(value) }.getOrDefault(BackupQueueStatus.PENDING)
}

@Database(
    entities = [
        VaultFolderEntity::class,
        VaultFileEntity::class,
        ChannelTombstoneEntity::class,
        TransferJobEntity::class,
        BackupQueueEntity::class,
        ScannedPhoneFileEntity::class
    ],
    version = 3,
    exportSchema = false
)
@TypeConverters(VaultTypeConverters::class)
abstract class VaultDatabase : RoomDatabase() {
    abstract fun vaultDao(): VaultDao

    companion object {
        private fun readColumnNames(db: SupportSQLiteDatabase, table: String): Set<String> {
            val cols = mutableSetOf<String>()
            db.query("PRAGMA table_info($table)").use { cursor ->
                val nameIndex = cursor.getColumnIndex("name")
                while (cursor.moveToNext()) {
                    if (nameIndex >= 0) {
                        cols += cursor.getString(nameIndex)
                    }
                }
            }
            return cols
        }

        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                val fileColumns = readColumnNames(db, "files")
                if ("category" !in fileColumns) {
                    db.execSQL("ALTER TABLE files ADD COLUMN category TEXT NOT NULL DEFAULT 'OTHER'")
                }
                if ("syncState" !in fileColumns) {
                    db.execSQL("ALTER TABLE files ADD COLUMN syncState TEXT NOT NULL DEFAULT 'SYNCED'")
                }
                if ("sourceModifiedAt" !in fileColumns) {
                    db.execSQL("ALTER TABLE files ADD COLUMN sourceModifiedAt INTEGER NOT NULL DEFAULT 0")
                }

                val transferColumns = readColumnNames(db, "transfers")
                if ("batchId" !in transferColumns) {
                    db.execSQL("ALTER TABLE transfers ADD COLUMN batchId TEXT NOT NULL DEFAULT ''")
                }
                if ("telegramFileId" !in transferColumns) {
                    db.execSQL("ALTER TABLE transfers ADD COLUMN telegramFileId TEXT")
                }
                if ("partCompleted" !in transferColumns) {
                    db.execSQL("ALTER TABLE transfers ADD COLUMN partCompleted INTEGER NOT NULL DEFAULT 0")
                }
                if ("totalParts" !in transferColumns) {
                    db.execSQL("ALTER TABLE transfers ADD COLUMN totalParts INTEGER NOT NULL DEFAULT 0")
                }

                db.execSQL(
                    """
                    UPDATE files SET category = CASE
                        WHEN LOWER(fileName) LIKE '%.jpg' OR LOWER(fileName) LIKE '%.jpeg' OR LOWER(fileName) LIKE '%.png'
                          OR LOWER(fileName) LIKE '%.gif' OR LOWER(fileName) LIKE '%.webp' OR LOWER(fileName) LIKE '%.bmp'
                          OR LOWER(fileName) LIKE '%.heic' OR LOWER(fileName) LIKE '%.heif' OR LOWER(fileName) LIKE '%.tiff'
                          OR LOWER(fileName) LIKE '%.tif' OR LOWER(fileName) LIKE '%.svg'
                          THEN 'IMAGE'
                        WHEN LOWER(fileName) LIKE '%.mp4' OR LOWER(fileName) LIKE '%.mkv' OR LOWER(fileName) LIKE '%.avi'
                          OR LOWER(fileName) LIKE '%.mov' OR LOWER(fileName) LIKE '%.webm' OR LOWER(fileName) LIKE '%.3gp'
                          OR LOWER(fileName) LIKE '%.3gpp' OR LOWER(fileName) LIKE '%.m4v'
                          THEN 'VIDEO'
                        WHEN LOWER(fileName) LIKE '%.pdf'
                          THEN 'PDF'
                        WHEN LOWER(fileName) LIKE '%.txt' OR LOWER(fileName) LIKE '%.doc' OR LOWER(fileName) LIKE '%.docx'
                          OR LOWER(fileName) LIKE '%.rtf' OR LOWER(fileName) LIKE '%.odt' OR LOWER(fileName) LIKE '%.xls'
                          OR LOWER(fileName) LIKE '%.xlsx' OR LOWER(fileName) LIKE '%.csv' OR LOWER(fileName) LIKE '%.ppt'
                          OR LOWER(fileName) LIKE '%.pptx'
                          THEN 'DOCUMENT'
                        WHEN LOWER(fileName) LIKE '%.mp3' OR LOWER(fileName) LIKE '%.wav' OR LOWER(fileName) LIKE '%.aac'
                          OR LOWER(fileName) LIKE '%.m4a' OR LOWER(fileName) LIKE '%.flac' OR LOWER(fileName) LIKE '%.ogg'
                          OR LOWER(fileName) LIKE '%.opus' OR LOWER(fileName) LIKE '%.wma'
                          THEN 'AUDIO'
                        WHEN LOWER(mimeType) LIKE 'image/%' THEN 'IMAGE'
                        WHEN LOWER(mimeType) LIKE 'video/%' THEN 'VIDEO'
                        WHEN LOWER(mimeType) IN ('application/pdf', 'application/x-pdf') THEN 'PDF'
                        WHEN LOWER(mimeType) LIKE 'audio/%' THEN 'AUDIO'
                        WHEN (LOWER(mimeType) LIKE 'text/%' AND LOWER(mimeType) != 'text/html')
                          OR LOWER(mimeType) LIKE '%msword%'
                          OR LOWER(mimeType) LIKE '%wordprocessingml%'
                          OR LOWER(mimeType) LIKE '%spreadsheetml%'
                          OR LOWER(mimeType) LIKE '%ms-excel%'
                          OR LOWER(mimeType) LIKE '%presentationml%'
                          OR LOWER(mimeType) LIKE '%ms-powerpoint%'
                          OR LOWER(mimeType) LIKE '%opendocument%'
                          OR LOWER(mimeType) IN ('application/csv', 'application/rtf')
                          THEN 'DOCUMENT'
                        ELSE 'OTHER'
                    END
                    """.trimIndent()
                )

                db.execSQL("CREATE INDEX IF NOT EXISTS idx_files_deleted_uploaded ON files(deletedAt, uploadedAt, id)")
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_files_deleted_folder_uploaded ON files(deletedAt, folderId, uploadedAt, id)")
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_files_deleted_category_uploaded ON files(deletedAt, category, uploadedAt, id)")
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_files_deleted_size ON files(deletedAt, fileSize, id)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS backup_queue (
                        signature TEXT NOT NULL PRIMARY KEY,
                        folderUriString TEXT NOT NULL,
                        folderName TEXT NOT NULL,
                        relativeSubpath TEXT NOT NULL,
                        itemUriString TEXT NOT NULL,
                        fileName TEXT NOT NULL,
                        mimeType TEXT NOT NULL,
                        category TEXT NOT NULL,
                        fileSize INTEGER NOT NULL,
                        lastModified INTEGER NOT NULL,
                        status TEXT NOT NULL,
                        attemptCount INTEGER NOT NULL,
                        lastError TEXT,
                        targetFolderId TEXT,
                        telegramMessageId INTEGER,
                        nextRetryAt INTEGER NOT NULL,
                        createdAt INTEGER NOT NULL,
                        updatedAt INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_backup_queue_status_retry_updated ON backup_queue(status, nextRetryAt, updatedAt)")
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_backup_queue_folder_status ON backup_queue(folderUriString, status)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS scanned_phone_files (
                        signature TEXT NOT NULL PRIMARY KEY,
                        folderUriString TEXT NOT NULL,
                        folderName TEXT NOT NULL,
                        relativeSubpath TEXT NOT NULL,
                        itemUriString TEXT NOT NULL,
                        fileName TEXT NOT NULL,
                        mimeType TEXT NOT NULL,
                        category TEXT NOT NULL,
                        fileSize INTEGER NOT NULL,
                        lastModified INTEGER NOT NULL,
                        scannedAt INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_scanned_folder_cat_name ON scanned_phone_files(folderUriString, category, fileName)")
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_scanned_folder_modified ON scanned_phone_files(folderUriString, lastModified)")
            }
        }

        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                val fileColumns = readColumnNames(db, "files")
                if ("capturedAt" !in fileColumns) {
                    db.execSQL("ALTER TABLE files ADD COLUMN capturedAt INTEGER NOT NULL DEFAULT 0")
                }
                db.execSQL("UPDATE files SET capturedAt = sourceModifiedAt WHERE capturedAt = 0 AND sourceModifiedAt > 0")

                val folderColumns = readColumnNames(db, "folders")
                if ("telegramChannelId" !in folderColumns) {
                    db.execSQL("ALTER TABLE folders ADD COLUMN telegramChannelId TEXT NOT NULL DEFAULT ''")
                }

                db.execSQL("CREATE INDEX IF NOT EXISTS idx_files_deleted_channel_uploaded ON files(deletedAt, telegramChannelId, uploadedAt, id)")
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_files_deleted_channel_captured ON files(deletedAt, telegramChannelId, capturedAt, id)")
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_files_channel_msgid ON files(telegramChannelId, telegramMessageId)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS tombstones (
                        tombstoneKey TEXT NOT NULL PRIMARY KEY,
                        channelId TEXT NOT NULL,
                        targetType TEXT NOT NULL,
                        targetId TEXT NOT NULL,
                        telegramMessageId INTEGER,
                        deletedAt INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_tombstones_channel_target ON tombstones(channelId, targetType, targetId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS idx_tombstones_channel_msgid ON tombstones(channelId, telegramMessageId)")
            }
        }

        @Volatile
        private var INSTANCE: VaultDatabase? = null

        fun getInstance(context: Context): VaultDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    VaultDatabase::class.java,
                    "televault_cloud.db"
                )
                    .addMigrations(MIGRATION_1_2, MIGRATION_2_3)
                    .build()
                    .also { INSTANCE = it }
            }
        }
    }
}
