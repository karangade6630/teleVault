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
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Deselect
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.LockOpen
import androidx.compose.material.icons.outlined.SelectAll
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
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

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun FolderDetailScreen(
    folderId: String,
    state: VaultUiState,
    onOpenFolderDetail: (String) -> Unit,
    onBack: () -> Unit,
    onConfigureChannel: () -> Unit = {},
    onCreateSubfolder: (String, String) -> Unit,
    onRenameFolder: (String, String) -> Unit,
    onDeleteFolder: (String) -> Unit,
    onOpenFolder: (VaultFolderEntity) -> Unit,
    onOpenFile: (VaultFileEntity) -> Unit,
    onUploadHere: () -> Unit,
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
    onPrefetchThumbnails: (List<VaultFileEntity>) -> Unit = {},
    modifier: Modifier = Modifier
) {
    LaunchedEffect(folderId) {
        onOpenFolderDetail(folderId)
    }

    val ext = LocalTeleVaultColors.current
    val currentFolder = state.folders.find { it.id == folderId }
    val childFolders = remember(state.folders, folderId) {
        state.folders.filter { it.parentId == folderId }
    }
    val folderFiles = state.pagedFolderFiles.items
    val folderFileIds = remember(folderFiles) { folderFiles.map { it.id } }
    val allFolderFilesSelected = folderFileIds.isNotEmpty() && folderFileIds.all { it in state.selectedFileIds }
    val totalInFolder = state.folderFileCounts[folderId] ?: folderFiles.size
    val hasActiveFilterOrQuery = state.folderCategoryFilter != MediaCategory.ALL ||
        state.folderSearchQuery.isNotBlank()

    LaunchedEffect(folderFiles, state.channelConfig.isConnected) {
        if (state.channelConfig.isConnected && folderFiles.isNotEmpty()) {
            onPrefetchThumbnails(folderFiles.take(25))
        }
    }

    BackHandler(enabled = state.selectionMode) {
        onClearSelection()
    }

    val listState = rememberLazyListState()
    LazyListPaginationEffect(
        listState = listState,
        state = state.pagedFolderFiles,
        prefetchThreshold = 5,
        onLoadMore = onLoadNextPage
    )

    var showSubfolderInput by remember { mutableStateOf(false) }
    var subfolderName by remember { mutableStateOf("") }
    var showRenameInput by remember { mutableStateOf(false) }
    var renameValue by remember(currentFolder?.name) { mutableStateOf(currentFolder?.name ?: "") }
    var confirmDelete by remember { mutableStateOf(false) }
    var movePickerOpen by remember { mutableStateOf(false) }
    var confirmBatchDelete by remember { mutableStateOf(false) }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(
                            text = currentFolder?.name ?: "Folder",
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${childFolders.size} folders · $totalInFolder files",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                },
                navigationIcon = {
                    IconButton(
                        onClick = {
                            if (state.selectionMode) onClearSelection() else onBack()
                        },
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("folder_back_button")
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
                    }
                },
                actions = {
                    if (folderFiles.isNotEmpty() || totalInFolder > 0) {
                        TextButton(
                            onClick = {
                                if (state.selectionMode) onClearSelection() else onEnterSelectionMode()
                            },
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .testTag("folder_toggle_selection_mode_button")
                        ) {
                            Text(if (state.selectionMode) "Done" else "Select", maxLines = 1, softWrap = false)
                        }
                    }
                    IconButton(
                        onClick = onUploadHere,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("folder_upload_button")
                    ) {
                        Icon(Icons.Outlined.Upload, contentDescription = "Upload to folder")
                    }
                }
            )
        }
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .consumeWindowInsets(padding),
            contentAlignment = Alignment.TopCenter
        ) {
            LazyColumn(
                state = listState,
                modifier = Modifier
                    .fillMaxSize()
                    .widthIn(max = 760.dp)
                    .imePadding(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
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
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.weight(1f)
                            ) {
                                OutlinedButton(
                                    onClick = { showSubfolderInput = !showSubfolderInput },
                                    modifier = Modifier.heightIn(min = 48.dp)
                                ) {
                                    Icon(Icons.Outlined.CreateNewFolder, contentDescription = null)
                                    Spacer(Modifier.width(6.dp))
                                    Text("Subfolder", maxLines = 1, softWrap = false)
                                }
                                if (currentFolder != null && currentFolder.id != "root") {
                                    OutlinedButton(
                                        onClick = { showRenameInput = !showRenameInput },
                                        modifier = Modifier.heightIn(min = 48.dp)
                                    ) {
                                        Icon(Icons.Outlined.Edit, contentDescription = null)
                                        Spacer(Modifier.width(6.dp))
                                        Text("Rename", maxLines = 1, softWrap = false)
                                    }
                                    OutlinedButton(
                                        onClick = { confirmDelete = true },
                                        modifier = Modifier.heightIn(min = 48.dp)
                                    ) {
                                        Icon(
                                            Icons.Outlined.Delete,
                                            contentDescription = "Delete folder",
                                            tint = MaterialTheme.colorScheme.error
                                        )
                                    }
                                }
                            }
                            Spacer(Modifier.width(8.dp))
                            ViewModeToggleButton(
                                viewMode = state.filesViewMode,
                                onChange = onSetViewMode
                            )
                        }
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
                                testTagPrefix = "folder_detail"
                            )
                        }
                    }
                }

                item {
                    VaultFilterSortHeader(
                        query = state.folderSearchQuery,
                        onQueryChange = onSearchQueryChange,
                        queryPlaceholder = "Search folder & subfolders...",
                        selectedCategory = state.folderCategoryFilter,
                        onCategoryChange = onCategoryFilterChange,
                        selectedSort = state.folderSort,
                        onSortChange = onSortChange,
                        testTagPrefix = "folder_detail",
                        showCategoryChips = true,
                        onResetFilters = {
                            onSearchQueryChange("")
                            onCategoryFilterChange(MediaCategory.ALL)
                            onSortChange(SortOption.NEWEST)
                        }
                    )
                    if (hasActiveFilterOrQuery && childFolders.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = "Searching recursively across ${currentFolder?.name ?: "folder"} and nested subfolders",
                            style = MaterialTheme.typography.labelSmall,
                            color = ext.skyAccentText,
                            modifier = Modifier.testTag("folder_recursive_search_badge")
                        )
                    }
                }

                if (showSubfolderInput) {
                    item {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(
                                value = subfolderName,
                                onValueChange = { subfolderName = it },
                                placeholder = { Text("Subfolder name") },
                                singleLine = true,
                                modifier = Modifier.weight(1f)
                            )
                            Spacer(Modifier.width(8.dp))
                            Button(
                                onClick = {
                                    if (subfolderName.isNotBlank()) {
                                        onCreateSubfolder(subfolderName.trim(), folderId)
                                        subfolderName = ""
                                        showSubfolderInput = false
                                    }
                                },
                                modifier = Modifier.heightIn(min = 48.dp)
                            ) {
                                Text("Create", maxLines = 1, softWrap = false)
                            }
                        }
                    }
                }

                if (showRenameInput) {
                    item {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(
                                value = renameValue,
                                onValueChange = { renameValue = it },
                                placeholder = { Text("New folder name") },
                                singleLine = true,
                                modifier = Modifier.weight(1f)
                            )
                            Spacer(Modifier.width(8.dp))
                            Button(
                                onClick = {
                                    if (renameValue.isNotBlank()) {
                                        onRenameFolder(folderId, renameValue.trim())
                                        showRenameInput = false
                                    }
                                },
                                modifier = Modifier.heightIn(min = 48.dp)
                            ) {
                                Text("Save", maxLines = 1, softWrap = false)
                            }
                        }
                    }
                }

                if (state.selectionMode && folderFiles.isNotEmpty()) {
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
                                        text = "${state.selectedFileIds.size} of ${folderFiles.size} loaded selected",
                                        style = MaterialTheme.typography.titleSmall,
                                        color = ext.skyAccentText
                                    )
                                    TextButton(
                                        onClick = { onSelectAll(folderFileIds) },
                                        modifier = Modifier.testTag("folder_select_all_button")
                                    ) {
                                        Icon(
                                            imageVector = if (allFolderFilesSelected) Icons.Outlined.Deselect else Icons.Outlined.SelectAll,
                                            contentDescription = null
                                        )
                                        Spacer(Modifier.width(4.dp))
                                        Text(if (allFolderFilesSelected) "Deselect All" else "Select All")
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
                                            .testTag("folder_batch_move_button")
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
                                            .testTag("folder_batch_hold_button")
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
                                            .testTag("folder_batch_unhold_button")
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
                                            .testTag("folder_batch_delete_button")
                                    ) {
                                        Icon(Icons.Outlined.Delete, contentDescription = null)
                                        Spacer(Modifier.width(4.dp))
                                        Text("Delete")
                                    }
                                }
                            }
                        }
                    }
                }

                if (childFolders.isNotEmpty() && !hasActiveFilterOrQuery) {
                    items(childFolders, key = { it.id }) { sub ->
                        FolderRowCard(
                            folder = sub,
                            fileCount = state.folderFileCounts[sub.id] ?: 0,
                            onClick = { onOpenFolder(sub) }
                        )
                    }
                }

                when {
                    state.pagedFolderFiles.isInitialLoading && folderFiles.isEmpty() -> {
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
                    folderFiles.isNotEmpty() -> {
                        val groupedSections = groupFilesByMonthYear(folderFiles, state.dateGroupingSource)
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
                                state = state.pagedFolderFiles,
                                onRetry = onRetryPage,
                                itemLabel = "files"
                            )
                        }
                    }
                    state.channelConfig.isConnected && (hasActiveFilterOrQuery || childFolders.isEmpty()) -> {
                        item {
                            VaultEmptyState(
                                title = if (hasActiveFilterOrQuery) "No Matching Files" else "This Folder is Empty",
                                description = if (hasActiveFilterOrQuery) {
                                    "Try a different category chip or search term."
                                } else {
                                    "Upload files or create subfolders inside this folder."
                                },
                                actionLabel = if (hasActiveFilterOrQuery) null else "Upload Here",
                                onAction = if (hasActiveFilterOrQuery) null else onUploadHere
                            )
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
            excludeFolderId = folderId,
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

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("Delete this folder?") },
            text = { Text("Files inside remain accessible in All Objects.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmDelete = false
                        onDeleteFolder(folderId)
                        onBack()
                    }
                ) {
                    Text("Delete", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmDelete = false }) {
                    Text("Cancel")
                }
            }
        )
    }
}
