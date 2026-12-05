package com.example.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.automirrored.outlined.ViewList
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.HourglassTop
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.example.data.local.VaultFileEntity
import com.example.data.model.BackupItemStatus
import com.example.data.model.FilesViewMode
import com.example.data.model.LiveBackupItem
import com.example.data.model.MediaCategory
import com.example.data.model.SortOption
import com.example.data.model.VaultFormatters
import com.example.ui.theme.LocalTeleVaultColors
import java.io.File

data class FileMonthGroup(
    val key: String,
    val label: String,
    val sortKey: Int,
    val files: List<VaultFileEntity>
)

fun groupVaultFilesByMonthYear(
    files: List<VaultFileEntity>,
    sortOption: SortOption
): List<FileMonthGroup> {
    if (files.isEmpty()) return emptyList()
    val buckets = linkedMapOf<String, MutableList<VaultFileEntity>>()
    val meta = linkedMapOf<String, Pair<Int, String>>()
    for (file in files) {
        val captureMs = VaultFormatters.effectiveCaptureMillis(file.sourceModifiedAt, file.uploadedAt)
        val (sortKey, label) = VaultFormatters.monthYearBucket(captureMs)
        val key = "${sortKey}_$label"
        meta.putIfAbsent(key, sortKey to label)
        buckets.getOrPut(key) { mutableListOf() }.add(file)
    }
    val groups = buckets.entries.map { (key, list) ->
        val (sortKey, label) = meta.getValue(key)
        FileMonthGroup(key = key, label = label, sortKey = sortKey, files = list)
    }
    return if (sortOption == SortOption.OLDEST) {
        groups.sortedBy { if (it.sortKey < 0) Int.MAX_VALUE else it.sortKey }
    } else {
        groups.sortedByDescending { it.sortKey }
    }
}

fun LazyListScope.groupedFileItems(
    keyPrefix: String,
    groups: List<FileMonthGroup>,
    viewMode: FilesViewMode,
    gridColumns: Int,
    thumbnailPaths: Map<String, String>,
    selectionMode: Boolean,
    selectedIds: Set<String>,
    onToggleSelect: (String) -> Unit,
    onFileClick: (VaultFileEntity) -> Unit,
    onMoreFile: (VaultFileEntity) -> Unit
) {
    val safeCols = gridColumns.coerceAtLeast(1)
    groups.forEach { group ->
        item(key = "${keyPrefix}_hdr_${group.key}", contentType = "month_header") {
            val ext = LocalTeleVaultColors.current
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 6.dp, bottom = 2.dp, start = 2.dp, end = 2.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = group.label,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Text(
                    text = "${group.files.size} ${if (group.files.size == 1) "item" else "items"}",
                    style = MaterialTheme.typography.labelSmall,
                    color = ext.mutedText
                )
            }
        }

        if (viewMode == FilesViewMode.GRID) {
            val rows = group.files.chunked(safeCols)
            items(
                items = rows,
                key = { row -> "${keyPrefix}_grid_${group.key}_${row.first().id}" },
                contentType = { "grid_row" }
            ) { rowFiles ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    rowFiles.forEach { file ->
                        FileGridTile(
                            file = file,
                            thumbnailPath = thumbnailPaths[file.id],
                            selectable = selectionMode,
                            selected = file.id in selectedIds,
                            onLongClick = { onToggleSelect(file.id) },
                            onClick = {
                                if (selectionMode) {
                                    onToggleSelect(file.id)
                                } else {
                                    onFileClick(file)
                                }
                            },
                            modifier = Modifier.weight(1f)
                        )
                    }
                    repeat(safeCols - rowFiles.size) {
                        Spacer(modifier = Modifier.weight(1f))
                    }
                }
            }
        } else {
            itemsIndexed(
                items = group.files,
                key = { _, file -> "${keyPrefix}_list_${file.id}" },
                contentType = { _, _ -> "list_row" }
            ) { idx, file ->
                val ext = LocalTeleVaultColors.current
                val isFirst = idx == 0
                val isLast = idx == group.files.lastIndex
                val rowShape = RoundedCornerShape(
                    topStart = if (isFirst) 16.dp else 0.dp,
                    topEnd = if (isFirst) 16.dp else 0.dp,
                    bottomStart = if (isLast) 16.dp else 0.dp,
                    bottomEnd = if (isLast) 16.dp else 0.dp
                )
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = rowShape,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, ext.cardBorder)
                ) {
                    Column {
                        FileListRow(
                            file = file,
                            thumbnailPath = thumbnailPaths[file.id],
                            selectable = selectionMode,
                            selected = file.id in selectedIds,
                            onToggleSelect = { onToggleSelect(file.id) },
                            onLongClick = { onToggleSelect(file.id) },
                            onClick = {
                                if (selectionMode) {
                                    onToggleSelect(file.id)
                                } else {
                                    onFileClick(file)
                                }
                            },
                            onMore = { onMoreFile(file) }
                        )
                        if (!isLast) {
                            HorizontalDivider(color = ext.cardBorder)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ViewModeToggleButton(
    viewMode: FilesViewMode,
    onChange: (FilesViewMode) -> Unit,
    modifier: Modifier = Modifier
) {
    SingleChoiceSegmentedButtonRow(
        modifier = modifier.testTag("view_mode_toggle")
    ) {
        SegmentedButton(
            selected = viewMode == FilesViewMode.GRID,
            onClick = { onChange(FilesViewMode.GRID) },
            shape = SegmentedButtonDefaults.itemShape(index = 0, count = 2),
            modifier = Modifier
                .heightIn(min = 48.dp)
                .testTag("view_mode_grid_button"),
            icon = {}
        ) {
            Icon(
                imageVector = Icons.Outlined.GridView,
                contentDescription = "Grid view",
                modifier = Modifier.size(18.dp)
            )
        }
        SegmentedButton(
            selected = viewMode == FilesViewMode.LIST,
            onClick = { onChange(FilesViewMode.LIST) },
            shape = SegmentedButtonDefaults.itemShape(index = 1, count = 2),
            modifier = Modifier
                .heightIn(min = 48.dp)
                .testTag("view_mode_list_button"),
            icon = {}
        ) {
            Icon(
                imageVector = Icons.AutoMirrored.Outlined.ViewList,
                contentDescription = "List view",
                modifier = Modifier.size(18.dp)
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun FileGridSection(
    files: List<VaultFileEntity>,
    thumbnailPaths: Map<String, String>,
    selectionMode: Boolean,
    selectedIds: Set<String>,
    onToggleSelect: (String) -> Unit,
    onFileClick: (VaultFileEntity) -> Unit,
    modifier: Modifier = Modifier
) {
    BoxWithConstraints(modifier = modifier.fillMaxWidth()) {
        val columns = when {
            maxWidth >= 660.dp -> 5
            maxWidth >= 480.dp -> 4
            else -> 3
        }
        val rows = remember(files, columns) { files.chunked(columns) }

        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            rows.forEach { rowFiles ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    rowFiles.forEach { file ->
                        FileGridTile(
                            file = file,
                            thumbnailPath = thumbnailPaths[file.id],
                            selectable = selectionMode,
                            selected = file.id in selectedIds,
                            onLongClick = { onToggleSelect(file.id) },
                            onClick = {
                                if (selectionMode) {
                                    onToggleSelect(file.id)
                                } else {
                                    onFileClick(file)
                                }
                            },
                            modifier = Modifier.weight(1f)
                        )
                    }
                    repeat(columns - rowFiles.size) {
                        Spacer(modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileGridTile(
    file: VaultFileEntity,
    thumbnailPath: String?,
    selectable: Boolean,
    selected: Boolean,
    onLongClick: () -> Unit,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    val category = VaultFormatters.classifyMimeType(file.mimeType, file.fileName)
    val previewPath = thumbnailPath?.takeIf { File(it).exists() }
        ?: file.localCachePath?.takeIf { File(it).exists() }
    val hasThumbnail = previewPath != null && (
        category == MediaCategory.IMAGE ||
            category == MediaCategory.VIDEO ||
            category == MediaCategory.PDF ||
            category == MediaCategory.DOCUMENT
        )
    val context = LocalContext.current

    Box(
        modifier = modifier
            .aspectRatio(1f)
            .clip(MaterialTheme.shapes.medium)
            .background(ext.subtleSurface)
            .then(
                if (selected) {
                    Modifier.border(2.5.dp, MaterialTheme.colorScheme.primary, MaterialTheme.shapes.medium)
                } else {
                    Modifier.border(1.dp, ext.cardBorder, MaterialTheme.shapes.medium)
                }
            )
            .combinedClickable(
                onClick = onClick,
                onLongClick = onLongClick
            )
            .testTag("file_grid_tile_${file.id}"),
        contentAlignment = Alignment.Center
    ) {
        if (hasThumbnail) {
            AsyncImage(
                model = ImageRequest.Builder(context)
                    .data(File(previewPath.orEmpty()))
                    .size(320)
                    .crossfade(150)
                    .build(),
                contentDescription = file.fileName,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
            if (category == MediaCategory.VIDEO) {
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.65f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Filled.PlayArrow,
                        contentDescription = "Video",
                        tint = Color.White,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        } else {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center
            ) {
                val icon = when (category) {
                    MediaCategory.AUDIO -> Icons.Outlined.AudioFile
                    else -> Icons.Outlined.Description
                }
                val tint = when (category) {
                    MediaCategory.AUDIO -> MaterialTheme.colorScheme.tertiary
                    else -> MaterialTheme.colorScheme.primary
                }
                Icon(
                    imageVector = icon,
                    contentDescription = file.fileName,
                    tint = tint,
                    modifier = Modifier.size(30.dp)
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = file.fileName,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }

        if (file.syncState == "UPDATED") {
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = MaterialTheme.colorScheme.primary.copy(alpha = 0.9f),
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(6.dp)
            ) {
                Text(
                    text = "Updated",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onPrimary,
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                )
            }
        }

        if (file.temporaryHold) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp)
                    .size(22.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.6f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Outlined.Lock,
                    contentDescription = "Temporary Hold",
                    tint = Color.White,
                    modifier = Modifier.size(13.dp)
                )
            }
        }

        if (selectable) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(6.dp)
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(
                        if (selected) MaterialTheme.colorScheme.primary else Color.Black.copy(alpha = 0.45f)
                    ),
                contentAlignment = Alignment.Center
            ) {
                if (selected) {
                    Icon(
                        imageVector = Icons.Filled.CheckCircle,
                        contentDescription = "Selected",
                        tint = MaterialTheme.colorScheme.onPrimary,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }
    }
}

@Composable
fun LiveBackupStatusCard(
    items: List<LiveBackupItem>,
    onRetryFailed: () -> Unit,
    modifier: Modifier = Modifier
) {
    if (items.isEmpty()) return
    val ext = LocalTeleVaultColors.current
    val uploaded = items.count { it.status == BackupItemStatus.COMPLETED }
    val updated = items.count { it.status == BackupItemStatus.UPDATED }
    val uploading = items.count { it.status == BackupItemStatus.UPLOADING }
    val pending = items.count { it.status == BackupItemStatus.PENDING }
    val failed = items.count { it.status == BackupItemStatus.FAILED }

    Surface(
        modifier = modifier
            .fillMaxWidth()
            .testTag("live_backup_status_card"),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, ext.skyBadgeBorder)
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = if (uploading > 0 || pending > 0) "Live Folder Backup Activity" else "Recent Backup Status",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = buildString {
                            append("$uploaded uploaded")
                            if (updated > 0) append(" · $updated updated")
                            if (uploading > 0) append(" · $uploading uploading")
                            if (pending > 0) append(" · $pending pending")
                            if (failed > 0) append(" · $failed failed")
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = ext.mutedText
                    )
                }
                if (failed > 0 && uploading == 0 && pending == 0) {
                    TextButton(
                        onClick = onRetryFailed,
                        modifier = Modifier.minimumInteractiveComponentSize()
                    ) {
                        Icon(Icons.Outlined.Refresh, contentDescription = null)
                        Spacer(Modifier.width(4.dp))
                        Text("Retry")
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            items.take(8).forEach { item ->
                val pct = (item.progress * 100f).toInt().coerceIn(0, 100)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    val statusIcon = when (item.status) {
                        BackupItemStatus.COMPLETED, BackupItemStatus.UPDATED -> Icons.Filled.CheckCircle
                        BackupItemStatus.FAILED -> Icons.Outlined.ErrorOutline
                        else -> Icons.Outlined.HourglassTop
                    }
                    val statusTint = when (item.status) {
                        BackupItemStatus.COMPLETED -> MaterialTheme.colorScheme.primary
                        BackupItemStatus.UPDATED -> ext.skyAccentText
                        BackupItemStatus.FAILED -> MaterialTheme.colorScheme.error
                        BackupItemStatus.UPLOADING -> MaterialTheme.colorScheme.primary
                        BackupItemStatus.PENDING -> ext.mutedText
                    }
                    Icon(
                        imageVector = statusIcon,
                        contentDescription = item.status.label,
                        tint = statusTint,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(8.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = item.fileName,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        if (item.status == BackupItemStatus.UPLOADING) {
                            Spacer(Modifier.height(3.dp))
                            LinearProgressIndicator(
                                progress = { item.progress.coerceIn(0f, 1f) },
                                modifier = Modifier.fillMaxWidth()
                            )
                        } else if (!item.errorReason.isNullOrBlank()) {
                            Text(
                                text = item.errorReason,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.error,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = when (item.status) {
                            BackupItemStatus.UPLOADING -> "$pct%"
                            else -> item.status.label
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = statusTint
                    )
                }
            }
            if (items.size > 8) {
                Text(
                    text = "+${items.size - 8} more item(s) tracked in Uploads",
                    style = MaterialTheme.typography.labelSmall,
                    color = ext.mutedText,
                    modifier = Modifier.padding(top = 4.dp)
                )
            }
        }
    }
}

@Composable
fun RenameFileDialog(
    currentName: String,
    onConfirm: (String) -> Unit,
    onDismiss: () -> Unit
) {
    var nameInput by remember(currentName) { mutableStateOf(currentName) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Rename File") },
        text = {
            OutlinedTextField(
                value = nameInput,
                onValueChange = { nameInput = it },
                singleLine = true,
                label = { Text("File name") },
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("rename_file_input")
            )
        },
        confirmButton = {
            TextButton(
                enabled = nameInput.isNotBlank() && nameInput.trim() != currentName,
                onClick = { onConfirm(nameInput.trim()) },
                modifier = Modifier.testTag("rename_file_confirm_button")
            ) {
                Text("Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        }
    )
}

@Composable
fun DeleteFileConfirmationDialog(
    fileName: String,
    temporaryHold: Boolean,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (temporaryHold) "Protected by Hold" else "Move to Trash?") },
        text = {
            Text(
                if (temporaryHold) {
                    "\"$fileName\" has Temporary Hold enabled. Release the hold before deleting it."
                } else {
                    "Move \"$fileName\" to Trash? You can restore or permanently purge it anytime."
                }
            )
        },
        confirmButton = {
            if (!temporaryHold) {
                TextButton(
                    onClick = onConfirm,
                    modifier = Modifier.testTag("confirm_delete_file_button")
                ) {
                    Text("Move to Trash", color = MaterialTheme.colorScheme.error)
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(if (temporaryHold) "OK" else "Cancel")
            }
        }
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UnsupportedFileFallbackCard(
    fileName: String,
    mimeType: String,
    fileSize: Long,
    onOpenWith: () -> Unit,
    onShare: () -> Unit,
    onSaveToDownloads: () -> Unit,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Icon(
            imageVector = Icons.Outlined.Description,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(48.dp)
        )
        Spacer(Modifier.height(10.dp))
        Text(
            text = "Preview Not Supported In-App",
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = "$fileName · ${VaultFormatters.formatBytes(fileSize)} · $mimeType",
            style = MaterialTheme.typography.bodySmall,
            color = ext.mutedText,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        Spacer(Modifier.height(14.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Button(
                onClick = onOpenWith,
                modifier = Modifier
                    .heightIn(min = 48.dp)
                    .testTag("unsupported_open_with_button")
            ) {
                Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null)
                Spacer(Modifier.width(6.dp))
                Text("Open With…")
            }
            OutlinedButton(
                onClick = onShare,
                modifier = Modifier
                    .heightIn(min = 48.dp)
                    .testTag("unsupported_share_button")
            ) {
                Icon(Icons.Outlined.Share, contentDescription = null)
                Spacer(Modifier.width(6.dp))
                Text("Share")
            }
            OutlinedButton(
                onClick = onSaveToDownloads,
                modifier = Modifier
                    .heightIn(min = 48.dp)
                    .testTag("unsupported_save_button")
            ) {
                Icon(Icons.Outlined.Download, contentDescription = null)
                Spacer(Modifier.width(6.dp))
                Text("Save to Downloads")
            }
        }
    }
}
