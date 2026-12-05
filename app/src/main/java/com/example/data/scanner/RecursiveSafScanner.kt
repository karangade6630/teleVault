package com.example.data.scanner

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import com.example.data.local.ScannedPhoneFileEntity
import com.example.data.model.MediaCategory
import com.example.util.FileClassifier
import com.example.util.runCatchingNonCancel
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
    val error: String? = null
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
        val treeUri = runCatchingNonCancel { Uri.parse(folderUriString) }.getOrNull()
            ?: return RecursiveScanResult(
                folderUriString = folderUriString,
                folderName = folderNameHint,
                hasPermission = false,
                files = emptyList(),
                error = "Invalid folder URI."
            )

        val hasPersistedPermission = context.contentResolver.persistedUriPermissions.any { perm ->
            perm.uri.toString() == folderUriString && perm.isReadPermission
        }
        val rootDoc = runCatchingNonCancel { DocumentFile.fromTreeUri(context, treeUri) }.getOrNull()
        if (!hasPersistedPermission || rootDoc == null || !rootDoc.exists() || !rootDoc.canRead()) {
            return RecursiveScanResult(
                folderUriString = folderUriString,
                folderName = folderNameHint,
                hasPermission = false,
                files = emptyList(),
                error = "Folder read permission missing or revoked. Re-add the folder."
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
            folderUriString = folderUriString,
            folderName = resolvedRootName,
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
}
