package com.example.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Sort
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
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
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.model.MediaCategory
import com.example.data.model.PagedListState
import com.example.data.model.SortOption
import com.example.ui.theme.LocalTeleVaultColors
import kotlinx.coroutines.flow.distinctUntilChanged

@Composable
fun LazyListPaginationEffect(
    listState: LazyListState,
    state: PagedListState<*>,
    canLoadRemoteMore: Boolean = false,
    remoteError: String? = null,
    prefetchThreshold: Int = 5,
    onLoadMore: () -> Unit
) {
    val latestLoadMore by rememberUpdatedState(onLoadMore)
    val canTriggerLocal = state.hasMore && !state.isLoadingMore && !state.isInitialLoading && state.error == null && state.items.isNotEmpty()
    val canTriggerRemote = !state.hasMore && canLoadRemoteMore && !state.isInitialLoading && state.error == null && remoteError == null
    val canTrigger = canTriggerLocal || canTriggerRemote

    LaunchedEffect(listState, canTrigger, state.items.size, state.hasMore, canLoadRemoteMore, prefetchThreshold) {
        if (!canTrigger) return@LaunchedEffect
        snapshotFlow {
            val layoutInfo = listState.layoutInfo
            val total = layoutInfo.totalItemsCount
            val lastVisible = layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            total > 0 && lastVisible >= (total - 1 - prefetchThreshold).coerceAtLeast(0)
        }
            .distinctUntilChanged()
            .collect { shouldTrigger ->
                if (shouldTrigger) {
                    latestLoadMore()
                }
            }
    }
}

@Composable
fun PagedListFooter(
    state: PagedListState<*>,
    onRetry: () -> Unit,
    itemLabel: String = "items",
    canLoadRemoteMore: Boolean = false,
    isLoadingRemoteMore: Boolean = false,
    remoteError: String? = null,
    onLoadRemoteMore: (() -> Unit)? = null
) {
    val ext = LocalTeleVaultColors.current
    val effectiveError = state.error ?: remoteError
    when {
        state.isLoadingMore || isLoadingRemoteMore -> {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 14.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
            ) {
                CircularProgressIndicator(
                    modifier = Modifier.size(18.dp),
                    strokeWidth = 2.dp
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    text = if (isLoadingRemoteMore) {
                        "Fetching next 50 items from Telegram..."
                    } else {
                        "Loading more $itemLabel..."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = ext.mutedText
                )
            }
        }
        !effectiveError.isNullOrBlank() -> {
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 8.dp),
                shape = MaterialTheme.shapes.medium,
                color = ext.roseBg,
                border = BorderStroke(1.dp, ext.roseBorder)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = effectiveError,
                        style = MaterialTheme.typography.bodySmall,
                        color = ext.roseText,
                        modifier = Modifier.weight(1f),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    TextButton(
                        onClick = onRetry,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("paged_retry_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Refresh,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(Modifier.width(4.dp))
                        Text("Retry")
                    }
                }
            }
        }
        !state.hasMore && canLoadRemoteMore && onLoadRemoteMore != null -> {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 8.dp),
                contentAlignment = Alignment.Center
            ) {
                OutlinedButton(
                    onClick = onLoadRemoteMore,
                    modifier = Modifier
                        .heightIn(min = 48.dp)
                        .testTag("paged_load_remote_more_button")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Refresh,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text("Load Next 50 from Telegram", maxLines = 1, softWrap = false)
                }
            }
        }
        !state.hasMore && state.items.isNotEmpty() -> {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 12.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "Showing all ${state.items.size} $itemLabel",
                    style = MaterialTheme.typography.labelSmall,
                    color = ext.mutedText
                )
            }
        }
    }
}

@Composable
fun VaultFilterSortHeader(
    query: String,
    onQueryChange: (String) -> Unit,
    queryPlaceholder: String,
    selectedCategory: MediaCategory,
    onCategoryChange: (MediaCategory) -> Unit,
    selectedSort: SortOption,
    onSortChange: (SortOption) -> Unit,
    testTagPrefix: String,
    showCategoryChips: Boolean = true,
    hasActiveExtraFilters: Boolean = false,
    onResetFilters: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    var sortMenuExpanded by remember { mutableStateOf(false) }
    val hasActiveFilterOrSort = query.isNotBlank() ||
        selectedCategory != MediaCategory.ALL ||
        selectedSort != SortOption.NEWEST ||
        hasActiveExtraFilters

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = onQueryChange,
                placeholder = { Text(queryPlaceholder, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                leadingIcon = {
                    Icon(Icons.Outlined.Search, contentDescription = null)
                },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(
                            onClick = { onQueryChange("") },
                            modifier = Modifier.testTag("${testTagPrefix}_clear_search")
                        ) {
                            Icon(Icons.Outlined.Close, contentDescription = "Clear search")
                        }
                    }
                },
                singleLine = true,
                modifier = Modifier
                    .weight(1f)
                    .testTag("${testTagPrefix}_search_input")
            )

            Box {
                OutlinedButton(
                    onClick = { sortMenuExpanded = true },
                    modifier = Modifier
                        .heightIn(min = 52.dp)
                        .testTag("${testTagPrefix}_sort_button")
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Outlined.Sort,
                        contentDescription = "Sort options",
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = selectedSort.label,
                        maxLines = 1,
                        softWrap = false,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                DropdownMenu(
                    expanded = sortMenuExpanded,
                    onDismissRequest = { sortMenuExpanded = false }
                ) {
                    SortOption.entries.forEach { option ->
                        DropdownMenuItem(
                            text = { Text(option.label) },
                            onClick = {
                                sortMenuExpanded = false
                                onSortChange(option)
                            },
                            modifier = Modifier.testTag("${testTagPrefix}_sort_${option.name.lowercase()}")
                        )
                    }
                }
            }
        }

        if (showCategoryChips) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                MediaCategory.entries.forEach { category ->
                    FilterChip(
                        selected = selectedCategory == category,
                        onClick = { onCategoryChange(category) },
                        label = {
                            Text(
                                text = category.label,
                                maxLines = 1,
                                softWrap = false
                            )
                        },
                        modifier = Modifier.testTag("${testTagPrefix}_cat_${category.name.lowercase()}")
                    )
                }
                if (onResetFilters != null && hasActiveFilterOrSort) {
                    TextButton(
                        onClick = onResetFilters,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("${testTagPrefix}_reset_filters")
                    ) {
                        Text("Reset", maxLines = 1, softWrap = false)
                    }
                }
            }
        } else if (onResetFilters != null && hasActiveFilterOrSort) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End
            ) {
                TextButton(
                    onClick = onResetFilters,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("${testTagPrefix}_reset_filters")
                ) {
                    Text("Reset filters", maxLines = 1, softWrap = false)
                }
            }
        }
    }
}
