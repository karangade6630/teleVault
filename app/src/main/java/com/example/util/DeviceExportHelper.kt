package com.example.util

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import com.example.data.model.MediaCategory
import com.example.data.model.VaultFormatters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

data class DeviceExportResult(
    val savedLocationLabel: String,
    val contentUri: Uri?
)

object DeviceExportHelper {

    suspend fun saveFileToDevice(
        context: Context,
        sourceFile: File,
        displayName: String,
        mimeType: String
    ): DeviceExportResult = withContext(Dispatchers.IO) {
        val category = VaultFormatters.classifyMimeType(mimeType, displayName)
        val appCtx = context.applicationContext

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = appCtx.contentResolver
            val (collection, relativePath, label) = when (category) {
                MediaCategory.IMAGE -> Triple(
                    MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                    Environment.DIRECTORY_PICTURES + "/TeleVault",
                    "Gallery (Pictures/TeleVault)"
                )
                MediaCategory.VIDEO -> Triple(
                    MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                    Environment.DIRECTORY_MOVIES + "/TeleVault",
                    "Gallery (Movies/TeleVault)"
                )
                MediaCategory.AUDIO -> Triple(
                    MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                    Environment.DIRECTORY_MUSIC + "/TeleVault",
                    "Music/TeleVault"
                )
                else -> Triple(
                    MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                    Environment.DIRECTORY_DOWNLOADS + "/TeleVault",
                    "Downloads/TeleVault"
                )
            }

            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, displayName)
                put(MediaStore.MediaColumns.MIME_TYPE, mimeType.ifBlank { "application/octet-stream" })
                put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }

            val uri = resolver.insert(collection, values)
                ?: throw IllegalStateException("Unable to create destination entry in $label.")
            try {
                resolver.openOutputStream(uri)?.use { out ->
                    FileInputStream(sourceFile).use { input ->
                        input.copyTo(out, bufferSize = 64 * 1024)
                    }
                } ?: throw IllegalStateException("Unable to write downloaded file.")

                values.clear()
                values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                DeviceExportResult(savedLocationLabel = label, contentUri = uri)
            } catch (err: Exception) {
                runCatchingNonCancel { resolver.delete(uri, null, null) }
                throw err
            }
        } else {
            val subDir = when (category) {
                MediaCategory.IMAGE -> Environment.DIRECTORY_PICTURES
                MediaCategory.VIDEO -> Environment.DIRECTORY_MOVIES
                MediaCategory.AUDIO -> Environment.DIRECTORY_MUSIC
                else -> Environment.DIRECTORY_DOWNLOADS
            }
            @Suppress("DEPRECATION")
            val targetDir = File(Environment.getExternalStoragePublicDirectory(subDir), "TeleVault")
            if (!targetDir.exists()) targetDir.mkdirs()
            val outFile = File(targetDir, displayName)
            FileInputStream(sourceFile).use { input ->
                FileOutputStream(outFile).use { out ->
                    input.copyTo(out, bufferSize = 64 * 1024)
                }
            }
            val label = when (category) {
                MediaCategory.IMAGE, MediaCategory.VIDEO -> "Gallery ($subDir/TeleVault)"
                else -> "$subDir/TeleVault"
            }
            DeviceExportResult(savedLocationLabel = label, contentUri = Uri.fromFile(outFile))
        }
    }

    fun buildShareIntent(context: Context, localFile: File, mimeType: String, fileName: String): Intent {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            localFile
        )
        return Intent(Intent.ACTION_SEND).apply {
            type = mimeType.ifBlank { "*/*" }
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, fileName)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    fun buildOpenWithIntent(context: Context, localFile: File, mimeType: String): Intent {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            localFile
        )
        return Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, mimeType.ifBlank { "*/*" })
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }
}
