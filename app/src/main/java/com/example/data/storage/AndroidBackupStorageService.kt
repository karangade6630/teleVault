package com.example.data.storage

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import com.example.data.model.FolderSourceKind
import com.example.util.FileClassifier
import com.example.util.runCatchingNonCancel
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream

data class StorageFolderAccessResult(
    val hasAccess: Boolean,
    val blockedBySystem: Boolean = false,
    val canonicalUri: String,
    val displayName: String,
    val errorReason: String? = null
)

data class StorageDirectoryEntry(
    val uriString: String,
    val name: String,
    val isDirectory: Boolean,
    val sizeBytes: Long,
    val lastModified: Long
)

interface BackupStorageService {
    fun canonicalizeFolderUri(uriString: String): String
    fun defaultInitialPickerUri(): Uri
    fun isBlockedTreeUri(treeUri: Uri): String?
    fun getOrCreateAppBackupFolder(): File
    fun appBackupFolderUriString(): String
    fun isAppBackupFolderUri(uriString: String): Boolean
    fun checkFolderAccess(folderUriString: String, folderNameHint: String, sourceKind: FolderSourceKind): StorageFolderAccessResult
    fun listDirectory(folderUriString: String): List<StorageDirectoryEntry>
    fun readFile(uriString: String): InputStream?
    fun writeFile(folderUriString: String, fileName: String, bytes: ByteArray): Uri?
    fun deleteFile(uriString: String): Boolean
    fun reRequestPermissionHint(folderUriString: String): Uri
}

class AndroidBackupStorageService(
    private val context: Context
) : BackupStorageService {

    override fun canonicalizeFolderUri(uriString: String): String {
        val trimmed = uriString.trim()
        if (trimmed.isBlank()) return ""
        if (trimmed.startsWith("picked://") || trimmed.startsWith("appbackup://") || trimmed.startsWith("file://")) {
            return trimmed
        }
        val uri = runCatchingNonCancel { Uri.parse(trimmed) }.getOrNull() ?: return trimmed
        val authority = uri.authority ?: return trimmed
        val treeDocId = runCatchingNonCancel { DocumentsContract.getTreeDocumentId(uri) }.getOrNull()
        if (!treeDocId.isNullOrBlank()) {
            return DocumentsContract.buildTreeDocumentUri(authority, treeDocId).toString()
        }
        return trimmed
    }

    override fun defaultInitialPickerUri(): Uri {
        val primaryDocs = Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADocuments")
        return primaryDocs
    }

    fun picturesInitialPickerUri(): Uri =
        Uri.parse("content://com.android.externalstorage.documents/document/primary%3APictures")

    fun dcimInitialPickerUri(): Uri =
        Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADCIM")

    override fun isBlockedTreeUri(treeUri: Uri): String? {
        val docId = runCatchingNonCancel { DocumentsContract.getTreeDocumentId(treeUri) }.getOrNull()
            ?: return null
        val normalized = docId.trim()
        if (normalized == "primary:" || normalized.matches(Regex("^[^:]+:$"))) {
            return "Android blocks selecting the internal storage root. Open a subfolder (such as Pictures, DCIM, or Documents/MyFolder) or create an App Backup Folder."
        }
        val subPath = normalized.substringAfter(':', "").trim('/')
        if (subPath.equals("Download", ignoreCase = true) || subPath.equals("Downloads", ignoreCase = true)) {
            return "Android restricts selecting the top-level Downloads folder. Choose a subfolder inside Downloads (or create a new folder there), use the App Backup Folder, or pick files directly."
        }
        if (subPath.startsWith("Android/data", ignoreCase = true) ||
            subPath.startsWith("Android/obb", ignoreCase = true) ||
            subPath.equals("Android", ignoreCase = true)
        ) {
            return "Android blocks access to protected system folders ($subPath). Choose a user folder or pick files directly."
        }
        return null
    }

    override fun getOrCreateAppBackupFolder(): File {
        val base = context.getExternalFilesDir("TeleVaultBackups")
            ?: File(context.filesDir, "TeleVaultBackups")
        if (!base.exists()) {
            base.mkdirs()
        }
        return base
    }

    override fun appBackupFolderUriString(): String {
        val folder = getOrCreateAppBackupFolder()
        return Uri.fromFile(folder).toString()
    }

    override fun isAppBackupFolderUri(uriString: String): Boolean {
        if (uriString.startsWith("appbackup://")) return true
        if (!uriString.startsWith("file://")) return false
        val path = runCatchingNonCancel { Uri.parse(uriString).path }.getOrNull() ?: return false
        val appBackupPath = getOrCreateAppBackupFolder().absolutePath
        return path == appBackupPath || path.startsWith("$appBackupPath/")
    }

    override fun checkFolderAccess(
        folderUriString: String,
        folderNameHint: String,
        sourceKind: FolderSourceKind
    ): StorageFolderAccessResult {
        val canonical = canonicalizeFolderUri(folderUriString)
        if (sourceKind == FolderSourceKind.APP_BACKUP_FOLDER || isAppBackupFolderUri(canonical)) {
            val dir = resolveLocalDir(canonical)
            val ok = dir != null && dir.exists() && dir.isDirectory && dir.canRead()
            return StorageFolderAccessResult(
                hasAccess = ok,
                canonicalUri = Uri.fromFile(dir ?: getOrCreateAppBackupFolder()).toString(),
                displayName = dir?.name?.ifBlank { "App Backup Folder" } ?: "App Backup Folder",
                errorReason = if (ok) null else "App backup folder is unavailable."
            )
        }
        if (sourceKind == FolderSourceKind.PICKED_FILES || canonical.startsWith("picked://")) {
            return StorageFolderAccessResult(
                hasAccess = true,
                canonicalUri = canonical,
                displayName = folderNameHint.ifBlank { "Selected Files" }
            )
        }

        val uri = runCatchingNonCancel { Uri.parse(canonical) }.getOrNull()
            ?: return StorageFolderAccessResult(
                hasAccess = false,
                canonicalUri = canonical,
                displayName = folderNameHint,
                errorReason = "Invalid folder URI."
            )

        val blockedReason = isBlockedTreeUri(uri)
        if (blockedReason != null) {
            return StorageFolderAccessResult(
                hasAccess = false,
                blockedBySystem = true,
                canonicalUri = canonical,
                displayName = folderNameHint,
                errorReason = blockedReason
            )
        }

        val hasPersisted = context.contentResolver.persistedUriPermissions.any { perm ->
            canonicalizeFolderUri(perm.uri.toString()) == canonical && perm.isReadPermission
        }
        val doc = runCatchingNonCancel { DocumentFile.fromTreeUri(context, uri) }.getOrNull()
        val readable = hasPersisted && doc != null && doc.exists() && doc.canRead()
        val resolvedName = doc?.name?.takeIf { it.isNotBlank() } ?: folderNameHint
        return StorageFolderAccessResult(
            hasAccess = readable,
            blockedBySystem = false,
            canonicalUri = canonical,
            displayName = resolvedName,
            errorReason = if (readable) null else "Folder permission revoked or expired — tap Re-grant to restore access."
        )
    }

    override fun listDirectory(folderUriString: String): List<StorageDirectoryEntry> {
        val canonical = canonicalizeFolderUri(folderUriString)
        if (isAppBackupFolderUri(canonical)) {
            val dir = resolveLocalDir(canonical) ?: return emptyList()
            return dir.listFiles().orEmpty()
                .filter { !FileClassifier.isHiddenDotName(it.name) }
                .map { child ->
                    StorageDirectoryEntry(
                        uriString = Uri.fromFile(child).toString(),
                        name = child.name,
                        isDirectory = child.isDirectory,
                        sizeBytes = if (child.isFile) child.length().coerceAtLeast(0L) else 0L,
                        lastModified = child.lastModified().coerceAtLeast(0L)
                    )
                }
        }
        val uri = runCatchingNonCancel { Uri.parse(canonical) }.getOrNull() ?: return emptyList()
        val doc = runCatchingNonCancel { DocumentFile.fromTreeUri(context, uri) }.getOrNull() ?: return emptyList()
        return runCatchingNonCancel {
            doc.listFiles().mapNotNull { child ->
                val name = child.name?.trim().orEmpty()
                if (name.isBlank() || FileClassifier.isHiddenDotName(name)) return@mapNotNull null
                StorageDirectoryEntry(
                    uriString = child.uri.toString(),
                    name = name,
                    isDirectory = child.isDirectory,
                    sizeBytes = if (child.isFile) child.length().coerceAtLeast(0L) else 0L,
                    lastModified = child.lastModified().coerceAtLeast(0L)
                )
            }
        }.getOrDefault(emptyList())
    }

    override fun readFile(uriString: String): InputStream? {
        val uri = runCatchingNonCancel { Uri.parse(uriString) }.getOrNull() ?: return null
        if (uri.scheme == "file") {
            val file = uri.path?.let { File(it) } ?: return null
            if (!file.exists() || !file.canRead()) return null
            return runCatchingNonCancel { FileInputStream(file) }.getOrNull()
        }
        return runCatchingNonCancel { context.contentResolver.openInputStream(uri) }.getOrNull()
    }

    override fun writeFile(folderUriString: String, fileName: String, bytes: ByteArray): Uri? {
        val canonical = canonicalizeFolderUri(folderUriString)
        val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        if (isAppBackupFolderUri(canonical)) {
            val dir = resolveLocalDir(canonical) ?: getOrCreateAppBackupFolder()
            if (!dir.exists()) dir.mkdirs()
            val target = File(dir, safeName)
            FileOutputStream(target).use { it.write(bytes) }
            return Uri.fromFile(target)
        }
        val treeUri = runCatchingNonCancel { Uri.parse(canonical) }.getOrNull() ?: return null
        val doc = runCatchingNonCancel { DocumentFile.fromTreeUri(context, treeUri) }.getOrNull() ?: return null
        val mime = FileClassifier.effectiveMimeType(null, safeName)
        val created = doc.createFile(mime, safeName) ?: return null
        context.contentResolver.openOutputStream(created.uri)?.use { out ->
            out.write(bytes)
        } ?: return null
        return created.uri
    }

    override fun deleteFile(uriString: String): Boolean {
        val uri = runCatchingNonCancel { Uri.parse(uriString) }.getOrNull() ?: return false
        if (uri.scheme == "file") {
            val file = uri.path?.let { File(it) } ?: return false
            return file.delete()
        }
        return runCatchingNonCancel {
            DocumentFile.fromSingleUri(context, uri)?.delete() ?: false
        }.getOrDefault(false)
    }

    override fun reRequestPermissionHint(folderUriString: String): Uri {
        val uri = runCatchingNonCancel { Uri.parse(folderUriString) }.getOrNull()
        if (uri != null && isBlockedTreeUri(uri) == null) {
            return uri
        }
        return defaultInitialPickerUri()
    }

    fun takePersistableReadPermission(treeUri: Uri): Boolean {
        return runCatchingNonCancel {
            context.contentResolver.takePersistableUriPermission(
                treeUri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
            true
        }.getOrDefault(false)
    }

    private fun resolveLocalDir(uriString: String): File? {
        if (uriString.startsWith("appbackup://")) {
            return getOrCreateAppBackupFolder()
        }
        val path = runCatchingNonCancel { Uri.parse(uriString).path }.getOrNull() ?: return null
        return File(path)
    }
}
