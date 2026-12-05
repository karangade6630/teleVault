package com.example.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.LockOpen
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.outlined.VideoFile
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.model.MediaCategory
import com.example.data.model.VaultFormatters
import com.example.util.runCatchingNonCancel
import kotlinx.serialization.json.Json
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FileActionsSheetHost(
    activeFile: VaultFileEntity?,
    folders: List<VaultFolderEntity>,
    onDismissSheet: () -> Unit,
    onOpenPreview: (VaultFileEntity) -> Unit,
    onOpenInspector: (VaultFileEntity) -> Unit,
    onRenameFile: (String, String) -> Unit,
    onMoveFile: (String, String) -> Unit,
    onShareFile: (String) -> Unit,
    onDownloadFile: (String) -> Unit,
    onOpenWith: (String) -> Unit,
    onToggleHold: (String, Boolean) -> Unit,
    onSoftDelete: (String) -> Unit
) {
    var infoTarget by remember { mutableStateOf<VaultFileEntity?>(null) }
    var renameTarget by remember { mutableStateOf<VaultFileEntity?>(null) }
    var moveTarget by remember { mutableStateOf<VaultFileEntity?>(null) }
    var deleteTarget by remember { mutableStateOf<VaultFileEntity?>(null) }

    if (activeFile != null) {
        val category = VaultFormatters.classifyMimeType(activeFile.mimeType, activeFile.fileName)
        val icon = when (category) {
            MediaCategory.IMAGE -> Icons.Outlined.Image
            MediaCategory.VIDEO -> Icons.Outlined.VideoFile
            MediaCategory.AUDIO -> Icons.Outlined.AudioFile
            else -> Icons.Outlined.Description
        }
        val dateLabel = VaultFormatters.formatShortDate(
            activeFile.updatedAt.takeIf { it > 0L } ?: activeFile.uploadedAt
        )

        ModalBottomSheet(onDismissRequest = onDismissSheet) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(bottom = 24.dp)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = icon,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(28.dp)
                    )
                    Spacer(Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = activeFile.fileName,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${VaultFormatters.formatBytes(activeFile.fileSize)} · $dateLabel · ${activeFile.mimeType}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))

                ListItem(
                    headlineContent = { Text("Open & Preview") },
                    leadingContent = { Icon(Icons.Outlined.Visibility, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            onOpenPreview(activeFile)
                        }
                        .testTag("file_menu_open")
                )
                ListItem(
                    headlineContent = { Text("File Information") },
                    leadingContent = { Icon(Icons.Outlined.Info, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            infoTarget = activeFile
                        }
                        .testTag("file_menu_info")
                )
                ListItem(
                    headlineContent = { Text("Rename") },
                    leadingContent = { Icon(Icons.Outlined.DriveFileRenameOutline, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            renameTarget = activeFile
                        }
                        .testTag("file_menu_rename")
                )
                ListItem(
                    headlineContent = { Text("Move to Folder") },
                    leadingContent = { Icon(Icons.Outlined.DriveFileMove, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            moveTarget = activeFile
                        }
                        .testTag("file_menu_move")
                )
                ListItem(
                    headlineContent = { Text("Share") },
                    leadingContent = { Icon(Icons.Outlined.Share, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            onShareFile(activeFile.id)
                        }
                        .testTag("file_menu_share")
                )
                ListItem(
                    headlineContent = { Text("Download to Device") },
                    leadingContent = { Icon(Icons.Outlined.Download, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            onDownloadFile(activeFile.id)
                        }
                        .testTag("file_menu_download")
                )
                ListItem(
                    headlineContent = {
                        Text(if (activeFile.temporaryHold) "Release Temporary Hold" else "Apply Temporary Hold")
                    },
                    leadingContent = {
                        Icon(
                            if (activeFile.temporaryHold) Icons.Outlined.LockOpen else Icons.Outlined.Lock,
                            contentDescription = null
                        )
                    },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            onToggleHold(activeFile.id, activeFile.temporaryHold)
                        }
                        .testTag("file_menu_hold")
                )
                ListItem(
                    headlineContent = { Text("Open With External App…") },
                    leadingContent = { Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            onOpenWith(activeFile.id)
                        }
                        .testTag("file_menu_open_with")
                )
                ListItem(
                    headlineContent = { Text("Edit Object Metadata") },
                    leadingContent = { Icon(Icons.Outlined.Tune, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            onOpenInspector(activeFile)
                        }
                        .testTag("file_menu_inspector")
                )
                ListItem(
                    headlineContent = {
                        Text(
                            text = "Delete",
                            color = if (activeFile.temporaryHold) {
                                MaterialTheme.colorScheme.onSurfaceVariant
                            } else {
                                MaterialTheme.colorScheme.error
                            }
                        )
                    },
                    leadingContent = {
                        Icon(
                            imageVector = Icons.Outlined.Delete,
                            contentDescription = null,
                            tint = if (activeFile.temporaryHold) {
                                MaterialTheme.colorScheme.onSurfaceVariant
                            } else {
                                MaterialTheme.colorScheme.error
                            }
                        )
                    },
                    modifier = Modifier
                        .clickable {
                            onDismissSheet()
                            deleteTarget = activeFile
                        }
                        .testTag("file_menu_delete")
                )
            }
        }
    }

    infoTarget?.let { target ->
        FileMetadataSheet(
            file = target,
            folders = folders,
            onOpenFullInspector = {
                infoTarget = null
                onOpenInspector(target)
            },
            onDismiss = { infoTarget = null }
        )
    }

    renameTarget?.let { target ->
        RenameFileDialog(
            currentName = target.fileName,
            onConfirm = { newName ->
                renameTarget = null
                onRenameFile(target.id, newName)
            },
            onDismiss = { renameTarget = null }
        )
    }

    moveTarget?.let { target ->
        FolderPickerDialog(
            title = "Move \"${target.fileName}\"",
            folders = folders,
            excludeFolderId = target.folderId,
            onSelect = { destFolderId ->
                moveTarget = null
                onMoveFile(target.id, destFolderId)
            },
            onDismiss = { moveTarget = null }
        )
    }

    deleteTarget?.let { target ->
        DeleteFileConfirmationDialog(
            fileName = target.fileName,
            temporaryHold = target.temporaryHold,
            onConfirm = {
                deleteTarget = null
                onSoftDelete(target.id)
            },
            onDismiss = { deleteTarget = null }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FileMetadataSheet(
    file: VaultFileEntity,
    folders: List<VaultFolderEntity>,
    onOpenFullInspector: () -> Unit,
    onDismiss: () -> Unit
) {
    val json = remember { Json { ignoreUnknownKeys = true } }
    val customMeta = remember(file.customMetadataJson) {
        runCatchingNonCancel { json.decodeFromString<Map<String, String>>(file.customMetadataJson) }
            .getOrDefault(emptyMap())
    }
    val folderName = remember(file.folderId, folders) {
        folders.find { it.id == file.folderId }?.name ?: "My Cloud"
    }
    val fmt = remember { SimpleDateFormat("MMM d, yyyy · h:mm a", Locale.US) }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = "File Information",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold
            )
            HorizontalDivider()
            FileMetadataField("File Name", file.fileName)
            FileMetadataField("Folder", folderName)
            FileMetadataField("Size", "${VaultFormatters.formatBytes(file.fileSize)} (${file.fileSize} bytes)")
            FileMetadataField("Content Type", file.mimeType)
            FileMetadataField("Category", file.category)
            FileMetadataField("Uploaded", fmt.format(Date(file.uploadedAt)))
            if (file.updatedAt > 0L) {
                FileMetadataField("Updated", fmt.format(Date(file.updatedAt)))
            }
            FileMetadataField(
                "Sync Status",
                when {
                    file.syncState == "UPDATED" && file.telegramMessageId != null -> "Uploaded (Updated version)"
                    file.telegramMessageId != null -> "Uploaded to private channel"
                    else -> "Local vault"
                }
            )
            if (file.telegramMessageId != null) {
                FileMetadataField("Telegram Message ID", "#${file.telegramMessageId}")
            }
            FileMetadataField("SHA-256", file.checksum)
            FileMetadataField("Temporary Hold", if (file.temporaryHold) "Active (Protected)" else "Inactive")
            if (file.cacheControl.isNotBlank()) {
                FileMetadataField("Cache-Control", file.cacheControl)
            }
            customMeta.forEach { (k, v) ->
                FileMetadataField("Meta · $k", v)
            }
            Spacer(Modifier.height(6.dp))
            ListItem(
                headlineContent = { Text("Open Metadata Inspector") },
                leadingContent = { Icon(Icons.Outlined.Tune, contentDescription = null) },
                modifier = Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(onClick = onOpenFullInspector)
                    .testTag("info_open_inspector_button")
            )
        }
    }
}

@Composable
private fun FileMetadataField(label: String, value: String) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurface
        )
    }
}
