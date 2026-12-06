package com.example.data.scanner

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.documentfile.provider.DocumentFile
import com.example.data.local.ScannedPhoneFileEntity
import com.example.data.model.MediaCategory
import com.example.data.storage.AndroidBackupStorageService
import com.example.util.FileClassifier
import com.example.util.runCatchingNonCancel
import java.io.File
import java.security.MessageDigest

data class DiscoveredPhoneFile(
    val signature: String,
    val folderUriString: String,
    val folderName: String,
    val relativeSubpath: String,
    val itemUriString: String,
    val fileName: String,
    val mimeType: String,
    val category: MediaCategory,
    val fileSize: Long,
    val lastModified: Long
) {
    fun toScannedEntity(scannedAt: Long): ScannedPhoneFileEntity = ScannedPhoneFileEntity(
        signature = signature,
        folderUriString = folderUriString,
        folderName = folderName,
        relativeSubpath = relativeSubpath,
        itemUriString = itemUriString,
        fileName = fileName,
        mimeType = mimeType,
        category = category.name,
        fileSize = fileSize,
        lastModified = lastModified,
        scannedAt = scannedAt
    )
}

data class RecursiveScanResult(
    val folderUriString: String,
    val folderName: String,
    val hasPermission: Boolean,
    val files: List<DiscoveredPhoneFile>,
    val error: String? = null,
    val blockedBySystem: Boolean = false
)

object RecursiveSafScanner {

    private data class DirNode(
        val documentId: String?,
        val docFile: DocumentFile?,
        val dirUriKey: String,
        val relativeSubpath: String
    )

    private data class ChildEntry(
        val documentId: String?,
        val docFile: DocumentFile?,
        val uriString: String,
        val name: String,
        val rawMime: String?,
        val isDirectory: Boolean,
        val size: Long,
        val lastModified: Long
    )

    private val childProjection = arrayOf(
        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_MIME_TYPE,
        DocumentsContract.Document.COLUMN_SIZE,
        DocumentsContract.Document.COLUMN_LAST_MODIFIED
    )

    suspend fun scanFolder(
        context: Context,
        folderUriString: String,
        folderNameHint: String,
        allowedCategories: Set<MediaCategory>? = null,
        shouldCancel: () -> Boolean = { false },
        onProgress: suspend (
            relativeSubpath: String,
            discoveredCount: Int,
            matchingCount: Int,
            currentFile: String?
        ) -> Unit = { _, _, _, _ -> }
    ): RecursiveScanResult {
        val storageService = AndroidBackupStorageService(context)
        val canonicalUri = storageService.canonicalizeFolderUri(folderUriString)
        if (storageService.isAppBackupFolderUri(canonicalUri) || canonicalUri.startsWith("file://")) {
            return scanLocalDirectory(
                folderUriString = canonicalUri,
                folderNameHint = folderNameHint,
                allowedCategories = allowedCategories,
                shouldCancel = shouldCancel,
                onProgress = onProgress
            )
        }

        val treeUri = runCatchingNonCancel { Uri.parse(canonicalUri) }.getOrNull()
            ?: return RecursiveScanResult(
                folderUriString = canonicalUri,
                folderName = folderNameHint,
                hasPermission = false,
                files = emptyList(),
                error = "Invalid folder URI."
            )

        storageService.isBlockedTreeUri(treeUri)?.let { blockedMsg ->
            return RecursiveScanResult(
                folderUriString = canonicalUri,
                folderName = folderNameHint,
                hasPermission = false,
                files = emptyList(),
                error = blockedMsg,
                blockedBySystem = true
            )
        }

        val hasPersistedPermission = context.contentResolver.persistedUriPermissions.any { perm ->
            storageService.canonicalizeFolderUri(perm.uri.toString()) == canonicalUri && perm.isReadPermission
        }
        val rootDoc = runCatchingNonCancel { DocumentFile.fromTreeUri(context, treeUri) }.getOrNull()
        if (!hasPersistedPermission || rootDoc == null || !rootDoc.exists() || !rootDoc.canRead()) {
            return RecursiveScanResult(
                folderUriString = canonicalUri,
                folderName = folderNameHint,
                hasPermission = false,
                files = emptyList(),
                error = "Android revoked folder access. Tap Re-grant to choose this folder again, or pick files directly."
            )
        }

        val resolvedRootName = rootDoc.name?.takeIf { it.isNotBlank() } ?: folderNameHint
        val rootDocId = runCatchingNonCancel { DocumentsContract.getTreeDocumentId(treeUri) }.getOrNull()
        val discovered = mutableListOf<DiscoveredPhoneFile>()
        var matchingCount = 0
        val visitedDirKeys = HashSet<String>()
        val queue = ArrayDeque<DirNode>()
        queue.addLast(
            DirNode(
                documentId = rootDocId,
                docFile = rootDoc,
                dirUriKey = rootDocId ?: rootDoc.uri.toString(),
                relativeSubpath = ""
            )
        )

        while (queue.isNotEmpty() && !shouldCancel()) {
            val current = queue.removeFirst()
            if (!visitedDirKeys.add(current.dirUriKey)) continue

            val children = listChildrenFastWithFallback(context, treeUri, current)
            for (child in children) {
                if (shouldCancel()) break
                val name = child.name.trim()
                if (name.isBlank() || FileClassifier.isHiddenDotName(name)) {
                    continue
                }
                if (child.isDirectory) {
                    val nextSubpath = if (current.relativeSubpath.isBlank()) {
                        name
                    } else {
                        "${current.relativeSubpath}/$name"
                    }
                    queue.addLast(
                        DirNode(
                            documentId = child.documentId,
                            docFile = child.docFile,
                            dirUriKey = child.documentId ?: child.uriString,
                            relativeSubpath = nextSubpath
                        )
                    )
                } else {
                    val length = child.size.coerceAtLeast(0L)
                    if (length <= 0L) continue
                    val lastModified = child.lastModified.coerceAtLeast(0L)
                    val mimeType = FileClassifier.effectiveMimeType(child.rawMime, name)
                    val category = FileClassifier.classify(mimeType, name)
                    if (allowedCategories == null || category in allowedCategories || MediaCategory.ALL in allowedCategories) {
                        matchingCount++
                    }
                    val signature = computeStableSignature(
                        folderUriString = folderUriString,
                        relativeSubpath = current.relativeSubpath,
                        fileName = name,
                        fileSize = length,
                        lastModified = lastModified
                    )
                    discovered += DiscoveredPhoneFile(
                        signature = signature,
                        folderUriString = folderUriString,
                        folderName = resolvedRootName,
                        relativeSubpath = current.relativeSubpath,
                        itemUriString = child.uriString,
                        fileName = name,
                        mimeType = mimeType,
                        category = category,
                        fileSize = length,
                        lastModified = lastModified
                    )
                    if (discovered.size % 15 == 1) {
                        onProgress(current.relativeSubpath, discovered.size, matchingCount, name)
                    }
                }
            }
            onProgress(current.relativeSubpath, discovered.size, matchingCount, null)
        }

        return RecursiveScanResult(
            folderUriString = canonicalUri,
            folderName = resolvedRootName,
            hasPermission = true,
            files = discovered
        )
    }

    private suspend fun scanLocalDirectory(
        folderUriString: String,
        folderNameHint: String,
        allowedCategories: Set<MediaCategory>?,
        shouldCancel: () -> Boolean,
        onProgress: suspend (String, Int, Int, String?) -> Unit
    ): RecursiveScanResult {
        val dirPath = runCatchingNonCancel { Uri.parse(folderUriString).path }.getOrNull()
        val rootDir = dirPath?.let { File(it) }
        if (rootDir == null || !rootDir.exists() || !rootDir.isDirectory || !rootDir.canRead()) {
            return RecursiveScanResult(
                folderUriString = folderUriString,
                folderName = folderNameHint,
                hasPermission = false,
                files = emptyList(),
                error = "App Backup Folder is unavailable."
            )
        }
        val resolvedName = rootDir.name.ifBlank { folderNameHint }
        val discovered = mutableListOf<DiscoveredPhoneFile>()
        var matchingCount = 0
        val queue = ArrayDeque<Pair<File, String>>()
        queue.addLast(rootDir to "")

        while (queue.isNotEmpty() && !shouldCancel()) {
            val (dir, subpath) = queue.removeFirst()
            for (child in dir.listFiles().orEmpty()) {
                if (shouldCancel()) break
                val name = child.name.trim()
                if (name.isBlank() || FileClassifier.isHiddenDotName(name)) continue
                if (child.isDirectory) {
                    val nextSub = if (subpath.isBlank()) name else "$subpath/$name"
                    queue.addLast(child to nextSub)
                } else {
                    val size = child.length().coerceAtLeast(0L)
                    if (size <= 0L) continue
                    val lastMod = child.lastModified().coerceAtLeast(0L)
                    val mime = FileClassifier.effectiveMimeType(null, name)
                    val category = FileClassifier.classify(mime, name)
                    if (allowedCategories == null || category in allowedCategories || MediaCategory.ALL in allowedCategories) {
                        matchingCount++
                    }
                    val sig = computeStableSignature(
                        folderUriString = folderUriString,
                        relativeSubpath = subpath,
                        fileName = name,
                        fileSize = size,
                        lastModified = lastMod
                    )
                    discovered += DiscoveredPhoneFile(
                        signature = sig,
                        folderUriString = folderUriString,
                        folderName = resolvedName,
                        relativeSubpath = subpath,
                        itemUriString = Uri.fromFile(child).toString(),
                        fileName = name,
                        mimeType = mime,
                        category = category,
                        fileSize = size,
                        lastModified = lastMod
                    )
                    if (discovered.size % 15 == 1) {
                        onProgress(subpath, discovered.size, matchingCount, name)
                    }
                }
            }
            onProgress(subpath, discovered.size, matchingCount, null)
        }
        return RecursiveScanResult(
            folderUriString = folderUriString,
            folderName = resolvedName,
            hasPermission = true,
            files = discovered
        )
    }

    private fun listChildrenFastWithFallback(
        context: Context,
        treeUri: Uri,
        dir: DirNode
    ): List<ChildEntry> {
        val docId = dir.documentId
        if (!docId.isNullOrBlank()) {
            try {
                val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId)
                val fastEntries = context.contentResolver.query(childrenUri, childProjection, null, null, null)?.use { cursor ->
                    val idIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                    val nameIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                    val mimeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
                    val sizeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
                    val modIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                    if (idIdx < 0 || nameIdx < 0) return@use null

                    val list = ArrayList<ChildEntry>(cursor.count.coerceAtLeast(0))
                    while (cursor.moveToNext()) {
                        val childId = cursor.getString(idIdx) ?: continue
                        val name = cursor.getString(nameIdx)?.trim().orEmpty()
                        if (name.isBlank()) continue
                        val rawMime = if (mimeIdx >= 0 && !cursor.isNull(mimeIdx)) cursor.getString(mimeIdx) else null
                        val isDir = rawMime == DocumentsContract.Document.MIME_TYPE_DIR
                        val size = if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) cursor.getLong(sizeIdx) else 0L
                        val mod = if (modIdx >= 0 && !cursor.isNull(modIdx)) cursor.getLong(modIdx) else 0L
                        val childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childId).toString()
                        list += ChildEntry(
                            documentId = childId,
                            docFile = null,
                            uriString = childUri,
                            name = name,
                            rawMime = rawMime,
                            isDirectory = isDir,
                            size = size,
                            lastModified = mod
                        )
                    }
                    list
                }
                if (fastEntries != null) {
                    return fastEntries
                }
            } catch (_: SecurityException) {
                return emptyList()
            } catch (_: Exception) {
                // Fall back cleanly if dir.docFile is available (root node or fallback traversal).
            }
        }

        val fallbackDoc = dir.docFile ?: return emptyList()

        return runCatchingNonCancel { fallbackDoc.listFiles().toList() }
            .getOrDefault(emptyList())
            .mapNotNull { child ->
                val name = child.name?.trim().orEmpty()
                if (name.isBlank()) return@mapNotNull null
                val childDocId = runCatchingNonCancel { DocumentsContract.getDocumentId(child.uri) }.getOrNull()
                ChildEntry(
                    documentId = childDocId,
                    docFile = child,
                    uriString = child.uri.toString(),
                    name = name,
                    rawMime = child.type,
                    isDirectory = child.isDirectory,
                    size = child.length().coerceAtLeast(0L),
                    lastModified = child.lastModified().coerceAtLeast(0L)
                )
            }
    }

    fun computeStableSignature(
        folderUriString: String,
        relativeSubpath: String,
        fileName: String,
        fileSize: Long,
        lastModified: Long
    ): String {
        val raw = "$folderUriString|$relativeSubpath|$fileName|$fileSize|$lastModified"
        val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(32)
    }

    fun isPickedCollectionUri(uriString: String): Boolean = uriString.startsWith("picked://")

    fun defaultDocumentsInitialTreeUri(): Uri =
        Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADocuments")

    fun canReadUri(context: Context, uriString: String): Boolean {
        val parsed = runCatchingNonCancel { Uri.parse(uriString) }.getOrNull() ?: return false
        if (parsed.scheme == "file") {
            val file = parsed.path?.let { File(it) } ?: return false
            return file.exists() && file.canRead() && file.length() > 0L
        }
        return runCatchingNonCancel {
            context.contentResolver.openInputStream(parsed)?.use { true } ?: false
        }.getOrDefault(false)
    }

    fun inspectSingleUri(
        context: Context,
        folderUriString: String,
        folderName: String,
        uri: Uri
    ): DiscoveredPhoneFile? {
        if (uri.scheme == "file") {
            val file = uri.path?.let { File(it) } ?: return null
            if (!file.exists() || !file.canRead() || file.length() <= 0L) return null
            val name = file.name.trim().ifBlank { "file_${System.currentTimeMillis()}" }
            val mimeType = FileClassifier.effectiveMimeType(null, name)
            val category = FileClassifier.classify(mimeType, name)
            val lastMod = file.lastModified().coerceAtLeast(0L)
            val size = file.length().coerceAtLeast(0L)
            val signature = computeStableSignature(
                folderUriString = folderUriString,
                relativeSubpath = "",
                fileName = name,
                fileSize = size,
                lastModified = lastMod
            )
            return DiscoveredPhoneFile(
                signature = signature,
                folderUriString = folderUriString,
                folderName = folderName,
                relativeSubpath = "",
                itemUriString = uri.toString(),
                fileName = name,
                mimeType = mimeType,
                category = category,
                fileSize = size,
                lastModified = lastMod
            )
        }

        val docFile = runCatchingNonCancel { DocumentFile.fromSingleUri(context, uri) }.getOrNull()
        var resolvedName = docFile?.name?.trim()
        var resolvedSize = docFile?.length()?.coerceAtLeast(0L) ?: 0L
        var lastModified = docFile?.lastModified()?.coerceAtLeast(0L) ?: 0L

        runCatchingNonCancel {
            context.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                        val cursorName = cursor.getString(nameIdx)?.trim()
                        if (!cursorName.isNullOrBlank()) resolvedName = cursorName
                    }
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        val cursorSize = cursor.getLong(sizeIdx)
                        if (cursorSize > 0L) resolvedSize = cursorSize
                    }
                }
            }
        }

        val cleanName = resolvedName?.takeIf { it.isNotBlank() }
            ?: uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
            ?: "file_${System.currentTimeMillis()}"
        if (FileClassifier.isHiddenDotName(cleanName)) return null
        if (resolvedSize <= 0L) {
            resolvedSize = runCatchingNonCancel {
                context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
                    afd.length.coerceAtLeast(0L)
                } ?: 0L
            }.getOrDefault(0L)
        }
        if (resolvedSize <= 0L) return null

        val rawMime = docFile?.type ?: runCatchingNonCancel { context.contentResolver.getType(uri) }.getOrNull()
        val mimeType = FileClassifier.effectiveMimeType(rawMime, cleanName)
        val category = FileClassifier.classify(mimeType, cleanName)
        val signature = computeStableSignature(
            folderUriString = folderUriString,
            relativeSubpath = "",
            fileName = cleanName,
            fileSize = resolvedSize,
            lastModified = lastModified
        )
        return DiscoveredPhoneFile(
            signature = signature,
            folderUriString = folderUriString,
            folderName = folderName,
            relativeSubpath = "",
            itemUriString = uri.toString(),
            fileName = cleanName,
            mimeType = mimeType,
            category = category,
            fileSize = resolvedSize,
            lastModified = lastModified
        )
    }
}
