package com.example.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Deselect
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.LockOpen
import androidx.compose.material.icons.outlined.RestoreFromTrash
import androidx.compose.material.icons.outlined.SelectAll
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.model.DateGroupingSource
import com.example.data.model.FilesViewMode
import com.example.data.model.MediaCategory
import com.example.data.model.SortOption
import com.example.data.model.VaultFormatters
import com.example.ui.components.DateSourceTogglePill
import com.example.ui.components.DisconnectedChannelBanner
import com.example.ui.components.FileGridSection
import com.example.ui.components.FileListRow
import com.example.ui.components.FolderPickerDialog
import com.example.ui.components.FolderRowCard
import com.example.ui.components.LazyListPaginationEffect
import com.example.ui.components.MonthYearSectionHeader
import com.example.ui.components.PagedListFooter
import com.example.ui.components.VaultEmptyState
import com.example.ui.components.VaultFilterSortHeader
import com.example.ui.components.ViewModeToggleButton
import com.example.ui.components.groupFilesByMonthYear
import com.example.ui.theme.LocalTeleVaultColors
import com.example.ui.viewmodel.VaultUiState

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FilesScreen(
    state: VaultUiState,
    onCreateFolder: (String) -> Unit,
    onOpenFolder: (VaultFolderEntity) -> Unit,
    onOpenFile: (VaultFileEntity) -> Unit,
    onUploadClick: () -> Unit,
    onConfigureChannel: () -> Unit = {},
    onSetViewMode: (FilesViewMode) -> Unit,
    onDateSourceChange: (DateGroupingSource) -> Unit = {},
    onCategoryFilterChange: (MediaCategory) -> Unit,
    onSearchQueryChange: (String) -> Unit,
    onSortChange: (SortOption) -> Unit,
    onLoadNextPage: () -> Unit,
    onRetryPage: () -> Unit,
    onEnterSelectionMode: () -> Unit,
    onSelectAll: (List<String>) -> Unit,
    onToggleSelect: (String) -> Unit,
    onClearSelection: () -> Unit,
    onMoveSelected: (String) -> Unit,
    onSetHoldSelected: (Boolean) -> Unit,
    onDeleteSelected: () -> Unit,
    onRestoreFile: (String) -> Unit,
    onPurgeFile: (String) -> Unit,
    onPrefetchThumbnails: (List<VaultFileEntity>) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val displayedFiles = state.pagedFiles.items
    LaunchedEffect(displayedFiles, state.channelConfig.isConnected) {
        if (state.channelConfig.isConnected && displayedFiles.isNotEmpty()) {
            onPrefetchThumbnails(displayedFiles.take(25))
        }
    }

    val ext = LocalTeleVaultColors.current
    var showTrash by remember { mutableStateOf(false) }
    var showNewFolderInput by remember { mutableStateOf(false) }
    var newFolderName by remember { mutableStateOf("") }
    var movePickerOpen by remember { mutableStateOf(false) }
    var confirmBatchDelete by remember { mutableStateOf(false) }
    var purgeTarget by remember { mutableStateOf<VaultFileEntity?>(null) }

    BackHandler(enabled = state.selectionMode && !showTrash) {
        onClearSelection()
    }

    val rootFolders = remember(state.folders) {
        state.folders.filter { it.id != "root" && (it.parentId == null || it.parentId == "root") }
    }
    val visibleFileIds = remember(displayedFiles) { displayedFiles.map { it.id } }
    val allSelected = visibleFileIds.isNotEmpty() && visibleFileIds.all { it in state.selectedFileIds }
    val hasActiveFilterOrQuery = state.filesCategoryFilter != MediaCategory.ALL ||
        state.filesSearchQuery.isNotBlank()

    val listState = rememberLazyListState()
    if (!showTrash) {
        LazyListPaginationEffect(
            listState = listState,
            state = state.pagedFiles,
            prefetchThreshold = 5,
            onLoadMore = onLoadNextPage
        )
    }

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            state = listState,
            modifier = Modifier
                .fillMaxSize()
                .widthIn(max = 760.dp)
                .imePadding(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Files",
                            style = MaterialTheme.typography.headlineMedium,
                            color = MaterialTheme.colorScheme.onBackground,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Button(
                            onClick = onUploadClick,
                            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .testTag("files_upload_button")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Upload,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(
                                text = "Upload",
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                    }

                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        if (!showTrash && (displayedFiles.isNotEmpty() || state.totalActiveFiles > 0)) {
                            OutlinedButton(
                                onClick = {
                                    if (state.selectionMode) onClearSelection() else onEnterSelectionMode()
                                },
                                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                                modifier = Modifier
                                    .heightIn(min = 48.dp)
                                    .testTag("toggle_selection_mode_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.CheckBox,
                                    contentDescription = null,
                                    modifier = Modifier.size(18.dp)
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = if (state.selectionMode) "Done" else "Select",
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }
                        OutlinedButton(
                            onClick = { showNewFolderInput = !showNewFolderInput },
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .testTag("new_folder_button")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.CreateNewFolder,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(
                                text = "Folder",
                                maxLines = 1,
                                softWrap = false
                            )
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

            item {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            FilterChip(
                                selected = !showTrash,
                                onClick = {
                                    showTrash = false
                                    onClearSelection()
                                },
                                label = { Text("All (${state.totalActiveFiles})", maxLines = 1, softWrap = false) },
                                modifier = Modifier.testTag("filter_all_objects")
                            )
                            FilterChip(
                                selected = showTrash,
                                onClick = {
                                    showTrash = true
                                    onClearSelection()
                                },
                                label = { Text("Trash (${state.trashedCount})", maxLines = 1, softWrap = false) },
                                modifier = Modifier.testTag("filter_trash")
                            )
                        }
                        if (!showTrash) {
                            ViewModeToggleButton(
                                viewMode = state.filesViewMode,
                                onChange = onSetViewMode
                            )
                        }
                    }
                    if (!showTrash) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Group by",
                                style = MaterialTheme.typography.labelMedium,
                                color = ext.mutedText
                            )
                            DateSourceTogglePill(
                                dateSource = state.dateGroupingSource,
                                onChange = onDateSourceChange,
                                testTagPrefix = "files"
                            )
                        }
                    }
                }
            }

            if (!showTrash) {
                item {
                    VaultFilterSortHeader(
                        query = state.filesSearchQuery,
                        onQueryChange = onSearchQueryChange,
                        queryPlaceholder = "Filter files or folders...",
                        selectedCategory = state.filesCategoryFilter,
                        onCategoryChange = onCategoryFilterChange,
                        selectedSort = state.filesSort,
                        onSortChange = onSortChange,
                        testTagPrefix = "files",
                        showCategoryChips = true,
                        onResetFilters = {
                            onSearchQueryChange("")
                            onCategoryFilterChange(MediaCategory.ALL)
                            onSortChange(SortOption.NEWEST)
                        }
                    )
                }
            }

            if (showNewFolderInput) {
                item {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.large,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, ext.cardBorder)
                    ) {
                        Row(
                            modifier = Modifier.padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            OutlinedTextField(
                                value = newFolderName,
                                onValueChange = { newFolderName = it },
                                placeholder = { Text("Folder name") },
                                singleLine = true,
                                modifier = Modifier
                                    .weight(1f)
                                    .testTag("new_folder_input")
                            )
                            Spacer(Modifier.width(8.dp))
                            Button(
                                onClick = {
                                    if (newFolderName.isNotBlank()) {
                                        onCreateFolder(newFolderName.trim())
                                        newFolderName = ""
                                        showNewFolderInput = false
                                    }
                                },
                                modifier = Modifier
                                    .heightIn(min = 48.dp)
                                    .testTag("create_folder_confirm_button")
                            ) {
                                Text("Create", maxLines = 1, softWrap = false)
                            }
                        }
                    }
                }
            }

            if (!showTrash && state.selectionMode) {
                item {
                    val hasSelection = state.selectedFileIds.isNotEmpty()
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.large,
                        color = ext.selectedSurfaceBg,
                        border = BorderStroke(1.dp, ext.selectedBorder)
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "${state.selectedFileIds.size} of ${visibleFileIds.size} loaded selected",
                                    style = MaterialTheme.typography.titleSmall,
                                    color = ext.skyAccentText
                                )
                                TextButton(
                                    onClick = { onSelectAll(visibleFileIds) },
                                    modifier = Modifier.testTag("select_all_button")
                                ) {
                                    Icon(
                                        imageVector = if (allSelected) Icons.Outlined.Deselect else Icons.Outlined.SelectAll,
                                        contentDescription = null
                                    )
                                    Spacer(Modifier.width(4.dp))
                                    Text(if (allSelected) "Deselect All" else "Select All")
                                }
                            }
                            Spacer(Modifier.height(6.dp))
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                OutlinedButton(
                                    onClick = { movePickerOpen = true },
                                    enabled = hasSelection,
                                    modifier = Modifier
                                        .heightIn(min = 48.dp)
                                        .testTag("batch_move_button")
                                ) {
                                    Icon(Icons.Outlined.DriveFileMove, contentDescription = null)
                                    Spacer(Modifier.width(4.dp))
                                    Text("Move")
                                }
                                OutlinedButton(
                                    onClick = { onSetHoldSelected(true) },
                                    enabled = hasSelection,
                                    modifier = Modifier
                                        .heightIn(min = 48.dp)
                                        .testTag("batch_hold_button")
                                ) {
                                    Icon(Icons.Outlined.Lock, contentDescription = null)
                                    Spacer(Modifier.width(4.dp))
                                    Text("Hold")
                                }
                                OutlinedButton(
                                    onClick = { onSetHoldSelected(false) },
                                    enabled = hasSelection,
                                    modifier = Modifier
                                        .heightIn(min = 48.dp)
                                        .testTag("batch_unhold_button")
                                ) {
                                    Icon(Icons.Outlined.LockOpen, contentDescription = null)
                                    Spacer(Modifier.width(4.dp))
                                    Text("Unhold")
                                }
                                OutlinedButton(
                                    onClick = { confirmBatchDelete = true },
                                    enabled = hasSelection,
                                    modifier = Modifier
                                        .heightIn(min = 48.dp)
                                        .testTag("batch_delete_button")
                                ) {
                                    Icon(Icons.Outlined.Delete, contentDescription = null)
                                    Spacer(Modifier.width(4.dp))
                                    Text("Delete")
                                }
                                TextButton(
                                    onClick = onClearSelection,
                                    modifier = Modifier.heightIn(min = 48.dp)
                                ) {
                                    Text("Done")
                                }
                            }
                        }
                    }
                }
            }

            if (!showTrash) {
                if (rootFolders.isNotEmpty() && !hasActiveFilterOrQuery) {
                    items(rootFolders, key = { it.id }) { folder ->
                        FolderRowCard(
                            folder = folder,
                            fileCount = state.folderFileCounts[folder.id] ?: 0,
                            onClick = { onOpenFolder(folder) }
                        )
                    }
                }

                when {
                    state.pagedFiles.isInitialLoading && displayedFiles.isEmpty() -> {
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
                    displayedFiles.isEmpty() && state.channelConfig.isConnected && (hasActiveFilterOrQuery || rootFolders.isEmpty()) -> {
                        item {
                            VaultEmptyState(
                                title = if (hasActiveFilterOrQuery) "No Matching Files" else "Your Cloud Drive is Empty",
                                description = if (hasActiveFilterOrQuery) {
                                    "Try clearing your filter chips or search keyword."
                                } else {
                                    "Create virtual folders or upload files to start building your vault."
                                },
                                actionLabel = if (hasActiveFilterOrQuery) null else "Upload Files",
                                onAction = if (hasActiveFilterOrQuery) null else onUploadClick
                            )
                        }
                    }
                    displayedFiles.isNotEmpty() -> {
                        val groupedSections = groupFilesByMonthYear(displayedFiles, state.dateGroupingSource)
                        groupedSections.forEach { (monthHeader, sectionFiles) ->
                            item(key = "header_$monthHeader") {
                                MonthYearSectionHeader(
                                    title = monthHeader,
                                    count = sectionFiles.size
                                )
                            }
                            if (state.filesViewMode == FilesViewMode.GRID) {
                                item(key = "grid_$monthHeader") {
                                    FileGridSection(
                                        files = sectionFiles,
                                        thumbnailPaths = state.thumbnailPaths,
                                        selectionMode = state.selectionMode,
                                        selectedIds = state.selectedFileIds,
                                        onToggleSelect = onToggleSelect,
                                        onFileClick = onOpenFile
                                    )
                                }
                            } else {
                                item(key = "list_$monthHeader") {
                                    Surface(
                                        modifier = Modifier.fillMaxWidth(),
                                        shape = MaterialTheme.shapes.large,
                                        color = MaterialTheme.colorScheme.surface,
                                        border = BorderStroke(1.dp, ext.cardBorder)
                                    ) {
                                        Column {
                                            sectionFiles.forEachIndexed { idx, file ->
                                                FileListRow(
                                                    file = file,
                                                    thumbnailPath = state.thumbnailPaths[file.id],
                                                    dateSource = state.dateGroupingSource,
                                                    selectable = state.selectionMode,
                                                    selected = file.id in state.selectedFileIds,
                                                    onToggleSelect = { onToggleSelect(file.id) },
                                                    onLongClick = { onToggleSelect(file.id) },
                                                    onClick = {
                                                        if (state.selectionMode) {
                                                            onToggleSelect(file.id)
                                                        } else {
                                                            onOpenFile(file)
                                                        }
                                                    }
                                                )
                                                if (idx < sectionFiles.lastIndex) {
                                                    HorizontalDivider(color = ext.cardBorder)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        item {
                            PagedListFooter(
                                state = state.pagedFiles,
                                onRetry = onRetryPage,
                                itemLabel = "files"
                            )
                        }
                    }
                }
            } else {
                if (state.trashedFiles.isEmpty()) {
                    item {
                        VaultEmptyState(
                            title = "Trash is Empty",
                            description = "Deleted objects appear here so you can restore or permanently purge them."
                        )
                    }
                } else {
                    items(state.trashedFiles, key = { it.id }) { file ->
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = MaterialTheme.shapes.large,
                            color = MaterialTheme.colorScheme.surface,
                            border = BorderStroke(1.dp, ext.cardBorder)
                        ) {
                            Row(
                                modifier = Modifier.padding(14.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = file.fileName,
                                        style = MaterialTheme.typography.titleMedium,
                                        color = MaterialTheme.colorScheme.onSurface
                                    )
                                    Text(
                                        text = VaultFormatters.formatBytes(file.fileSize),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = ext.mutedText
                                    )
                                }
                                IconButton(
                                    onClick = { onRestoreFile(file.id) },
                                    modifier = Modifier.minimumInteractiveComponentSize()
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.RestoreFromTrash,
                                        contentDescription = "Restore ${file.fileName}",
                                        tint = MaterialTheme.colorScheme.primary
                                    )
                                }
                                IconButton(
                                    onClick = { purgeTarget = file },
                                    modifier = Modifier.minimumInteractiveComponentSize()
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Delete,
                                        contentDescription = "Purge ${file.fileName}",
                                        tint = MaterialTheme.colorScheme.error
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (movePickerOpen) {
        FolderPickerDialog(
            title = "Move ${state.selectedFileIds.size} Object(s)",
            folders = state.folders,
            onSelect = { target ->
                movePickerOpen = false
                onMoveSelected(target)
            },
            onDismiss = { movePickerOpen = false }
        )
    }

    if (confirmBatchDelete) {
        AlertDialog(
            onDismissRequest = { confirmBatchDelete = false },
            title = { Text("Move ${state.selectedFileIds.size} file(s) to Trash?") },
            text = { Text("Files with Temporary Hold active are automatically protected and skipped.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmBatchDelete = false
                        onDeleteSelected()
                    }
                ) {
                    Text("Move to Trash", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmBatchDelete = false }) {
                    Text("Cancel")
                }
            }
        )
    }

    purgeTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { purgeTarget = null },
            title = { Text("Purge Permanently?") },
            text = { Text("This permanently deletes \"${target.fileName}\" from local storage and your Telegram channel if connected.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        purgeTarget = null
                        onPurgeFile(target.id)
                    }
                ) {
                    Text("Purge", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { purgeTarget = null }) {
                    Text("Cancel")
                }
            }
        )
    }
}
