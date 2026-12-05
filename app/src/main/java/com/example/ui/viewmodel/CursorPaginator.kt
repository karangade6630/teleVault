package com.example.ui.viewmodel

import com.example.data.model.PagedListState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

class CursorPaginator<T, C>(
    private val scope: CoroutineScope,
    private val defaultPageSize: Int = 50,
    private val keySelector: (T) -> String,
    private val cursorSelector: (T) -> C,
    private val pageLoader: suspend (C?, Int) -> Pair<List<T>, Boolean>
) {
    private val _state = MutableStateFlow(PagedListState<T>())
    val state: StateFlow<PagedListState<T>> = _state.asStateFlow()

    private val lock = Mutex()
    private var activeJob: Job? = null
    private var generation: Long = 0L

    fun loadInitial(showLoading: Boolean = true) {
        val nextGen = ++generation
        activeJob?.cancel()
        activeJob = scope.launch {
            lock.withLock {
                if (nextGen != generation) return@withLock
                val current = _state.value
                _state.value = current.copy(
                    isInitialLoading = showLoading || current.items.isEmpty(),
                    isLoadingMore = false,
                    error = null
                )
                try {
                    val (pageItems, hasMore) = pageLoader(null, defaultPageSize)
                    if (nextGen != generation) return@withLock
                    val deduped = dedupe(pageItems)
                    _state.value = PagedListState(
                        items = deduped,
                        isInitialLoading = false,
                        isLoadingMore = false,
                        hasMore = hasMore,
                        error = null,
                        totalLoaded = deduped.size
                    )
                } catch (cancel: CancellationException) {
                    throw cancel
                } catch (err: Exception) {
                    if (nextGen != generation) return@withLock
                    _state.value = _state.value.copy(
                        isInitialLoading = false,
                        isLoadingMore = false,
                        error = err.message ?: "Failed to load items."
                    )
                }
            }
        }
    }

    fun refreshPreservingCount(extraItems: Int = 0) {
        val nextGen = ++generation
        activeJob?.cancel()
        activeJob = scope.launch {
            lock.withLock {
                if (nextGen != generation) return@withLock
                val current = _state.value
                val targetLimit = maxOf(defaultPageSize, current.items.size + extraItems)
                try {
                    val (pageItems, hasMore) = pageLoader(null, targetLimit)
                    if (nextGen != generation) return@withLock
                    val deduped = dedupe(pageItems)
                    _state.value = PagedListState(
                        items = deduped,
                        isInitialLoading = false,
                        isLoadingMore = false,
                        hasMore = hasMore,
                        error = null,
                        totalLoaded = deduped.size
                    )
                } catch (cancel: CancellationException) {
                    throw cancel
                } catch (_: Exception) {
                    // Preserve existing loaded items on background refresh errors
                }
            }
        }
    }

    fun loadNextPage() {
        val snapshot = _state.value
        if (snapshot.isInitialLoading || snapshot.isLoadingMore || !snapshot.hasMore) return
        val lastItem = snapshot.items.lastOrNull() ?: return
        val nextGen = generation
        val cursor = cursorSelector(lastItem)

        scope.launch {
            lock.withLock {
                val cur = _state.value
                if (nextGen != generation || cur.isInitialLoading || cur.isLoadingMore || !cur.hasMore) {
                    return@withLock
                }
                _state.value = cur.copy(isLoadingMore = true, error = null)
                try {
                    val (nextItems, hasMore) = pageLoader(cursor, defaultPageSize)
                    if (nextGen != generation) return@withLock
                    val merged = mergeUnique(_state.value.items, nextItems)
                    _state.value = PagedListState(
                        items = merged,
                        isInitialLoading = false,
                        isLoadingMore = false,
                        hasMore = hasMore,
                        error = null,
                        totalLoaded = merged.size
                    )
                } catch (cancel: CancellationException) {
                    throw cancel
                } catch (err: Exception) {
                    if (nextGen != generation) return@withLock
                    _state.value = _state.value.copy(
                        isLoadingMore = false,
                        error = err.message ?: "Failed to load next page."
                    )
                }
            }
        }
    }

    fun retry() {
        if (_state.value.items.isEmpty()) {
            loadInitial(showLoading = true)
        } else {
            _state.value = _state.value.copy(error = null)
            loadNextPage()
        }
    }

    private fun dedupe(items: List<T>): List<T> {
        if (items.size <= 1) return items
        val seen = LinkedHashMap<String, T>(items.size)
        for (item in items) {
            seen.putIfAbsent(keySelector(item), item)
        }
        return seen.values.toList()
    }

    private fun mergeUnique(existing: List<T>, incoming: List<T>): List<T> {
        if (incoming.isEmpty()) return existing
        val seen = HashSet<String>(existing.size + incoming.size)
        val out = ArrayList<T>(existing.size + incoming.size)
        for (item in existing) {
            if (seen.add(keySelector(item))) {
                out.add(item)
            }
        }
        for (item in incoming) {
            if (seen.add(keySelector(item))) {
                out.add(item)
            }
        }
        return out
    }
}
