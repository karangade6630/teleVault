package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material.icons.outlined.VideoFile
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.data.local.VaultFileEntity
import com.example.data.model.MediaCategory
import com.example.data.model.TransferStatus
import com.example.data.model.VaultFormatters
import com.example.ui.components.ChannelStorageSummaryCard
import com.example.ui.components.DisconnectedChannelBanner
import com.example.ui.components.FileListRow
import com.example.ui.components.StorageChannelCard
import com.example.ui.components.VaultEmptyState
import com.example.ui.theme.LocalTeleVaultColors
import com.example.ui.viewmodel.VaultUiState

@Composable
fun DashboardScreen(
    state: VaultUiState,
    onUploadClick: () -> Unit,
    onConfigureChannel: () -> Unit,
    onSyncChannel: () -> Unit,
    onLoadOlderHistory: () -> Unit = {},
    onOpenCategory: (MediaCategory) -> Unit,
    onOpenFilesTab: () -> Unit,
    onOpenUploadsTab: () -> Unit,
    onOpenFile: (VaultFileEntity) -> Unit,
    onMoreFile: (VaultFileEntity) -> Unit = {},
    onPrefetchThumbnails: (List<VaultFileEntity>) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val recentFiles = state.files.take(6)
    LaunchedEffect(recentFiles, state.channelConfig.isConnected) {
        if (state.channelConfig.isConnected && recentFiles.isNotEmpty()) {
            onPrefetchThumbnails(recentFiles)
        }
    }
    val ext = LocalTeleVaultColors.current
    val totalCount = maxOf(state.totalActiveFiles, state.files.size)
    val totalBytes = if (state.categoryBytes.isNotEmpty()) {
        state.categoryBytes.values.sum()
    } else {
        state.files.sumOf { it.fileSize }
    }
    val imageCount = state.categoryCounts[MediaCategory.IMAGE]
        ?: state.files.count { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.IMAGE }
    val videoCount = state.categoryCounts[MediaCategory.VIDEO]
        ?: state.files.count { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.VIDEO }
    val pdfCount = state.categoryCounts[MediaCategory.PDF]
        ?: state.files.count { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.PDF }
    val docCount = state.categoryCounts[MediaCategory.DOCUMENT]
        ?: state.files.count { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.DOCUMENT }
    val audioCount = state.categoryCounts[MediaCategory.AUDIO]
        ?: state.files.count { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.AUDIO }
    val otherCount = state.categoryCounts[MediaCategory.OTHER]
        ?: state.files.count { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.OTHER }

    val activeTransfers = state.transfers.filter {
        it.status == TransferStatus.ACTIVE || it.status == TransferStatus.QUEUED
    }

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .widthIn(max = 760.dp),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "TeleVault Cloud",
                            style = MaterialTheme.typography.headlineMedium,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                        Text(
                            text = "$totalCount files · ${VaultFormatters.formatBytes(totalBytes)} indexed",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                    Spacer(Modifier.width(12.dp))
                    Button(
                        onClick = onUploadClick,
                        modifier = Modifier
                            .heightIn(min = 48.dp)
                            .testTag("dashboard_upload_button")
                    ) {
                        Icon(Icons.Outlined.Upload, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text("Upload", maxLines = 1, softWrap = false)
                    }
                }
            }

            item {
                StorageChannelCard(
                    channel = state.channelConfig,
                    syncing = state.syncing,
                    onSync = onSyncChannel,
                    onConfigure = onConfigureChannel
                )
            }

            if (!state.channelConfig.isConnected) {
                item {
                    DisconnectedChannelBanner(
                        channel = state.channelConfig,
                        onConnectChannel = onConfigureChannel
                    )
                }
            }

            item {
                ChannelStorageSummaryCard(
                    channel = state.channelConfig,
                    files = state.files,
                    cacheSummary = state.cacheSummary,
                    onManageStorage = onOpenFilesTab,
                    totalFileCount = totalCount,
                    categoryBytes = state.categoryBytes,
                    syncing = state.syncing,
                    onLoadOlderHistory = onLoadOlderHistory
                )
            }

            if (activeTransfers.isNotEmpty()) {
                item {
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(onClick = onOpenUploadsTab)
                            .testTag("active_transfers_banner"),
                        shape = MaterialTheme.shapes.large,
                        color = ext.skyBadgeBg,
                        border = BorderStroke(1.dp, ext.skyBadgeBorder)
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Text(
                                text = "${activeTransfers.size} active upload(s) running",
                                style = MaterialTheme.typography.titleSmall,
                                color = ext.skyAccentText
                            )
                            Text(
                                text = activeTransfers.first().fileName,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                        }
                    }
                }
            }

            item {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        CategoryTile(
                            label = "Photos",
                            count = imageCount,
                            icon = Icons.Outlined.Image,
                            tint = MaterialTheme.colorScheme.primary,
                            onClick = { onOpenCategory(MediaCategory.IMAGE) },
                            modifier = Modifier
                                .weight(1f)
                                .testTag("category_images_card")
                        )
                        CategoryTile(
                            label = "Videos",
                            count = videoCount,
                            icon = Icons.Outlined.VideoFile,
                            tint = MaterialTheme.colorScheme.primary,
                            onClick = { onOpenCategory(MediaCategory.VIDEO) },
                            modifier = Modifier
                                .weight(1f)
                                .testTag("category_videos_card")
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        CategoryTile(
                            label = "PDFs",
                            count = pdfCount,
                            icon = Icons.Outlined.PictureAsPdf,
                            tint = MaterialTheme.colorScheme.secondary,
                            onClick = { onOpenCategory(MediaCategory.PDF) },
                            modifier = Modifier
                                .weight(1f)
                                .testTag("category_pdfs_card")
                        )
                        CategoryTile(
                            label = "Docs",
                            count = docCount,
                            icon = Icons.Outlined.Description,
                            tint = MaterialTheme.colorScheme.secondary,
                            onClick = { onOpenCategory(MediaCategory.DOCUMENT) },
                            modifier = Modifier
                                .weight(1f)
                                .testTag("category_docs_card")
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        CategoryTile(
                            label = "Audio",
                            count = audioCount,
                            icon = Icons.Outlined.AudioFile,
                            tint = MaterialTheme.colorScheme.tertiary,
                            onClick = { onOpenCategory(MediaCategory.AUDIO) },
                            modifier = Modifier
                                .weight(1f)
                                .testTag("category_audio_card")
                        )
                        CategoryTile(
                            label = "Other",
                            count = otherCount,
                            icon = Icons.Outlined.InsertDriveFile,
                            tint = ext.mutedText,
                            onClick = { onOpenCategory(MediaCategory.OTHER) },
                            modifier = Modifier
                                .weight(1f)
                                .testTag("category_other_card")
                        )
                    }
                }
            }

            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Recent Files",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    TextButton(
                        onClick = onOpenFilesTab,
                        modifier = Modifier.testTag("browse_folders_button")
                    ) {
                        Text("Browse Folders")
                    }
                }
            }

            if (totalCount == 0 && state.files.isEmpty()) {
                item {
                    if (!state.channelConfig.isConnected) {
                        VaultEmptyState(
                            title = "No Telegram Channel Connected",
                            description = "Connect or create a Telegram channel to view synced cloud files. Local phone files remain untouched.",
                            actionLabel = "Connect Channel",
                            onAction = onConfigureChannel
                        )
                    } else {
                        VaultEmptyState(
                            title = "Your Cloud Vault is Empty",
                            description = "Pick photos, videos, or documents to store locally and optionally upload straight to your private Telegram channel.",
                            actionLabel = "Upload First File",
                            onAction = onUploadClick
                        )
                    }
                }
            } else {
                item {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.large,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, ext.cardBorder)
                    ) {
                        Column {
                            val recent = state.files.take(6)
                            recent.forEachIndexed { idx, file ->
                                FileListRow(
                                    file = file,
                                    thumbnailPath = state.thumbnailPaths[file.id],
                                    dateSource = state.dateGroupingSource,
                                    onClick = { onOpenFile(file) },
                                    onMore = { onMoreFile(file) }
                                )
                                if (idx < recent.lastIndex) {
                                    HorizontalDivider(color = ext.cardBorder)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CategoryTile(
    label: String,
    count: Int,
    icon: ImageVector,
    tint: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    Surface(
        modifier = modifier.clickable(onClick = onClick),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, ext.cardBorder)
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Icon(imageVector = icon, contentDescription = null, tint = tint)
            Spacer(Modifier.height(10.dp))
            Text(
                text = count.toString(),
                style = MaterialTheme.typography.headlineMedium,
                color = MaterialTheme.colorScheme.onSurface
            )
            Text(
                text = label,
                style = MaterialTheme.typography.bodySmall,
                color = ext.mutedText
            )
        }
    }
}
