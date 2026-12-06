package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.data.local.VaultFileEntity
import com.example.data.model.MediaCategory
import com.example.data.model.SortOption
import com.example.ui.components.DisconnectedChannelBanner
import com.example.ui.components.FileListRow
import com.example.ui.components.LazyListPaginationEffect
import com.example.ui.components.PagedListFooter
import com.example.ui.components.VaultEmptyState
import com.example.ui.components.VaultFilterSortHeader
import com.example.ui.theme.LocalTeleVaultColors
import com.example.ui.viewmodel.VaultUiState

@Composable
fun SearchScreen(
    state: VaultUiState,
    onQueryChange: (String) -> Unit,
    onCategoryChange: (MediaCategory) -> Unit,
    onSortChange: (SortOption) -> Unit,
    onLoadNextPage: () -> Unit,
    onRetryPage: () -> Unit,
    onOpenFile: (VaultFileEntity) -> Unit,
    onConfigureChannel: () -> Unit = {},
    onPrefetchThumbnails: (List<VaultFileEntity>) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    val results = state.pagedSearch.items

    LaunchedEffect(results, state.channelConfig.isConnected) {
        if (state.channelConfig.isConnected && results.isNotEmpty()) {
            onPrefetchThumbnails(results.take(25))
        }
    }

    val listState = rememberLazyListState()
    LazyListPaginationEffect(
        listState = listState,
        state = state.pagedSearch,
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
                    Text(
                        text = "Search",
                        style = MaterialTheme.typography.headlineMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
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

            LazyColumn(
                state = listState,
                modifier = Modifier
                    .fillMaxSize()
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
                    results.isEmpty() && state.channelConfig.isConnected -> {
                        item {
                            VaultEmptyState(
                                title = "No Matching Files",
                                description = "Try a different keyword or select another category chip."
                            )
                        }
                    }
                    results.isNotEmpty() -> {
                        item {
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = MaterialTheme.shapes.large,
                                color = MaterialTheme.colorScheme.surface,
                                border = BorderStroke(1.dp, ext.cardBorder)
                            ) {
                                Column {
                                    results.forEachIndexed { idx, file ->
                                        FileListRow(
                                            file = file,
                                            thumbnailPath = state.thumbnailPaths[file.id],
                                            dateSource = state.dateGroupingSource,
                                            onClick = { onOpenFile(file) }
                                        )
                                        if (idx < results.lastIndex) {
                                            HorizontalDivider(color = ext.cardBorder)
                                        }
                                    }
                                }
                            }
                        }
                        item {
                            PagedListFooter(
                                state = state.pagedSearch,
                                onRetry = onRetryPage,
                                itemLabel = "results"
                            )
                        }
                    }
                }
            }
        }
    }
}
