package com.example.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.LibraryMusic
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.UploadFile
import androidx.compose.material.icons.outlined.VideoFile
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.example.R
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.model.ChannelConnectionStatus
import com.example.data.model.DateGroupingSource
import com.example.data.model.MediaCategory
import com.example.data.model.TelegramChannelConfig
import com.example.data.model.VaultFormatters
import com.example.data.repository.CacheSummary
import com.example.ui.theme.LocalTeleVaultColors
import java.io.File

@Composable
fun DisconnectedChannelBanner(
    channel: TelegramChannelConfig,
    onConnectChannel: () -> Unit,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    val isOffline = channel.connectionStatus == ChannelConnectionStatus.OFFLINE_UNVERIFIED
    val isMissingOrDenied = channel.connectionStatus == ChannelConnectionStatus.MISSING_OR_DELETED ||
        channel.connectionStatus == ChannelConnectionStatus.PERMISSION_DENIED
    val bgColor = if (isMissingOrDenied) ext.roseBg else ext.amberBg
    val borderColor = if (isMissingOrDenied) ext.roseBorder else ext.amberBorder
    val accentColor = if (isMissingOrDenied) ext.roseText else ext.amberText

    val headline = when {
        isOffline -> "Telegram Connection Offline"
        else -> "No Telegram Channel Connected"
    }
    val detail = when {
        !channel.statusMessage.isNullOrBlank() -> channel.statusMessage
        channel.connectionStatus == ChannelConnectionStatus.MISSING_OR_DELETED ->
            "Your previous Telegram channel was deleted or is no longer accessible. Connect or create a channel to access cloud storage; your local phone files remain safe."
        channel.connectionStatus == ChannelConnectionStatus.PERMISSION_DENIED ->
            "Telegram denied access or write permission for your bound channel. Reconnect or select another private channel."
        channel.isSignedIn ->
            "Signed in as ${channel.phone}. Connect an existing private channel or create a new one to view and back up cloud files."
        else ->
            "Sign in with Telegram and connect a private channel to sync, search, and back up files."
    }

    Surface(
        modifier = modifier
            .fillMaxWidth()
            .testTag("disconnected_channel_banner"),
        shape = MaterialTheme.shapes.large,
        color = bgColor,
        border = BorderStroke(1.dp, borderColor)
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = Icons.Outlined.CloudOff,
                    contentDescription = null,
                    tint = accentColor
                )
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = headline,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = accentColor
                    )
                    Text(
                        text = detail,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
            }
            if (!isOffline) {
                Button(
                    onClick = onConnectChannel,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .testTag("disconnected_banner_connect_button")
                ) {
                    Text(
                        text = if (channel.isSignedIn) "Connect or Create Channel" else "Sign In & Connect Channel",
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }
    }
}

@Composable
fun StorageChannelCard(
    channel: TelegramChannelConfig,
    syncing: Boolean,
    onSync: () -> Unit,
    onConfigure: () -> Unit,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    val isOffline = channel.connectionStatus == ChannelConnectionStatus.OFFLINE_UNVERIFIED
    val isBroken = channel.connectionStatus == ChannelConnectionStatus.MISSING_OR_DELETED ||
        channel.connectionStatus == ChannelConnectionStatus.PERMISSION_DENIED
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, if (isBroken) ext.roseBorder else ext.cardBorder),
        tonalElevation = 1.dp
    ) {
        Row(
            modifier = Modifier.padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .clip(MaterialTheme.shapes.medium)
                    .background(
                        when {
                            isBroken -> ext.roseBg
                            channel.isConnected -> ext.skyBadgeBg
                            else -> ext.amberBg
                        }
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = if (channel.isConnected) Icons.Outlined.CloudDone else Icons.Outlined.CloudOff,
                    contentDescription = null,
                    tint = when {
                        isBroken -> ext.roseText
                        channel.isConnected -> ext.skyAccentText
                        else -> ext.amberText
                    }
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = when {
                        channel.isConnected && isOffline -> "${channel.channelTitle.ifBlank { "Private Channel" }} (Offline)"
                        channel.isConnected -> channel.channelTitle.ifBlank { "My Cloud Storage" }
                        else -> "No Telegram Channel Connected"
                    },
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = when {
                        isOffline -> "Offline — showing last verified vault state. Tap sync to re-check."
                        channel.isConnected -> "Private Channel · ${channel.phone}"
                        !channel.statusMessage.isNullOrBlank() -> channel.statusMessage
                        channel.isSignedIn -> "Connect an existing private channel or create a new one"
                        else -> "Sign in with your Telegram phone to connect a cloud channel"
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = if (isBroken) ext.roseText else ext.mutedText,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(Modifier.width(8.dp))
            if (channel.isConnected) {
                IconButton(
                    onClick = onSync,
                    enabled = !syncing,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("sync_channel_button")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Refresh,
                        contentDescription = "Sync private channel",
                        tint = MaterialTheme.colorScheme.primary
                    )
                }
            } else {
                OutlinedButton(
                    onClick = onConfigure,
                    modifier = Modifier
                        .heightIn(min = 48.dp)
                        .testTag("configure_channel_button")
                ) {
                    Text(if (channel.isSignedIn) "Connect" else "Sign In", maxLines = 1, softWrap = false)
                }
            }
        }
    }
}

@Composable
fun ChannelStorageSummaryCard(
    channel: TelegramChannelConfig,
    files: List<VaultFileEntity>,
    cacheSummary: CacheSummary,
    onManageStorage: () -> Unit,
    totalFileCount: Int = files.size,
    categoryBytes: Map<MediaCategory, Long> = emptyMap(),
    syncing: Boolean = false,
    onLoadOlderHistory: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    val useSqlAggregates = categoryBytes.isNotEmpty()
    val totalIndexedBytes = if (useSqlAggregates) categoryBytes.values.sum() else files.sumOf { it.fileSize }
    val imageBytes = if (useSqlAggregates) {
        categoryBytes[MediaCategory.IMAGE] ?: 0L
    } else {
        files.filter { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.IMAGE }
            .sumOf { it.fileSize }
    }
    val videoBytes = if (useSqlAggregates) {
        categoryBytes[MediaCategory.VIDEO] ?: 0L
    } else {
        files.filter { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.VIDEO }
            .sumOf { it.fileSize }
    }
    val docAndPdfBytes = if (useSqlAggregates) {
        (categoryBytes[MediaCategory.PDF] ?: 0L) + (categoryBytes[MediaCategory.DOCUMENT] ?: 0L)
    } else {
        files.filter {
            val cat = VaultFormatters.classifyMimeType(it.mimeType, it.fileName)
            cat == MediaCategory.DOCUMENT || cat == MediaCategory.PDF
        }.sumOf { it.fileSize }
    }
    val audioBytes = if (useSqlAggregates) {
        categoryBytes[MediaCategory.AUDIO] ?: 0L
    } else {
        files.filter { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.AUDIO }
            .sumOf { it.fileSize }
    }
    val otherBytes = if (useSqlAggregates) {
        categoryBytes[MediaCategory.OTHER] ?: 0L
    } else {
        files.filter { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.OTHER }
            .sumOf { it.fileSize }
    }

    val perFileLimitLabel = if (channel.isPremium) "4 GB / file (Premium)" else "2 GB / file (Standard)"

    Surface(
        modifier = modifier
            .fillMaxWidth()
            .testTag("channel_storage_summary_card"),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, ext.cardBorder),
        tonalElevation = 1.dp
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Channel Storage Usage",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = if (channel.isConnected) {
                            "${channel.channelTitle.ifBlank { "Private Channel" }} · $totalFileCount object(s)"
                        } else {
                            "Local vault · $totalFileCount object(s)"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = ext.mutedText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = ext.skyBadgeBg,
                    border = BorderStroke(1.dp, ext.skyBadgeBorder)
                ) {
                    Text(
                        text = "∞ Unlimited",
                        style = MaterialTheme.typography.labelMedium,
                        color = ext.skyAccentText,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                    )
                }
            }

            Spacer(Modifier.height(12.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Bottom
            ) {
                Text(
                    text = VaultFormatters.formatBytes(totalIndexedBytes),
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                    text = "of Unlimited · $perFileLimitLabel",
                    style = MaterialTheme.typography.bodySmall,
                    color = ext.mutedText
                )
            }

            Spacer(Modifier.height(10.dp))

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(10.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(ext.subtleSurface)
            ) {
                if (totalIndexedBytes > 0L) {
                    Row(modifier = Modifier.fillMaxSize()) {
                        val safeTotal = totalIndexedBytes.toFloat()
                        if (imageBytes > 0L) {
                            Box(
                                modifier = Modifier
                                    .weight((imageBytes / safeTotal).coerceAtLeast(0.02f))
                                    .fillMaxHeight()
                                    .background(MaterialTheme.colorScheme.primary)
                            )
                        }
                        if (videoBytes > 0L) {
                            Box(
                                modifier = Modifier
                                    .weight((videoBytes / safeTotal).coerceAtLeast(0.02f))
                                    .fillMaxHeight()
                                    .background(ext.skyAccentText)
                            )
                        }
                        if (docAndPdfBytes > 0L) {
                            Box(
                                modifier = Modifier
                                    .weight((docAndPdfBytes / safeTotal).coerceAtLeast(0.02f))
                                    .fillMaxHeight()
                                    .background(ext.amberText)
                            )
                        }
                        if (audioBytes > 0L) {
                            Box(
                                modifier = Modifier
                                    .weight((audioBytes / safeTotal).coerceAtLeast(0.02f))
                                    .fillMaxHeight()
                                    .background(MaterialTheme.colorScheme.tertiary)
                            )
                        }
                        if (otherBytes > 0L) {
                            Box(
                                modifier = Modifier
                                    .weight((otherBytes / safeTotal).coerceAtLeast(0.02f))
                                    .fillMaxHeight()
                                    .background(ext.mutedText)
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.height(10.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "Photos ${VaultFormatters.formatBytes(imageBytes)} · Video ${VaultFormatters.formatBytes(videoBytes)} · Docs ${VaultFormatters.formatBytes(docAndPdfBytes)}",
                    style = MaterialTheme.typography.bodySmall,
                    color = ext.mutedText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = "Cache ${VaultFormatters.formatBytes(cacheSummary.totalBytes)}",
                    style = MaterialTheme.typography.labelSmall,
                    color = ext.mutedText
                )
            }

            Spacer(Modifier.height(4.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End
            ) {
                if (channel.isConnected && !channel.channelHistoryExhausted) {
                    TextButton(
                        onClick = onLoadOlderHistory,
                        enabled = !syncing,
                        modifier = Modifier.testTag("load_older_history_button")
                    ) {
                        Text("Load Older Cloud History", maxLines = 1, softWrap = false)
                    }
                    Spacer(Modifier.width(6.dp))
                }
                TextButton(
                    onClick = onManageStorage,
                    modifier = Modifier.testTag("manage_channel_storage_button")
                ) {
                    Text("Manage Files", maxLines = 1, softWrap = false)
                }
            }
        }
    }
}

@Composable
fun FolderRowCard(
    folder: VaultFolderEntity,
    fileCount: Int,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .testTag("folder_card_${folder.id}"),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, ext.cardBorder)
    ) {
        Row(
            modifier = Modifier
                .padding(horizontal = 14.dp, vertical = 12.dp)
                .heightIn(min = 48.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(MaterialTheme.shapes.medium)
                    .background(ext.skyBadgeBg),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Outlined.Folder,
                    contentDescription = null,
                    tint = ext.skyAccentText
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = folder.name,
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "$fileCount file(s)",
                    style = MaterialTheme.typography.bodySmall,
                    color = ext.mutedText
                )
            }
            Icon(
                imageVector = Icons.Outlined.ChevronRight,
                contentDescription = null,
                tint = ext.mutedText
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun FileListRow(
    file: VaultFileEntity,
    thumbnailPath: String? = null,
    dateSource: DateGroupingSource = DateGroupingSource.PHOTO_DATE,
    selectable: Boolean = false,
    selected: Boolean = false,
    onToggleSelect: () -> Unit = {},
    onLongClick: (() -> Unit)? = null,
    onClick: () -> Unit,
    onMore: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    val category = VaultFormatters.classifyMimeType(file.mimeType, file.fileName)
    val icon = when (category) {
        MediaCategory.IMAGE -> Icons.Outlined.Image
        MediaCategory.VIDEO -> Icons.Outlined.VideoFile
        MediaCategory.AUDIO -> Icons.Outlined.AudioFile
        else -> Icons.Outlined.Description
    }
    val iconTint = when (category) {
        MediaCategory.IMAGE, MediaCategory.VIDEO -> MaterialTheme.colorScheme.primary
        MediaCategory.AUDIO -> MaterialTheme.colorScheme.tertiary
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }

    Row(
        modifier = modifier
            .fillMaxWidth()
            .then(
                if (selected) Modifier.background(ext.selectedSurfaceBg) else Modifier
            )
            .combinedClickable(
                onClick = onClick,
                onLongClick = onLongClick
            )
            .padding(horizontal = 14.dp, vertical = 10.dp)
            .heightIn(min = 52.dp)
            .testTag("file_row_${file.id}"),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (selectable) {
            IconButton(
                onClick = onToggleSelect,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("select_file_${file.id}")
            ) {
                Icon(
                    imageVector = if (selected) Icons.Outlined.CheckBox else Icons.Outlined.CheckBoxOutlineBlank,
                    contentDescription = if (selected) "Deselect ${file.fileName}" else "Select ${file.fileName}",
                    tint = if (selected) ext.selectedBorder else ext.mutedText
                )
            }
        }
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
            modifier = Modifier
                .size(42.dp)
                .clip(MaterialTheme.shapes.medium)
                .background(ext.subtleSurface),
            contentAlignment = Alignment.Center
        ) {
            if (hasThumbnail) {
                AsyncImage(
                    model = ImageRequest.Builder(context)
                        .data(File(previewPath.orEmpty()))
                        .size(160)
                        .crossfade(150)
                        .build(),
                    contentDescription = file.fileName,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
                if (category == MediaCategory.VIDEO) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.25f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Box(
                            modifier = Modifier
                                .size(18.dp)
                                .clip(CircleShape)
                                .background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.65f)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Filled.PlayArrow,
                                contentDescription = "Video",
                                tint = androidx.compose.ui.graphics.Color.White,
                                modifier = Modifier.size(12.dp)
                            )
                        }
                    }
                }
            } else {
                Icon(imageVector = icon, contentDescription = null, tint = iconTint)
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Text(
                    text = file.fileName,
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false)
                )
                if (file.syncState == "UPDATED") {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = ext.skyBadgeBg,
                        border = BorderStroke(1.dp, ext.skyBadgeBorder)
                    ) {
                        Text(
                            text = "Updated",
                            style = MaterialTheme.typography.labelSmall,
                            color = ext.skyAccentText,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                        )
                    }
                }
            }
            val displayTs = resolveFileDisplayTimestamp(file, dateSource)
            val dateLabel = VaultFormatters.formatShortDate(displayTs)
            val msgTag = file.telegramMessageId?.let { " · #$it" } ?: " · Local"
            val holdTag = if (file.temporaryHold) " · Hold" else ""
            Text(
                text = "${VaultFormatters.formatBytes(file.fileSize)} · $dateLabel$msgTag$holdTag",
                style = MaterialTheme.typography.bodySmall,
                color = ext.mutedText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        if (file.temporaryHold) {
            Icon(
                imageVector = Icons.Outlined.Lock,
                contentDescription = "Temporary Hold active",
                tint = ext.amberText,
                modifier = Modifier.size(16.dp)
            )
            Spacer(Modifier.width(6.dp))
        }
        if (!selectable && onMore != null) {
            IconButton(
                onClick = onMore,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .testTag("file_more_${file.id}")
            ) {
                Icon(
                    imageVector = androidx.compose.material.icons.Icons.Outlined.MoreVert,
                    contentDescription = "More actions for ${file.fileName}",
                    tint = ext.mutedText
                )
            }
        } else {
            Icon(
                imageVector = Icons.Outlined.ChevronRight,
                contentDescription = null,
                tint = ext.mutedText
            )
        }
    }
}

@Composable
fun VaultEmptyState(
    title: String,
    description: String,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, ext.cardBorder)
    ) {
        Column(
            modifier = Modifier.padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Image(
                painter = painterResource(id = R.drawable.img_empty_vault),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(120.dp)
                    .clip(RoundedCornerShape(20.dp))
            )
            Spacer(Modifier.height(14.dp))
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                textAlign = TextAlign.Center
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = description,
                style = MaterialTheme.typography.bodyMedium,
                color = ext.mutedText,
                textAlign = TextAlign.Center
            )
            if (actionLabel != null && onAction != null) {
                Spacer(Modifier.height(16.dp))
                Button(
                    onClick = onAction,
                    modifier = Modifier
                        .heightIn(min = 48.dp)
                        .testTag("empty_state_action_button")
                ) {
                    Text(actionLabel)
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UploadSourceBottomSheet(
    onPickPhotosAndVideos: () -> Unit,
    onPickAudio: () -> Unit,
    onPickDocuments: () -> Unit,
    onDismiss: () -> Unit
) {
    val ext = LocalTeleVaultColors.current
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 8.dp)
        ) {
            Text(
                text = "Upload to Private Channel",
                style = MaterialTheme.typography.headlineSmall,
                color = MaterialTheme.colorScheme.onSurface
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Uses Android's privacy-safe Photo Picker & Storage Access Framework with full quality preserved.",
                style = MaterialTheme.typography.bodySmall,
                color = ext.mutedText
            )
            Spacer(Modifier.height(16.dp))

            Card(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        onDismiss()
                        onPickPhotosAndVideos()
                    }
                    .testTag("pick_media_option"),
                colors = CardDefaults.cardColors(containerColor = ext.skyBadgeBg),
                border = BorderStroke(1.dp, ext.skyBadgeBorder)
            ) {
                Row(
                    modifier = Modifier.padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Outlined.PhotoLibrary,
                        contentDescription = null,
                        tint = ext.skyAccentText
                    )
                    Spacer(Modifier.width(14.dp))
                    Column {
                        Text(
                            text = "Photos & Videos",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = "Select original images or videos via Photo Picker",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                }
            }

            Spacer(Modifier.height(10.dp))

            Card(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        onDismiss()
                        onPickAudio()
                    }
                    .testTag("pick_audio_option"),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, ext.cardBorder)
            ) {
                Row(
                    modifier = Modifier.padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Outlined.LibraryMusic,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.tertiary
                    )
                    Spacer(Modifier.width(14.dp))
                    Column {
                        Text(
                            text = "Audio & Music",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = "Select MP3, M4A, WAV, FLAC, or voice recordings",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                }
            }

            Spacer(Modifier.height(10.dp))

            Card(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        onDismiss()
                        onPickDocuments()
                    }
                    .testTag("pick_documents_option"),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, ext.cardBorder)
            ) {
                Row(
                    modifier = Modifier.padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Outlined.UploadFile,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Spacer(Modifier.width(14.dp))
                    Column {
                        Text(
                            text = "Documents & Other Files",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = "Pick PDFs, Office docs, text, code, ZIPs, or any file",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
fun FolderPickerDialog(
    title: String,
    folders: List<VaultFolderEntity>,
    excludeFolderId: String? = null,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val options = folders.filter { it.id != excludeFolderId }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            LazyColumn(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 320.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(options, key = { it.id }) { folder ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(MaterialTheme.shapes.medium)
                            .clickable { onSelect(folder.id) }
                            .padding(horizontal = 10.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Folder,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary
                        )
                        Spacer(Modifier.width(12.dp))
                        Text(
                            text = folder.name,
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        }
    )
}
