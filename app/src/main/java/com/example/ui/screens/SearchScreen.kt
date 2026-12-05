package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.data.local.VaultFileEntity
import com.example.data.model.FilesViewMode
import com.example.data.model.MediaCategory
import com.example.data.model.SortOption
import com.example.data.model.VaultFormatters
import com.example.ui.components.LazyListPaginationEffect
import com.example.ui.components.PagedListFooter
import com.example.ui.components.VaultEmptyState
import com.example.ui.components.VaultFilterSortHeader
import com.example.ui.components.ViewModeToggleButton
import com.example.ui.components.groupVaultFilesByMonthYear
import com.example.ui.components.groupedFileItems
import com.example.ui.theme.LocalTeleVaultColors
import com.example.ui.viewmodel.VaultUiState

@Composable
fun SearchScreen(
    state: VaultUiState,
    onQueryChange: (String) -> Unit,
    onCategoryChange: (MediaCategory) -> Unit,
    onSortChange: (SortOption) -> Unit,
    onSetViewMode: (FilesViewMode) -> Unit,
    onLoadNextPage: () -> Unit,
    onRetryPage: () -> Unit,
    onOpenFile: (VaultFileEntity) -> Unit,
    onToggleSelect: (String) -> Unit = {},
    onMoreFile: (VaultFileEntity) -> Unit = {},
    onPrefetchThumbnails: (List<VaultFileEntity>) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    val results = state.pagedSearch.items
    val groupedResults = remember(results, state.searchSort) {
        groupVaultFilesByMonthYear(results, state.searchSort)
    }
    val previewCandidates = remember(results, state.thumbnailPaths) {
        results.filter { file ->
            val cat = VaultFormatters.classifyMimeType(file.mimeType, file.fileName)
            val eligible = cat == MediaCategory.IMAGE ||
                cat == MediaCategory.VIDEO ||
                cat == MediaCategory.PDF ||
                cat == MediaCategory.DOCUMENT
            eligible && file.telegramMessageId != null && state.thumbnailPaths[file.id].isNullOrBlank()
        }.take(50)
    }

    LaunchedEffect(previewCandidates, state.channelConfig.isConnected) {
        if (state.channelConfig.isConnected && previewCandidates.isNotEmpty()) {
            onPrefetchThumbnails(previewCandidates)
        }
    }

    val canLoadRemoteMore = state.channelConfig.isConnected && !state.channelConfig.channelHistoryExhausted
    val listState = rememberLazyListState()
    LazyListPaginationEffect(
        listState = listState,
        state = state.pagedSearch,
        canLoadRemoteMore = canLoadRemoteMore,
        remoteError = state.remoteHistoryError,
        prefetchThreshold = 5,
        onLoadMore = onLoadNextPage
    )

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .widthIn(max = 760.dp)
        ) {
            Surface(
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, ext.cardBorder)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Search",
                            style = MaterialTheme.typography.headlineMedium,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        ViewModeToggleButton(
                            viewMode = state.filesViewMode,
                            onChange = onSetViewMode
                        )
                    }
                    Spacer(Modifier.height(10.dp))
                    VaultFilterSortHeader(
                        query = state.searchQuery,
                        onQueryChange = onQueryChange,
                        queryPlaceholder = "Search filenames, folders, or types...",
                        selectedCategory = state.searchCategory,
                        onCategoryChange = onCategoryChange,
                        selectedSort = state.searchSort,
                        onSortChange = onSortChange,
                        testTagPrefix = "search",
                        showCategoryChips = true,
                        onResetFilters = {
                            onQueryChange("")
                            onCategoryChange(MediaCategory.ALL)
                            onSortChange(SortOption.NEWEST)
                        }
                    )
                }
            }

            BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
                val gridColumns = when {
                    maxWidth >= 660.dp -> 5
                    maxWidth >= 480.dp -> 4
                    else -> 3
                }
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    when {
                        state.pagedSearch.isInitialLoading && results.isEmpty() -> {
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
                        results.isEmpty() -> {
                            item {
                                VaultEmptyState(
                                    title = "No Matching Files",
                                    description = "Try a different keyword or select another category chip."
                                )
                            }
                        }
                        else -> {
                            groupedFileItems(
                                keyPrefix = "search",
                                groups = groupedResults,
                                viewMode = state.filesViewMode,
                                gridColumns = gridColumns,
                                thumbnailPaths = state.thumbnailPaths,
                                selectionMode = state.selectionMode,
                                selectedIds = state.selectedFileIds,
                                onToggleSelect = onToggleSelect,
                                onFileClick = onOpenFile,
                                onMoreFile = onMoreFile
                            )
                            item {
                                PagedListFooter(
                                    state = state.pagedSearch,
                                    onRetry = onRetryPage,
                                    itemLabel = "results",
                                    canLoadRemoteMore = canLoadRemoteMore,
                                    isLoadingRemoteMore = state.loadingOlderRemote,
                                    remoteError = state.remoteHistoryError,
                                    onLoadRemoteMore = onLoadNextPage
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

