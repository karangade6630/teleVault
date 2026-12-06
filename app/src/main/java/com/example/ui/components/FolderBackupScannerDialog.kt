package com.example.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.BatterySaver
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderSpecial
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.Wifi
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.data.local.ScannedPhoneFileEntity
import com.example.data.model.BackupFolderSource
import com.example.data.model.FailedBackupItem
import com.example.data.model.FolderBackupConfig
import com.example.data.model.FolderBackupStatus
import com.example.data.model.FolderScanState
import com.example.data.model.MediaCategory
import com.example.data.model.PagedListState
import com.example.data.model.SortOption
import com.example.data.model.VaultFormatters
import com.example.ui.theme.LocalTeleVaultColors
import com.example.ui.theme.PureWhite
import com.example.ui.theme.Sky800
import com.example.ui.viewmodel.PendingSafFolderDraft
import java.util.Locale

private val filterCategoriesOrder = listOf(
    MediaCategory.IMAGE,
    MediaCategory.VIDEO,
    MediaCategory.PDF,
    MediaCategory.DOCUMENT,
    MediaCategory.AUDIO,
    MediaCategory.OTHER
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FolderBackupScannerDialog(
    config: FolderBackupConfig,
    status: FolderBackupStatus,
    failedItems: List<FailedBackupItem> = emptyList(),
    retryingFailed: Boolean = false,
    blockedSafWarning: String? = null,
    isChannelConnected: Boolean,
    channelTitle: String,
    scannedPreviewFolderUri: String? = null,
    pagedScannedFiles: PagedListState<ScannedPhoneFileEntity> = PagedListState(),
    scannedCategoryFilter: MediaCategory = MediaCategory.ALL,
    scannedSearchQuery: String = "",
    scannedSort: SortOption = SortOption.NEWEST,
    onDismiss: () -> Unit,
    onDismissBlockedWarning: () -> Unit = {},
    onRescan: () -> Unit,
    onAddFolderClick: () -> Unit,
    onCreateAppBackupFolder: () -> Unit = {},
    onPickFilesDirectlyClick: () -> Unit = {},
    onRegrantFolderClick: (String) -> Unit = { _ -> },
    onToggleFolder: (String) -> Unit,
    onRemoveFolder: (String) -> Unit,
    onToggleFolderFilter: (String, MediaCategory) -> Unit = { _, _ -> },
    onSetAllFolderFilters: (String, Boolean) -> Unit = { _, _ -> },
    onOpenScannedPreview: (String) -> Unit = {},
    onCloseScannedPreview: () -> Unit = {},
    onScannedCategoryChange: (MediaCategory) -> Unit = {},
    onScannedSearchChange: (String) -> Unit = {},
    onScannedSortChange: (SortOption) -> Unit = {},
    onLoadNextScannedPage: () -> Unit = {},
    onRetryScannedPage: () -> Unit = {},
    onUpdateToggles: (
        includePhotos: Boolean,
        includeVideos: Boolean,
        includePdfs: Boolean,
        includeDocuments: Boolean,
        includeAudio: Boolean,
        includeOther: Boolean,
        wifiOnly: Boolean
    ) -> Unit,
    onUpdateBackgroundPreferences: (
        backgroundSyncEnabled: Boolean,
        syncIntervalHours: Int,
        pauseOnLowBattery: Boolean
    ) -> Unit,
    onRetryFailed: () -> Unit = {},
    onClearFailed: () -> Unit = {},
    onCancelBackup: () -> Unit,
    onStartBackup: () -> Unit
) {
    val ext = LocalTeleVaultColors.current
    val selectedFolders = config.folders.filter { it.selected }
    val selectedMatchCount = selectedFolders.sumOf { it.matchingCount }
    val statsByUri = config.lastFolderStats.associateBy { it.folderUriString }
    var expandedFolders by remember {
        mutableStateOf(config.folders.filter { it.selected }.map { it.uriString }.toSet())
    }
    var previousSelectedUris by remember {
        mutableStateOf(config.folders.filter { it.selected }.map { it.uriString }.toSet())
    }
    LaunchedEffect(config.folders) {
        val currentSelectedUris = config.folders.filter { it.selected }.map { it.uriString }.toSet()
        val newlySelected = currentSelectedUris - previousSelectedUris
        val deselected = previousSelectedUris - currentSelectedUris
        if (newlySelected.isNotEmpty() || deselected.isNotEmpty()) {
            expandedFolders = (expandedFolders + newlySelected) - deselected
            previousSelectedUris = currentSelectedUris
        }
    }

    val noMatchingMediaSelected = selectedFolders.isNotEmpty() &&
        !status.scanning &&
        !status.running &&
        selectedMatchCount == 0 &&
        selectedFolders.all { it.scanState == FolderScanState.READY || it.totalCount > 0 || !it.filters.anyEnabled }

    LaunchedEffect(Unit) {
        if (!status.running && !status.scanning) {
            onRescan()
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            dismissOnBackPress = true,
            dismissOnClickOutside = true,
            decorFitsSystemWindows = false
        )
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .padding(14.dp)
                .widthIn(max = 580.dp),
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 4.dp,
            border = BorderStroke(1.dp, ext.cardBorder)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Outlined.FolderSpecial,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(26.dp)
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Phone Folder Scanner",
                            style = MaterialTheme.typography.titleLarge,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = if (isChannelConnected) {
                                "Mirrors selected folder & subfolder trees into \"$channelTitle\""
                            } else {
                                "Mirrors selected folder trees in local Vault (connect Telegram to sync)"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    IconButton(
                        onClick = onRescan,
                        enabled = !status.scanning && !status.running,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("backup_rescan_button")
                    ) {
                        if (status.scanning) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                strokeWidth = 2.dp
                            )
                        } else {
                            Icon(Icons.Outlined.Refresh, contentDescription = "Rescan folders")
                        }
                    }
                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("backup_close_button")
                    ) {
                        Icon(Icons.Outlined.Close, contentDescription = "Close scanner")
                    }
                }

                if (!isChannelConnected) {
                    Spacer(Modifier.height(8.dp))
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("backup_no_channel_warning"),
                        shape = MaterialTheme.shapes.medium,
                        color = ext.amberBg,
                        border = BorderStroke(1.dp, ext.amberBorder)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.CloudOff,
                                contentDescription = null,
                                tint = ext.amberText,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = "No Telegram channel connected. You can scan folders locally now; uploads start once a valid channel connects.",
                                style = MaterialTheme.typography.bodySmall,
                                color = ext.amberText
                            )
                        }
                    }
                }

                if (!blockedSafWarning.isNullOrBlank()) {
                    Spacer(Modifier.height(8.dp))
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("backup_blocked_saf_banner"),
                        shape = MaterialTheme.shapes.medium,
                        color = ext.roseBg,
                        border = BorderStroke(1.dp, ext.roseBorder)
                    ) {
                        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.WarningAmber,
                                    contentDescription = null,
                                    tint = ext.roseText,
                                    modifier = Modifier.size(18.dp)
                                )
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    text = blockedSafWarning,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = ext.roseText,
                                    modifier = Modifier.weight(1f)
                                )
                                IconButton(
                                    onClick = onDismissBlockedWarning,
                                    modifier = Modifier.size(32.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Close,
                                        contentDescription = "Dismiss folder warning",
                                        tint = ext.roseText,
                                        modifier = Modifier.size(16.dp)
                                    )
                                }
                            }
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                OutlinedButton(
                                    onClick = onAddFolderClick,
                                    modifier = Modifier.testTag("backup_blocked_pick_subfolder")
                                ) {
                                    Text("Pick Subfolder")
                                }
                                OutlinedButton(
                                    onClick = onCreateAppBackupFolder,
                                    modifier = Modifier.testTag("backup_blocked_app_folder")
                                ) {
                                    Text("App Folder")
                                }
                                OutlinedButton(
                                    onClick = onPickFilesDirectlyClick,
                                    modifier = Modifier.testTag("backup_blocked_pick_files")
                                ) {
                                    Text("Pick Files")
                                }
                            }
                        }
                    }
                }

                Spacer(Modifier.height(8.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clickable(enabled = !status.running) {
                            onUpdateToggles(
                                config.includePhotos,
                                config.includeVideos,
                                config.includePdfs,
                                config.includeDocuments,
                                config.includeAudio,
                                config.includeOther,
                                !config.wifiOnly
                            )
                        },
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Wifi,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Wi-Fi Only", style = MaterialTheme.typography.bodyMedium)
                        Text(
                            "Avoid mobile data charges during folder backup",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                    Switch(
                        checked = config.wifiOnly,
                        onCheckedChange = { checked ->
                            onUpdateToggles(
                                config.includePhotos,
                                config.includeVideos,
                                config.includePdfs,
                                config.includeDocuments,
                                config.includeAudio,
                                config.includeOther,
                                checked
                            )
                        },
                        enabled = !status.running,
                        modifier = Modifier.testTag("backup_wifi_switch")
                    )
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clickable {
                            onUpdateBackgroundPreferences(
                                !config.backgroundSyncEnabled,
                                config.syncIntervalHours,
                                config.pauseOnLowBattery
                            )
                        },
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Schedule,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Background Sync After Close", style = MaterialTheme.typography.bodyMedium)
                        Text(
                            "Keep uploading & sync every ${config.syncIntervalHours}h in background",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                    Switch(
                        checked = config.backgroundSyncEnabled,
                        onCheckedChange = { checked ->
                            onUpdateBackgroundPreferences(
                                checked,
                                config.syncIntervalHours,
                                config.pauseOnLowBattery
                            )
                        },
                        modifier = Modifier.testTag("backup_periodic_switch")
                    )
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clickable {
                            onUpdateBackgroundPreferences(
                                config.backgroundSyncEnabled,
                                config.syncIntervalHours,
                                !config.pauseOnLowBattery
                            )
                        },
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Outlined.BatterySaver,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Anti-Overheat & Battery Guard", style = MaterialTheme.typography.bodyMedium)
                        Text(
                            "Cool down on heat & pause if battery drops below 15%",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                    Switch(
                        checked = config.pauseOnLowBattery,
                        onCheckedChange = { checked ->
                            onUpdateBackgroundPreferences(
                                config.backgroundSyncEnabled,
                                config.syncIntervalHours,
                                checked
                            )
                        },
                        modifier = Modifier.testTag("backup_battery_guard_switch")
                    )
                }

                HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp), color = ext.cardBorder)

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "Phone Folders (${selectedFolders.size}/${config.folders.size} selected)",
                        style = MaterialTheme.typography.titleSmall
                    )
                    OutlinedButton(
                        onClick = onAddFolderClick,
                        enabled = !status.running,
                        modifier = Modifier
                            .heightIn(min = 48.dp)
                            .testTag("backup_add_folder_button")
                    ) {
                        Icon(Icons.Outlined.CreateNewFolder, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Add Folder", maxLines = 1, softWrap = false)
                    }
                }

                Spacer(Modifier.height(8.dp))

                if (config.folders.isEmpty()) {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.medium,
                        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
                        border = BorderStroke(1.dp, ext.cardBorder)
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Folder,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(32.dp)
                            )
                            Spacer(Modifier.height(8.dp))
                            Text(
                                text = "No phone folders added yet",
                                style = MaterialTheme.typography.titleSmall
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = "Pick a subfolder inside Documents/Pictures/DCIM, create an App Backup Folder, or pick files directly if Android restricts a folder.",
                                style = MaterialTheme.typography.bodySmall,
                                color = ext.mutedText
                            )
                            Spacer(Modifier.height(10.dp))
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedButton(
                                    onClick = onCreateAppBackupFolder,
                                    enabled = !status.running,
                                    modifier = Modifier.testTag("backup_create_app_folder_button")
                                ) {
                                    Text("App Backup Folder")
                                }
                                OutlinedButton(
                                    onClick = onPickFilesDirectlyClick,
                                    enabled = !status.running,
                                    modifier = Modifier.testTag("backup_pick_files_directly_button")
                                ) {
                                    Icon(Icons.Outlined.AttachFile, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(4.dp))
                                    Text("Pick Files")
                                }
                            }
                        }
                    }
                } else {
                    if (config.folders.any { !it.hasPermission }) {
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 8.dp),
                            shape = MaterialTheme.shapes.medium,
                            color = ext.amberBg,
                            border = BorderStroke(1.dp, ext.amberBorder)
                        ) {
                            Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(
                                    text = "Folder permission needed. Tap Re-grant on the folder below, use App Backup Folder, or pick files directly.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = ext.amberText
                                )
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    OutlinedButton(onClick = onCreateAppBackupFolder) {
                                        Text("App Backup Folder")
                                    }
                                    OutlinedButton(onClick = onPickFilesDirectlyClick) {
                                        Text("Pick Files Directly")
                                    }
                                }
                            }
                        }
                    }
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 260.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        itemsIndexed(config.folders, key = { _, f -> f.uriString }) { index, folder ->
                            val stats = statsByUri[folder.uriString]
                            val folderError = folder.lastError ?: stats?.lastError
                            val isExpanded = folder.uriString in expandedFolders
                            val waitingCount = maxOf(folder.waitingCount, stats?.waitingCount ?: 0)
                            val uploadedCount = maxOf(folder.uploadedCount, stats?.uploadedCount ?: 0)
                            val skippedCount = maxOf(folder.skippedCount, stats?.skippedCount ?: 0)
                            val failedCount = maxOf(folder.failedCount, stats?.failedCount ?: 0)

                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .testTag("backup_folder_item_$index"),
                                shape = MaterialTheme.shapes.medium,
                                color = when {
                                    !folder.hasPermission -> ext.amberBg.copy(alpha = 0.55f)
                                    folder.selected -> ext.selectedSurfaceBg
                                    else -> MaterialTheme.colorScheme.surface
                                },
                                border = BorderStroke(
                                    if (folder.selected) 1.5.dp else 1.dp,
                                    when {
                                        !folder.hasPermission -> ext.amberBorder
                                        folder.selected -> ext.selectedBorder
                                        else -> ext.cardBorder
                                    }
                                )
                            ) {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 8.dp, vertical = 6.dp)
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable(enabled = !status.running) {
                                                onToggleFolder(folder.uriString)
                                            },
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Checkbox(
                                            checked = folder.selected,
                                            onCheckedChange = { onToggleFolder(folder.uriString) },
                                            enabled = !status.running,
                                            colors = CheckboxDefaults.colors(
                                                checkedColor = Sky800,
                                                checkmarkColor = PureWhite
                                            ),
                                            modifier = Modifier.minimumInteractiveComponentSize()
                                        )
                                        Icon(
                                            imageVector = if (!folder.hasPermission) {
                                                Icons.Outlined.WarningAmber
                                            } else {
                                                Icons.Outlined.Folder
                                            },
                                            contentDescription = null,
                                            tint = if (!folder.hasPermission) {
                                                ext.amberText
                                            } else {
                                                MaterialTheme.colorScheme.primary
                                            }
                                        )
                                        Spacer(Modifier.width(8.dp))
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = folder.name,
                                                style = MaterialTheme.typography.bodyLarge,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                            Text(
                                                text = "${folder.matchingCount} matching · ${folder.totalCount} total · ${enabledFiltersSummary(folder)}",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = if (folder.selected && folder.matchingCount == 0 && folder.totalCount > 0) {
                                                    ext.amberText
                                                } else {
                                                    ext.mutedText
                                                },
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                        if (folder.totalCount > 0) {
                                            IconButton(
                                                onClick = { onOpenScannedPreview(folder.uriString) },
                                                modifier = Modifier
                                                    .minimumInteractiveComponentSize()
                                                    .testTag("backup_folder_preview_$index")
                                            ) {
                                                Icon(
                                                    imageVector = Icons.Outlined.Visibility,
                                                    contentDescription = "Preview scanned files in ${folder.name}",
                                                    tint = MaterialTheme.colorScheme.primary
                                                )
                                            }
                                        }
                                        IconButton(
                                            onClick = {
                                                expandedFolders = if (isExpanded) {
                                                    expandedFolders - folder.uriString
                                                } else {
                                                    expandedFolders + folder.uriString
                                                }
                                            },
                                            modifier = Modifier
                                                .minimumInteractiveComponentSize()
                                                .testTag("backup_folder_expand_$index")
                                        ) {
                                            Icon(
                                                imageVector = if (isExpanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                                                contentDescription = "Toggle filters for ${folder.name}"
                                            )
                                        }
                                        if (!folder.hasPermission) {
                                            TextButton(
                                                onClick = { onRegrantFolderClick(folder.uriString) },
                                                enabled = !retryingFailed,
                                                modifier = Modifier
                                                    .minimumInteractiveComponentSize()
                                                    .testTag("backup_regrant_folder_$index")
                                            ) {
                                                Text("Re-grant", color = ext.amberText)
                                            }
                                        }
                                        IconButton(
                                            onClick = { onRemoveFolder(folder.uriString) },
                                            enabled = !status.running,
                                            modifier = Modifier
                                                .minimumInteractiveComponentSize()
                                                .testTag("backup_remove_folder_$index")
                                        ) {
                                            Icon(
                                                imageVector = Icons.Outlined.DeleteOutline,
                                                contentDescription = "Remove folder ${folder.name}"
                                            )
                                        }
                                    }

                                    if (waitingCount > 0 || uploadedCount > 0 || skippedCount > 0 || failedCount > 0) {
                                        FlowRow(
                                            modifier = Modifier.padding(start = 48.dp, top = 2.dp, bottom = 2.dp),
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            verticalArrangement = Arrangement.spacedBy(4.dp)
                                        ) {
                                            if (uploadedCount > 0) {
                                                StatusPill("$uploadedCount up", ext.emeraldBg, ext.emeraldText)
                                            }
                                            if (waitingCount > 0) {
                                                StatusPill("$waitingCount waiting", ext.amberBg, ext.amberText)
                                            }
                                            if (skippedCount > 0) {
                                                StatusPill(
                                                    "$skippedCount skip",
                                                    MaterialTheme.colorScheme.surfaceVariant,
                                                    ext.mutedText
                                                )
                                            }
                                            if (failedCount > 0) {
                                                StatusPill(
                                                    "$failedCount fail",
                                                    MaterialTheme.colorScheme.errorContainer,
                                                    MaterialTheme.colorScheme.onErrorContainer
                                                )
                                            }
                                        }
                                    }

                                    if (!folderError.isNullOrBlank()) {
                                        Text(
                                            text = folderError,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = if (!folder.hasPermission) ext.amberText else MaterialTheme.colorScheme.error,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.padding(start = 48.dp, top = 2.dp, bottom = 2.dp)
                                        )
                                    } else if (folder.selected && !status.scanning && folder.hasPermission && folder.matchingCount == 0 && (folder.scanState == FolderScanState.READY || !folder.filters.anyEnabled)) {
                                        Text(
                                            text = if (!folder.filters.anyEnabled) {
                                                "No file types enabled for this folder."
                                            } else {
                                                "0 matching files for selected filters in this folder."
                                            },
                                            style = MaterialTheme.typography.bodySmall,
                                            color = ext.amberText,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier
                                                .padding(start = 48.dp, top = 2.dp, bottom = 2.dp)
                                                .testTag("backup_folder_empty_warning_$index")
                                        )
                                    }

                                    AnimatedVisibility(visible = isExpanded) {
                                        Column(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(start = 10.dp, end = 6.dp, top = 6.dp, bottom = 4.dp)
                                        ) {
                                            HorizontalDivider(color = ext.cardBorder)
                                            Spacer(Modifier.height(6.dp))
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                verticalAlignment = Alignment.CenterVertically
                                            ) {
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    Icon(
                                                        imageVector = Icons.Outlined.Tune,
                                                        contentDescription = null,
                                                        modifier = Modifier.size(16.dp),
                                                        tint = MaterialTheme.colorScheme.primary
                                                    )
                                                    Spacer(Modifier.width(6.dp))
                                                    Text(
                                                        text = "Folder File Filters",
                                                        style = MaterialTheme.typography.labelMedium,
                                                        fontWeight = FontWeight.SemiBold
                                                    )
                                                }
                                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                                    TextButton(
                                                        onClick = { onSetAllFolderFilters(folder.uriString, true) },
                                                        enabled = !status.running && !folder.filters.allEnabled,
                                                        modifier = Modifier.testTag("backup_folder_select_all_$index")
                                                    ) {
                                                        Text("Select All", maxLines = 1, softWrap = false)
                                                    }
                                                    TextButton(
                                                        onClick = { onSetAllFolderFilters(folder.uriString, false) },
                                                        enabled = !status.running && folder.filters.anyEnabled,
                                                        modifier = Modifier.testTag("backup_folder_clear_all_$index")
                                                    ) {
                                                        Text("Clear All", maxLines = 1, softWrap = false)
                                                    }
                                                }
                                            }
                                            FlowRow(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                verticalArrangement = Arrangement.spacedBy(2.dp)
                                            ) {
                                                filterCategoriesOrder.forEach { category ->
                                                    val enabled = folder.filters.allows(category)
                                                    FilterChip(
                                                        selected = enabled,
                                                        enabled = !status.running,
                                                        onClick = { onToggleFolderFilter(folder.uriString, category) },
                                                        colors = FilterChipDefaults.filterChipColors(
                                                            selectedContainerColor = Sky800,
                                                            selectedLabelColor = PureWhite,
                                                            selectedLeadingIconColor = PureWhite,
                                                            selectedTrailingIconColor = PureWhite,
                                                            disabledSelectedContainerColor = Sky800.copy(alpha = 0.72f)
                                                        ),
                                                        label = { Text(category.label, maxLines = 1, softWrap = false) },
                                                        modifier = Modifier.testTag(
                                                            "backup_folder_${index}_chip_${category.name.lowercase(Locale.US)}"
                                                        )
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

                if (failedItems.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.medium,
                        color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.45f),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.error.copy(alpha = 0.4f))
                    ) {
                        Column(modifier = Modifier.padding(10.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "${failedItems.size} file(s) need retry",
                                        style = MaterialTheme.typography.labelLarge,
                                        color = MaterialTheme.colorScheme.onErrorContainer
                                    )
                                    val first = failedItems.first()
                                    Text(
                                        text = "${first.fileName}: ${first.errorReason}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onErrorContainer,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    TextButton(
                                        onClick = onClearFailed,
                                        enabled = !retryingFailed,
                                        modifier = Modifier
                                            .minimumInteractiveComponentSize()
                                            .testTag("backup_clear_failed_button")
                                    ) {
                                        Text("Clear")
                                    }
                                    OutlinedButton(
                                        onClick = onRetryFailed,
                                        enabled = !retryingFailed && failedItems.isNotEmpty(),
                                        modifier = Modifier
                                            .heightIn(min = 48.dp)
                                            .testTag("backup_retry_failed_button")
                                    ) {
                                        if (retryingFailed) {
                                            CircularProgressIndicator(
                                                modifier = Modifier.size(16.dp),
                                                strokeWidth = 2.dp
                                            )
                                            Spacer(Modifier.width(6.dp))
                                            Text("Retrying…")
                                        } else {
                                            Text("Retry (${failedItems.size})")
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if (noMatchingMediaSelected) {
                    Spacer(Modifier.height(8.dp))
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("backup_no_selected_media_banner"),
                        shape = MaterialTheme.shapes.medium,
                        color = ext.amberBg,
                        border = BorderStroke(1.dp, ext.amberBorder)
                    ) {
                        Text(
                            text = "No selected media found. Enable matching file categories inside a selected folder.",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.amberText,
                            modifier = Modifier.padding(10.dp)
                        )
                    }
                }

                if (status.running || status.scanning || !status.message.isNullOrBlank()) {
                    Spacer(Modifier.height(8.dp))
                    if (status.scanning) {
                        val totalFolders = status.totalFolders.coerceAtLeast(1)
                        val folderProgress = if (status.totalFolders > 0 && status.foldersScanned > 0) {
                            (status.foldersScanned.toFloat() / totalFolders.toFloat()).coerceIn(0f, 1f)
                        } else {
                            0f
                        }
                        if (folderProgress > 0f) {
                            LinearProgressIndicator(
                                progress = { folderProgress },
                                modifier = Modifier.fillMaxWidth()
                            )
                        } else {
                            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                        }
                        Spacer(Modifier.height(4.dp))
                        val folderHeading = status.currentFolder?.takeIf { it.isNotBlank() } ?: "folders"
                        val subfolderPart = status.currentSubfolder?.takeIf { it.isNotBlank() }?.let { " / $it" } ?: ""
                        Text(
                            text = "Scanning $folderHeading$subfolderPart (${status.foldersScanned}/$totalFolders) · ${status.discoveredCount} discovered · ${status.matchingCount} matched",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.testTag("backup_scan_live_telemetry")
                        )
                    } else if (status.running) {
                        val progress = if (status.total > 0) {
                            (status.completed.toFloat() / status.total.toFloat()).coerceIn(0f, 1f)
                        } else {
                            0f
                        }
                        if (status.total > 0) {
                            LinearProgressIndicator(
                                progress = { progress },
                                modifier = Modifier.fillMaxWidth()
                            )
                        } else {
                            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                        }
                        Spacer(Modifier.height(4.dp))
                        val subfolderNote = status.currentSubfolder?.takeIf { it.isNotBlank() }?.let { "Subfolder: $it · " } ?: ""
                        val fileNote = status.currentFile?.takeIf { it.isNotBlank() } ?: status.message.orEmpty()
                        val statusLine = (subfolderNote + fileNote).trim()
                        if (statusLine.isNotEmpty()) {
                            Text(
                                text = statusLine,
                                style = MaterialTheme.typography.bodySmall,
                                color = ext.mutedText,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    } else if (!status.message.isNullOrBlank()) {
                        Text(
                            text = status.message,
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Spacer(Modifier.height(12.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Button(
                        onClick = onStartBackup,
                        enabled = !status.running &&
                            !status.scanning &&
                            selectedFolders.isNotEmpty() &&
                            !noMatchingMediaSelected,
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 48.dp)
                            .testTag("backup_start_button")
                    ) {
                        Text(
                            text = when {
                                status.running -> "Backing Up (${status.completed}/${status.total})..."
                                status.scanning -> "Scanning folders..."
                                selectedFolders.isEmpty() -> "Select Folder(s) to Back Up"
                                noMatchingMediaSelected -> "No selected media found"
                                else -> "Back Up ${selectedFolders.size} Folder(s) ($selectedMatchCount)"
                            },
                            maxLines = 1,
                            softWrap = false,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    if (status.running || status.scanning) {
                        OutlinedButton(
                            onClick = onCancelBackup,
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .testTag("backup_cancel_button")
                        ) {
                            Text("Cancel", maxLines = 1, softWrap = false)
                        }
                        TextButton(
                            onClick = onDismiss,
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .testTag("backup_hide_button")
                        ) {
                            Text("Hide", maxLines = 1, softWrap = false)
                        }
                    } else {
                        TextButton(
                            onClick = onDismiss,
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .testTag("backup_done_button")
                        ) {
                            Text("Close", maxLines = 1, softWrap = false)
                        }
                    }
                }
            }
        }
    }

    if (!scannedPreviewFolderUri.isNullOrBlank()) {
        val folderName = config.folders.firstOrNull { it.uriString == scannedPreviewFolderUri }?.name ?: "Folder Files"
        ScannedFilesPreviewDialog(
            folderName = folderName,
            state = pagedScannedFiles,
            categoryFilter = scannedCategoryFilter,
            searchQuery = scannedSearchQuery,
            sortOption = scannedSort,
            onCategoryChange = onScannedCategoryChange,
            onSearchChange = onScannedSearchChange,
            onSortChange = onScannedSortChange,
            onLoadMore = onLoadNextScannedPage,
            onRetry = onRetryScannedPage,
            onDismiss = onCloseScannedPreview
        )
    }
}


@Composable
private fun StatusPill(
    text: String,
    bgColor: androidx.compose.ui.graphics.Color,
    textColor: androidx.compose.ui.graphics.Color
) {
    Surface(
        shape = RoundedCornerShape(6.dp),
        color = bgColor
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.labelSmall,
            color = textColor,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
        )
    }
}

private fun enabledFiltersSummary(folder: BackupFolderSource): String {
    val enabled = filterCategoriesOrder.filter { folder.filters.allows(it) }
    return when {
        enabled.isEmpty() -> "No types selected"
        enabled.size == filterCategoriesOrder.size -> "All 6 types"
        enabled.size <= 2 -> enabled.joinToString(", ") { it.label }
        else -> "${enabled.size}/6 types"
    }
}

@Composable
private fun ScannedFilesPreviewDialog(
    folderName: String,
    state: PagedListState<ScannedPhoneFileEntity>,
    categoryFilter: MediaCategory,
    searchQuery: String,
    sortOption: SortOption,
    onCategoryChange: (MediaCategory) -> Unit,
    onSearchChange: (String) -> Unit,
    onSortChange: (SortOption) -> Unit,
    onLoadMore: () -> Unit,
    onRetry: () -> Unit,
    onDismiss: () -> Unit
) {
    val ext = LocalTeleVaultColors.current
    val listState = rememberLazyListState()
    LazyListPaginationEffect(
        listState = listState,
        state = state,
        prefetchThreshold = 5,
        onLoadMore = onLoadMore
    )

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false
        )
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .padding(16.dp)
                .widthIn(max = 560.dp),
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, ext.cardBorder)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = folderName,
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "Scanned matching files (${state.items.size}${if (state.hasMore) "+" else ""})",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("scanned_preview_close_button")
                    ) {
                        Icon(Icons.Outlined.Close, contentDescription = "Close scanned preview")
                    }
                }

                VaultFilterSortHeader(
                    query = searchQuery,
                    onQueryChange = onSearchChange,
                    queryPlaceholder = "Filter scanned files...",
                    selectedCategory = categoryFilter,
                    onCategoryChange = onCategoryChange,
                    selectedSort = sortOption,
                    onSortChange = onSortChange,
                    testTagPrefix = "scanned_preview",
                    showCategoryChips = true,
                    onResetFilters = {
                        onSearchChange("")
                        onCategoryChange(MediaCategory.ALL)
                        onSortChange(SortOption.NEWEST)
                    }
                )

                when {
                    state.isInitialLoading -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 180.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            CircularProgressIndicator()
                        }
                    }
                    state.items.isEmpty() -> {
                        Text(
                            text = "No scanned files match the current filter.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = ext.mutedText,
                            modifier = Modifier.padding(vertical = 24.dp)
                        )
                    }
                    else -> {
                        LazyColumn(
                            state = listState,
                            modifier = Modifier
                                .fillMaxWidth()
                                .weight(1f, fill = false)
                                .heightIn(max = 360.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            items(state.items, key = { it.signature }) { item ->
                                Surface(
                                    shape = MaterialTheme.shapes.medium,
                                    color = ext.subtleSurface,
                                    border = BorderStroke(1.dp, ext.cardBorder)
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 12.dp, vertical = 8.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = item.fileName,
                                                style = MaterialTheme.typography.bodyMedium,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                            val subpath = item.relativeSubpath.takeIf { it.isNotBlank() }?.let { "$it · " } ?: ""
                                            Text(
                                                text = "$subpath${VaultFormatters.formatBytes(item.fileSize)} · ${item.category}",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = ext.mutedText,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                }
                            }
                            item {
                                PagedListFooter(
                                    state = state,
                                    onRetry = onRetry,
                                    itemLabel = "scanned files"
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PendingSafFolderConfigDialog(
    draft: PendingSafFolderDraft,
    onUpdateName: (String) -> Unit,
    onToggleCategory: (MediaCategory) -> Unit,
    onSetAllFilters: (Boolean) -> Unit,
    onCancel: () -> Unit,
    onConfirm: () -> Unit
) {
    val ext = LocalTeleVaultColors.current
    Dialog(
        onDismissRequest = onCancel,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            dismissOnBackPress = true,
            dismissOnClickOutside = true,
            decorFitsSystemWindows = false
        )
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .padding(16.dp)
                .widthIn(max = 520.dp),
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 4.dp,
            border = BorderStroke(1.dp, ext.cardBorder)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = if (draft.isPickedCollection) "Configure Selected Files" else "Configure Backup Folder",
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.weight(1f)
                    )
                    IconButton(
                        onClick = onCancel,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("pending_saf_close_button")
                    ) {
                        Icon(Icons.Outlined.Close, contentDescription = "Close folder configuration")
                    }
                }

                if (draft.editableName) {
                    OutlinedTextField(
                        value = draft.displayName,
                        onValueChange = onUpdateName,
                        label = { Text("Collection Name") },
                        singleLine = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("pending_saf_name_input")
                    )
                } else {
                    Surface(
                        shape = MaterialTheme.shapes.medium,
                        color = ext.selectedSurfaceBg,
                        border = BorderStroke(1.dp, ext.selectedBorder)
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Folder,
                                contentDescription = null,
                                tint = ext.selectedBorder
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = draft.displayName,
                                style = MaterialTheme.typography.titleSmall,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Select File Types to Back Up",
                        style = MaterialTheme.typography.labelLarge
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        TextButton(
                            onClick = { onSetAllFilters(true) },
                            enabled = !draft.filters.allEnabled,
                            modifier = Modifier.testTag("pending_saf_select_all")
                        ) {
                            Text("Select All", maxLines = 1, softWrap = false)
                        }
                        TextButton(
                            onClick = { onSetAllFilters(false) },
                            enabled = draft.filters.anyEnabled,
                            modifier = Modifier.testTag("pending_saf_clear_all")
                        ) {
                            Text("Clear All", maxLines = 1, softWrap = false)
                        }
                    }
                }

                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    filterCategoriesOrder.forEach { category ->
                        val enabled = draft.filters.allows(category)
                        FilterChip(
                            selected = enabled,
                            onClick = { onToggleCategory(category) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = Sky800,
                                selectedLabelColor = PureWhite,
                                selectedLeadingIconColor = PureWhite,
                                selectedTrailingIconColor = PureWhite
                            ),
                            label = { Text(category.label, maxLines = 1, softWrap = false) },
                            modifier = Modifier.testTag(
                                "pending_saf_chip_${category.name.lowercase(Locale.US)}"
                            )
                        )
                    }
                }

                if (draft.isPickedCollection) {
                    Text(
                        text = "${draft.pickedUris.size} file(s) ready to scan & mirror into Vault.",
                        style = MaterialTheme.typography.bodySmall,
                        color = ext.mutedText
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End
                ) {
                    TextButton(
                        onClick = onCancel,
                        modifier = Modifier
                            .heightIn(min = 48.dp)
                            .testTag("pending_saf_cancel_button")
                    ) {
                        Text("Cancel")
                    }
                    Spacer(Modifier.width(8.dp))
                    Button(
                        onClick = onConfirm,
                        enabled = draft.filters.anyEnabled,
                        modifier = Modifier
                            .heightIn(min = 48.dp)
                            .testTag("pending_saf_confirm_button")
                    ) {
                        Text("Add & Scan")
                    }
                }
            }
        }
    }
}
