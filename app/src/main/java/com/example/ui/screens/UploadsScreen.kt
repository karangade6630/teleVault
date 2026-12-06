package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.FolderSpecial
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.model.MediaCategory
import com.example.data.model.SortOption
import com.example.data.model.TransferStatus
import com.example.data.model.VaultFormatters
import com.example.ui.components.DisconnectedChannelBanner
import com.example.ui.components.LazyListPaginationEffect
import com.example.ui.components.LiveBackupStatusCard
import com.example.ui.components.PagedListFooter
import com.example.ui.components.VaultEmptyState
import com.example.ui.components.VaultFilterSortHeader
import com.example.ui.theme.LocalTeleVaultColors
import com.example.ui.viewmodel.VaultUiState
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UploadsScreen(
    state: VaultUiState,
    onUploadClick: () -> Unit,
    onOpenBackupScanner: () -> Unit,
    onConfigureChannel: () -> Unit = {},
    onRetryFailedBackup: () -> Unit = {},
    onClearFailedBackup: () -> Unit = {},
    onCancelBackup: () -> Unit = {},
    onCancelManualUploads: () -> Unit = {},
    onRetryManualUploads: () -> Unit = {},
    onSearchQueryChange: (String) -> Unit = {},
    onStatusFilterChange: (TransferStatus?) -> Unit = {},
    onSortChange: (SortOption) -> Unit = {},
    onLoadNextPage: () -> Unit = {},
    onRetryPage: () -> Unit = {},
    onDismissTransfer: (String) -> Unit,
    onClearFinished: () -> Unit,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    val transfers = state.pagedTransfers.items
    val hasFinished = state.hasFinishedTransfers || transfers.any {
        it.status == TransferStatus.COMPLETED || it.status == TransferStatus.CANCELLED
    } || state.transfers.any {
        it.status == TransferStatus.COMPLETED || it.status == TransferStatus.CANCELLED
    }

    val listState = rememberLazyListState()
    LazyListPaginationEffect(
        listState = listState,
        state = state.pagedTransfers,
        prefetchThreshold = 5,
        onLoadMore = onLoadNextPage
    )

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            state = listState,
            modifier = Modifier
                .fillMaxSize()
                .widthIn(max = 760.dp)
                .imePadding(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Column {
                        Text(
                            text = "Upload Manager",
                            style = MaterialTheme.typography.headlineMedium,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                        Text(
                            text = if (state.channelConfig.isConnected) {
                                "Syncing uploads directly to ${state.channelConfig.channelTitle}"
                            } else {
                                "No Telegram channel connected · Uploads wait until a channel connects"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = onOpenBackupScanner,
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .testTag("uploads_backup_scanner_button")
                        ) {
                            Icon(Icons.Outlined.FolderSpecial, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Backup", maxLines = 1, softWrap = false)
                        }
                        Button(
                            onClick = onUploadClick,
                            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .testTag("uploads_queue_button")
                        ) {
                            Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Queue", maxLines = 1, softWrap = false)
                        }
                    }
                }
            }

            if (!state.channelConfig.isConnected) {
                item {
                    DisconnectedChannelBanner(
                        channel = state.channelConfig,
                        onConnectChannel = onConfigureChannel
                    )
                }
            }

            val batch = state.uploadBatchSummary
            if (batch.totalCount > 0 && (batch.active || batch.pausedReason != null || batch.failedCount > 0)) {
                item {
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("manual_upload_batch_card"),
                        shape = MaterialTheme.shapes.large,
                        color = if (batch.failedCount > 0 && !batch.active) {
                            MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.35f)
                        } else {
                            ext.skyBadgeBg
                        },
                        border = BorderStroke(
                            1.dp,
                            if (batch.failedCount > 0 && !batch.active) {
                                MaterialTheme.colorScheme.error.copy(alpha = 0.4f)
                            } else {
                                ext.skyBadgeBorder
                            }
                        )
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = if (batch.active) {
                                            "Manual Upload Batch (${batch.completedCount + batch.updatedCount}/${batch.totalCount})"
                                        } else {
                                            "Upload Batch Summary (${batch.completedCount}/${batch.totalCount})"
                                        },
                                        style = MaterialTheme.typography.titleSmall,
                                        color = MaterialTheme.colorScheme.onSurface
                                    )
                                    val detail = batch.currentFileName?.takeIf { batch.active }
                                        ?: batch.pausedReason
                                        ?: "${batch.failedCount} failed"
                                    Text(
                                        text = detail,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = ext.mutedText,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    if (batch.active) {
                                        OutlinedButton(
                                            onClick = onCancelManualUploads,
                                            modifier = Modifier
                                                .heightIn(min = 48.dp)
                                                .testTag("uploads_cancel_batch_button")
                                        ) {
                                            Text("Cancel", maxLines = 1, softWrap = false)
                                        }
                                    } else if (batch.failedCount > 0) {
                                        Button(
                                            onClick = onRetryManualUploads,
                                            modifier = Modifier
                                                .heightIn(min = 48.dp)
                                                .testTag("uploads_retry_batch_button")
                                        ) {
                                            Text("Retry", maxLines = 1, softWrap = false)
                                        }
                                    }
                                }
                            }
                            if (batch.active) {
                                Spacer(Modifier.height(8.dp))
                                LinearProgressIndicator(
                                    progress = { batch.overallProgress.coerceIn(0f, 1f) },
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }
                        }
                    }
                }
            }

            if (state.liveBackupItems.isNotEmpty()) {
                item {
                    LiveBackupStatusCard(
                        items = state.liveBackupItems,
                        onRetryFailed = onRetryFailedBackup
                    )
                }
            }

            if (state.backupStatus.running || !state.backupStatus.message.isNullOrBlank() || state.backupConfig.lastFolderStats.isNotEmpty()) {
                item {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.large,
                        color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.25f),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.4f))
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "Phone Folder Backup",
                                    style = MaterialTheme.typography.titleSmall,
                                    color = MaterialTheme.colorScheme.primary
                                )
                                if (state.backupStatus.running) {
                                    TextButton(
                                        onClick = onCancelBackup,
                                        modifier = Modifier.minimumInteractiveComponentSize()
                                    ) {
                                        Text("Cancel", maxLines = 1, softWrap = false)
                                    }
                                }
                            }
                            state.backupStatus.message?.let { msg ->
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = msg,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                            }
                            if (state.backupStatus.running) {
                                Spacer(Modifier.height(8.dp))
                                if (state.backupStatus.total > 0) {
                                    LinearProgressIndicator(
                                        progress = {
                                            (state.backupStatus.completed.toFloat() / state.backupStatus.total.toFloat())
                                                .coerceIn(0f, 1f)
                                        },
                                        modifier = Modifier.fillMaxWidth()
                                    )
                                } else {
                                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                                }
                            }
                            if (state.backupConfig.lastFolderStats.isNotEmpty()) {
                                Spacer(Modifier.height(8.dp))
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    state.backupConfig.lastFolderStats.forEach { st ->
                                        Surface(
                                            shape = RoundedCornerShape(8.dp),
                                            color = MaterialTheme.colorScheme.surface,
                                            border = BorderStroke(1.dp, ext.cardBorder)
                                        ) {
                                            Column(modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp)) {
                                                Text(
                                                    text = buildString {
                                                        append("${st.folderName}: ${st.uploadedCount} up")
                                                        if (st.waitingCount > 0) append(" · ${st.waitingCount} waiting")
                                                        append(" · ${st.skippedCount} skip")
                                                        if (st.failedCount > 0) append(" · ${st.failedCount} fail")
                                                    },
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.onSurface
                                                )
                                                if (!st.lastError.isNullOrBlank()) {
                                                    Text(
                                                        text = st.lastError,
                                                        style = MaterialTheme.typography.bodySmall,
                                                        color = if (!st.hasPermission) ext.amberText else MaterialTheme.colorScheme.error,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (state.failedBackupItems.isNotEmpty()) {
                item {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.large,
                        color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.45f),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.error.copy(alpha = 0.4f))
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Text(
                                text = "${state.failedBackupItems.size} Failed Backup Item(s)",
                                style = MaterialTheme.typography.titleSmall,
                                color = MaterialTheme.colorScheme.onErrorContainer
                            )
                            Spacer(Modifier.height(4.dp))
                            state.failedBackupItems.take(2).forEach { failed ->
                                Text(
                                    text = "${failed.fileName} (${failed.folderName}): ${failed.errorReason}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onErrorContainer,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            if (state.failedBackupItems.size > 2) {
                                Text(
                                    text = "+${state.failedBackupItems.size - 2} more failed file(s)",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onErrorContainer
                                )
                            }
                            val hasPermissionRevoked = state.failedBackupItems.any {
                                it.errorCode == "PERMISSION_REVOKED"
                            }
                            Spacer(Modifier.height(10.dp))
                            FlowRow(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                if (hasPermissionRevoked) {
                                    OutlinedButton(
                                        onClick = onOpenBackupScanner,
                                        modifier = Modifier
                                            .heightIn(min = 48.dp)
                                            .testTag("uploads_regrant_scanner_button")
                                    ) {
                                        Text("Re-grant in Scanner", maxLines = 1, softWrap = false)
                                    }
                                }
                                TextButton(
                                    onClick = onClearFailedBackup,
                                    enabled = !state.retryingFailedBackup,
                                    modifier = Modifier
                                        .minimumInteractiveComponentSize()
                                        .testTag("uploads_clear_failed_button")
                                ) {
                                    Text("Clear")
                                }
                                Button(
                                    onClick = onRetryFailedBackup,
                                    enabled = !state.retryingFailedBackup && state.failedBackupItems.isNotEmpty(),
                                    modifier = Modifier
                                        .heightIn(min = 48.dp)
                                        .testTag("uploads_retry_failed_button")
                                ) {
                                    if (state.retryingFailedBackup) {
                                        CircularProgressIndicator(
                                            modifier = Modifier.size(18.dp),
                                            strokeWidth = 2.dp
                                        )
                                        Spacer(Modifier.width(6.dp))
                                        Text("Retrying...", maxLines = 1, softWrap = false)
                                    } else {
                                        Icon(Icons.Outlined.Refresh, contentDescription = null)
                                        Spacer(Modifier.width(6.dp))
                                        Text(
                                            "Retry Failed (${state.failedBackupItems.size})",
                                            maxLines = 1,
                                            softWrap = false
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            item {
                VaultFilterSortHeader(
                    query = state.transfersSearchQuery,
                    onQueryChange = onSearchQueryChange,
                    queryPlaceholder = "Filter transfer history...",
                    selectedCategory = MediaCategory.ALL,
                    onCategoryChange = {},
                    selectedSort = state.transfersSort,
                    onSortChange = onSortChange,
                    testTagPrefix = "uploads",
                    showCategoryChips = false,
                    hasActiveExtraFilters = state.transfersStatusFilter != null,
                    onResetFilters = {
                        onSearchQueryChange("")
                        onStatusFilterChange(null)
                        onSortChange(SortOption.NEWEST)
                    }
                )
            }

            item {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    FilterChip(
                        selected = state.transfersStatusFilter == null,
                        onClick = { onStatusFilterChange(null) },
                        label = { Text("All", maxLines = 1, softWrap = false) },
                        modifier = Modifier.testTag("uploads_status_all")
                    )
                    TransferStatus.entries.forEach { st ->
                        FilterChip(
                            selected = state.transfersStatusFilter == st,
                            onClick = { onStatusFilterChange(st) },
                            label = { Text(st.label, maxLines = 1, softWrap = false) },
                            modifier = Modifier.testTag("uploads_status_${st.name.lowercase(Locale.US)}")
                        )
                    }
                }
            }

            if (hasFinished) {
                item {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        TextButton(
                            onClick = onClearFinished,
                            modifier = Modifier.testTag("clear_finished_transfers")
                        ) {
                            Text("Clear Finished")
                        }
                    }
                }
            }

            when {
                state.pagedTransfers.isInitialLoading && transfers.isEmpty() -> {
                    item {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 32.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            CircularProgressIndicator()
                        }
                    }
                }
                transfers.isEmpty() -> {
                    item {
                        VaultEmptyState(
                            title = "No Active Transfers",
                            description = "Picked photos, videos, and documents appear here with live upload status.",
                            actionLabel = "Queue Files",
                            onAction = onUploadClick
                        )
                    }
                }
                else -> {
                    items(transfers, key = { it.id }) { tx ->
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = MaterialTheme.shapes.large,
                            color = MaterialTheme.colorScheme.surface,
                            border = BorderStroke(1.dp, ext.cardBorder)
                        ) {
                            Column(modifier = Modifier.padding(14.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = tx.fileName,
                                            style = MaterialTheme.typography.titleMedium,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text(
                                            text = "${VaultFormatters.formatBytes(tx.fileSize)} · ${tx.status.label}",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = ext.mutedText
                                        )
                                    }
                                    IconButton(
                                        onClick = { onDismissTransfer(tx.id) },
                                        modifier = Modifier.minimumInteractiveComponentSize()
                                    ) {
                                        Icon(Icons.Outlined.Close, contentDescription = "Dismiss transfer")
                                    }
                                }
                                if (tx.status == TransferStatus.ACTIVE) {
                                    Spacer(Modifier.height(8.dp))
                                    LinearProgressIndicator(
                                        progress = { tx.progress.coerceIn(0f, 1f) },
                                        modifier = Modifier.fillMaxWidth()
                                    )
                                }
                                if (!tx.errorMessage.isNullOrBlank()) {
                                    Spacer(Modifier.height(6.dp))
                                    Text(
                                        text = tx.errorMessage,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.error
                                    )
                                }
                            }
                        }
                    }
                    item {
                        PagedListFooter(
                            state = state.pagedTransfers,
                            onRetry = onRetryPage,
                            itemLabel = "transfers"
                        )
                    }
                }
            }
        }
    }
}
