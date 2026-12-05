package com.example.ui.viewmodel

import android.app.Application
import android.net.Uri
import android.os.SystemClock
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.TeleVaultApplication
import com.example.data.local.SavedAuthConnectionSettings
import com.example.data.local.ScannedFileCursor
import com.example.data.local.ScannedPhoneFileEntity
import com.example.data.local.TransferCursor
import com.example.data.local.TransferJobEntity
import com.example.data.local.VaultFileCursor
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.model.FailedBackupItem
import com.example.data.model.FilesViewMode
import com.example.data.model.FolderBackupConfig
import com.example.data.model.FolderBackupStatus
import com.example.data.model.FolderScanState
import com.example.data.model.LiveBackupItem
import com.example.data.model.MediaCategory
import com.example.data.model.PagedListState
import com.example.data.model.SortOption
import com.example.data.model.TelegramChannelConfig
import com.example.data.model.ThemePreference
import com.example.data.model.TransferStatus
import com.example.data.model.UploadBatchSummary
import com.example.data.remote.BackendAuthClient
import com.example.data.remote.BackendHealthResult
import com.example.data.remote.CodeDeliveryChannel
import com.example.data.remote.DiscoveredChannel
import com.example.data.remote.MtprotoException
import com.example.data.repository.CacheSummary
import com.example.data.repository.PhoneLoginResult
import com.example.data.repository.PhoneSendCodeResult
import com.example.data.repository.VaultRepository
import com.example.util.runCatchingNonCancel
import com.example.worker.BackupWorkScheduler
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File

data class AuthConnectionConfig(
    val serverUrl: String = BackendAuthClient.configuredBuildBackendUrl(),
    val directEnabled: Boolean = false,
    val directApiId: String = "",
    val directApiHash: String = ""
) {
    val effectiveServerUrl: String
        get() = serverUrl.trim().ifBlank { BackendAuthClient.configuredBuildBackendUrl() }
}

sealed class OnboardingStep {
    data class PhoneEntry(val phone: String = "") : OnboardingStep()
    data class CodeVerification(
        val phone: String,
        val authTxId: String,
        val phoneCodeHash: String,
        val deliveryChannel: CodeDeliveryChannel = CodeDeliveryChannel.UNKNOWN,
        val nextType: String? = null,
        val timeoutSeconds: Int = 60,
        val deliveryHint: String? = null,
        val isDirectMode: Boolean = false
    ) : OnboardingStep()
    data class TwoFactorPassword(
        val phone: String,
        val authTxId: String,
        val isDirectMode: Boolean = false
    ) : OnboardingStep()
    data class ChannelSetup(
        val matchedChannel: DiscoveredChannel? = null,
        val existingChannels: List<DiscoveredChannel> = emptyList(),
        val suggestedTitle: String = "My Cloud Storage"
    ) : OnboardingStep()
}

data class VaultUiState(
    val folders: List<VaultFolderEntity> = emptyList(),
    val files: List<VaultFileEntity> = emptyList(),
    val trashedFiles: List<VaultFileEntity> = emptyList(),
    val transfers: List<TransferJobEntity> = emptyList(),
    val themePreference: ThemePreference = ThemePreference.SYSTEM,
    val channelConfig: TelegramChannelConfig = TelegramChannelConfig(),
    val metadataLimit: Int = 200,
    val lastSyncAt: Long? = null,
    val cacheSummary: CacheSummary = CacheSummary(),
    val selectionMode: Boolean = false,
    val selectedFileIds: Set<String> = emptySet(),
    val searchCategory: MediaCategory = MediaCategory.ALL,
    val searchQuery: String = "",
    val searchSort: SortOption = SortOption.NEWEST,
    val syncing: Boolean = false,
    val statusBanner: String? = null,
    val errorBanner: String? = null,
    val onboardingStep: OnboardingStep = OnboardingStep.PhoneEntry(),
    val authBusy: Boolean = false,
    val authError: String? = null,
    val hasBackendAuthUrl: Boolean = false,
    val authConnectionConfig: AuthConnectionConfig = AuthConnectionConfig(),
    val backendHealth: BackendHealthResult? = null,
    val backendProbeBusy: Boolean = false,
    val backupConfig: FolderBackupConfig = FolderBackupConfig(),
    val backupStatus: FolderBackupStatus = FolderBackupStatus(),
    val failedBackupItems: List<FailedBackupItem> = emptyList(),
    val thumbnailPaths: Map<String, String> = emptyMap(),
    val pagedFiles: PagedListState<VaultFileEntity> = PagedListState(),
    val pagedFolderFiles: PagedListState<VaultFileEntity> = PagedListState(),
    val pagedSearch: PagedListState<VaultFileEntity> = PagedListState(),
    val pagedTransfers: PagedListState<TransferJobEntity> = PagedListState(),
    val pagedScannedFiles: PagedListState<ScannedPhoneFileEntity> = PagedListState(),
    val filesViewMode: FilesViewMode = FilesViewMode.LIST,
    val filesCategoryFilter: MediaCategory = MediaCategory.ALL,
    val filesSearchQuery: String = "",
    val filesSort: SortOption = SortOption.NEWEST,
    val activeFolderId: String = "root",
    val folderCategoryFilter: MediaCategory = MediaCategory.ALL,
    val folderSearchQuery: String = "",
    val folderSort: SortOption = SortOption.NEWEST,
    val transfersSort: SortOption = SortOption.NEWEST,
    val transfersSearchQuery: String = "",
    val transfersStatusFilter: TransferStatus? = null,
    val scannedPreviewFolderUri: String? = null,
    val scannedCategoryFilter: MediaCategory = MediaCategory.ALL,
    val scannedSearchQuery: String = "",
    val scannedSort: SortOption = SortOption.NEWEST,
    val categoryCounts: Map<MediaCategory, Int> = emptyMap(),
    val categoryBytes: Map<MediaCategory, Long> = emptyMap(),
    val folderFileCounts: Map<String, Int> = emptyMap(),
    val totalActiveFiles: Int = 0,
    val trashedCount: Int = 0,
    val hasFinishedTransfers: Boolean = false,
    val uploadBatchSummary: UploadBatchSummary = UploadBatchSummary(),
    val liveBackupItems: List<LiveBackupItem> = emptyList()
)

@OptIn(FlowPreview::class)
class VaultViewModel(application: Application) : AndroidViewModel(application) {
    private val repository: VaultRepository =
        (application as TeleVaultApplication).repository

    private val selectionMode = MutableStateFlow(false)
    private val selectedFileIds = MutableStateFlow<Set<String>>(emptySet())
    private val searchCategory = MutableStateFlow(MediaCategory.ALL)
    private val searchQuery = MutableStateFlow("")
    private val searchSort = MutableStateFlow(SortOption.NEWEST)
    private val syncing = MutableStateFlow(false)
    private val statusBanner = MutableStateFlow<String?>(null)
    private val errorBanner = MutableStateFlow<String?>(null)
    private val cacheSummary = MutableStateFlow(CacheSummary())
    private val onboardingStep = MutableStateFlow<OnboardingStep>(OnboardingStep.PhoneEntry())
    private val authBusy = MutableStateFlow(false)
    private val authError = MutableStateFlow<String?>(null)
    private val backendHealth = MutableStateFlow<BackendHealthResult?>(null)
    private val backendProbeBusy = MutableStateFlow(false)

    private val filesViewMode = MutableStateFlow(FilesViewMode.LIST)
    private val filesCategoryFilter = MutableStateFlow(MediaCategory.ALL)
    private val filesSearchQuery = MutableStateFlow("")
    private val filesSort = MutableStateFlow(SortOption.NEWEST)

    private val activeFolderId = MutableStateFlow("root")
    private val folderCategoryFilter = MutableStateFlow(MediaCategory.ALL)
    private val folderSearchQuery = MutableStateFlow("")
    private val folderSort = MutableStateFlow(SortOption.NEWEST)

    private val transfersSort = MutableStateFlow(SortOption.NEWEST)
    private val transfersSearchQuery = MutableStateFlow("")
    private val transfersStatusFilter = MutableStateFlow<TransferStatus?>(null)

    private val scannedPreviewFolderUri = MutableStateFlow<String?>(null)
    private val scannedCategoryFilter = MutableStateFlow(MediaCategory.ALL)
    private val scannedSearchQuery = MutableStateFlow("")
    private val scannedSort = MutableStateFlow(SortOption.NEWEST)

    private var lastResumeScanElapsedMs: Long = 0L

    private val filesPaginator = CursorPaginator<VaultFileEntity, VaultFileCursor>(
        scope = viewModelScope,
        keySelector = { it.id },
        cursorSelector = {
            VaultFileCursor(
                id = it.id,
                fileName = it.fileName,
                category = it.category,
                fileSize = it.fileSize,
                uploadedAt = it.uploadedAt
            )
        },
        pageLoader = { cursor ->
            repository.loadFilesPage(
                folderIds = null,
                category = filesCategoryFilter.value,
                searchQuery = filesSearchQuery.value,
                sortOption = filesSort.value,
                cursor = cursor
            )
        }
    )

    private val folderDetailPaginator = CursorPaginator<VaultFileEntity, VaultFileCursor>(
        scope = viewModelScope,
        keySelector = { it.id },
        cursorSelector = {
            VaultFileCursor(
                id = it.id,
                fileName = it.fileName,
                category = it.category,
                fileSize = it.fileSize,
                uploadedAt = it.uploadedAt
            )
        },
        pageLoader = { cursor ->
            val recursive = folderSearchQuery.value.isNotBlank() ||
                folderCategoryFilter.value != MediaCategory.ALL
            repository.loadFilesPage(
                folderIds = listOf(activeFolderId.value),
                includeSubfolders = recursive,
                category = folderCategoryFilter.value,
                searchQuery = folderSearchQuery.value,
                sortOption = folderSort.value,
                cursor = cursor
            )
        }
    )

    private val searchPaginator = CursorPaginator<VaultFileEntity, VaultFileCursor>(
        scope = viewModelScope,
        keySelector = { it.id },
        cursorSelector = {
            VaultFileCursor(
                id = it.id,
                fileName = it.fileName,
                category = it.category,
                fileSize = it.fileSize,
                uploadedAt = it.uploadedAt
            )
        },
        pageLoader = { cursor ->
            repository.loadFilesPage(
                folderIds = null,
                category = searchCategory.value,
                searchQuery = searchQuery.value,
                sortOption = searchSort.value,
                cursor = cursor
            )
        }
    )

    private val transfersPaginator = CursorPaginator<TransferJobEntity, TransferCursor>(
        scope = viewModelScope,
        keySelector = { it.id },
        cursorSelector = {
            TransferCursor(
                id = it.id,
                fileName = it.fileName,
                mimeType = it.mimeType,
                fileSize = it.fileSize,
                updatedAt = it.updatedAt
            )
        },
        pageLoader = { cursor ->
            repository.loadTransfersPage(
                statusFilter = transfersStatusFilter.value,
                searchQuery = transfersSearchQuery.value,
                sortOption = transfersSort.value,
                cursor = cursor
            )
        }
    )

    private val scannedFilesPaginator = CursorPaginator<ScannedPhoneFileEntity, ScannedFileCursor>(
        scope = viewModelScope,
        keySelector = { it.signature },
        cursorSelector = {
            ScannedFileCursor(
                signature = it.signature,
                fileName = it.fileName,
                category = it.category,
                fileSize = it.fileSize,
                lastModified = it.lastModified
            )
        },
        pageLoader = { cursor ->
            val folderUri = scannedPreviewFolderUri.value
            if (folderUri.isNullOrBlank()) {
                emptyList<ScannedPhoneFileEntity>() to false
            } else {
                val allowed = repository.getCurrentBackupConfig()
                    .folders
                    .firstOrNull { it.uriString == folderUri }
                    ?.filters
                    ?.allowedCategories()
                repository.loadScannedFilesPage(
                    folderUriString = folderUri,
                    allowedCategories = allowed,
                    categoryFilter = scannedCategoryFilter.value,
                    searchQuery = scannedSearchQuery.value,
                    sortOption = scannedSort.value,
                    cursor = cursor
                )
            }
        }
    )

    private val combinedBackupStatus = combine(
        repository.backupStatusFlow,
        BackupWorkScheduler.observeImmediateRunning(application)
    ) { repoStatus, workActive ->
        when {
            repoStatus.scanning || repoStatus.running -> repoStatus
            workActive && !repoStatus.cancelled -> repoStatus.copy(
                running = true,
                backgroundActive = true,
                message = repoStatus.message ?: "Background folder backup queued..."
            )
            else -> repoStatus
        }
    }

    init {
        viewModelScope.launch {
            repository.ensureRootFolder()
            refreshCacheSummary()
            val restored = repository.restoreSavedSessionIfPresent()
            if (restored?.isConnected == true) {
                launch { runCatchingNonCancel { repository.prefetchThumbnails() } }
            }
        }

        // Initial page loads
        filesPaginator.loadInitial(showLoading = true)
        folderDetailPaginator.loadInitial(showLoading = true)
        searchPaginator.loadInitial(showLoading = true)
        transfersPaginator.loadInitial(showLoading = true)

        // Reactive refreshes for All Files
        viewModelScope.launch {
            combine(
                filesCategoryFilter,
                filesSort,
                filesSearchQuery.debounce(250L).distinctUntilChanged(),
                repository.totalActiveFileCount
            ) { _, _, _, _ -> Unit }
                .drop(1)
                .collect {
                    filesPaginator.loadInitial(showLoading = false)
                }
        }

        // Reactive refreshes for Folder Detail
        viewModelScope.launch {
            combine(
                activeFolderId,
                folderCategoryFilter,
                folderSort,
                folderSearchQuery.debounce(250L).distinctUntilChanged(),
                repository.folderFileCounts
            ) { _, _, _, _, _ -> Unit }
                .drop(1)
                .collect {
                    folderDetailPaginator.loadInitial(showLoading = false)
                }
        }

        // Reactive refreshes for Search
        viewModelScope.launch {
            combine(
                searchCategory,
                searchSort,
                searchQuery.debounce(250L).distinctUntilChanged(),
                repository.totalActiveFileCount
            ) { _, _, _, _ -> Unit }
                .drop(1)
                .collect {
                    searchPaginator.loadInitial(showLoading = false)
                }
        }

        // Reactive refreshes for Transfers
        viewModelScope.launch {
            combine(
                transfersStatusFilter,
                transfersSort,
                transfersSearchQuery.debounce(250L).distinctUntilChanged(),
                repository.transferMutationToken
            ) { _, _, _, _ -> Unit }
                .drop(1)
                .collect {
                    transfersPaginator.loadInitial(showLoading = false)
                }
        }

        // Reactive refreshes for Scanned Phone Folder Preview
        viewModelScope.launch {
            combine(
                scannedPreviewFolderUri,
                scannedCategoryFilter,
                scannedSort,
                scannedSearchQuery.debounce(250L).distinctUntilChanged(),
                repository.backupConfig
            ) { uri, _, _, _, _ -> uri }
                .drop(1)
                .collect { uri ->
                    if (!uri.isNullOrBlank()) {
                        scannedFilesPaginator.loadInitial(showLoading = false)
                    }
                }
        }
    }

    private data class CoreCollections(
        val folders: List<VaultFolderEntity>,
        val recentFiles: List<VaultFileEntity>,
        val trashed: List<VaultFileEntity>,
        val activeTransfers: List<TransferJobEntity>,
        val theme: ThemePreference
    )

    private data class AggregatesSnapshot(
        val categoryCounts: Map<MediaCategory, Int>,
        val categoryBytes: Map<MediaCategory, Long>,
        val folderFileCounts: Map<String, Int>,
        val totalActiveFiles: Int,
        val trashedCount: Int,
        val hasFinishedTransfers: Boolean
    )

    private data class PagedSnapshot(
        val pagedFiles: PagedListState<VaultFileEntity>,
        val pagedFolderFiles: PagedListState<VaultFileEntity>,
        val pagedSearch: PagedListState<VaultFileEntity>,
        val pagedTransfers: PagedListState<TransferJobEntity>,
        val pagedScannedFiles: PagedListState<ScannedPhoneFileEntity>
    )

    private data class FilesFilterSnapshot(
        val viewMode: FilesViewMode,
        val category: MediaCategory,
        val query: String,
        val sort: SortOption
    )

    private data class FolderFilterSnapshot(
        val folderId: String,
        val category: MediaCategory,
        val query: String,
        val sort: SortOption
    )

    private data class TransfersFilterSnapshot(
        val searchSort: SortOption,
        val transfersSort: SortOption,
        val transfersQuery: String,
        val transfersStatus: TransferStatus?
    )

    private data class ScannedFilterSnapshot(
        val folderUri: String?,
        val category: MediaCategory,
        val query: String,
        val sort: SortOption
    )

    private data class FilterSnapshot(
        val files: FilesFilterSnapshot,
        val folder: FolderFilterSnapshot,
        val transfers: TransfersFilterSnapshot,
        val scanned: ScannedFilterSnapshot
    )

    private data class SettingsData(
        val channel: TelegramChannelConfig,
        val metadataLimit: Int,
        val lastSyncAt: Long?,
        val cacheSummary: CacheSummary,
        val backupConfig: FolderBackupConfig,
        val failedBackupItems: List<FailedBackupItem>,
        val authConnection: SavedAuthConnectionSettings
    )

    private data class AuthTransient(
        val step: OnboardingStep,
        val busy: Boolean,
        val error: String?,
        val health: BackendHealthResult?,
        val probeBusy: Boolean
    )

    private data class TransientUi(
        val selectionMode: Boolean,
        val selectedIds: Set<String>,
        val category: MediaCategory,
        val query: String,
        val syncing: Boolean,
        val status: String?,
        val error: String?
    )

    private data class LiveSnapshot(
        val backupStatus: FolderBackupStatus,
        val thumbnailPaths: Map<String, String>,
        val uploadBatchSummary: UploadBatchSummary,
        val liveBackupItems: List<LiveBackupItem>
    )

    private val coreFlow = combine(
        repository.folders,
        repository.recentFiles,
        repository.trashedFiles,
        repository.activeTransfers,
        repository.themePreference
    ) { folders, recentFiles, trashed, activeTransfers, theme ->
        CoreCollections(folders, recentFiles, trashed, activeTransfers, theme)
    }

    private val aggregatesFlow = combine(
        repository.categoryAggregates,
        repository.folderFileCounts,
        repository.totalActiveFileCount,
        repository.trashedCount,
        repository.finishedTransferCount
    ) { catAggs, folderCounts, totalActive, trashed, finishedTransfers ->
        val countsMap = mutableMapOf<MediaCategory, Int>()
        val bytesMap = mutableMapOf<MediaCategory, Long>()
        for (agg in catAggs) {
            val cat = runCatchingNonCancel { MediaCategory.valueOf(agg.category) }
                .getOrDefault(MediaCategory.OTHER)
            countsMap[cat] = (countsMap[cat] ?: 0) + agg.itemCount
            bytesMap[cat] = (bytesMap[cat] ?: 0L) + agg.totalBytes
        }
        AggregatesSnapshot(
            categoryCounts = countsMap,
            categoryBytes = bytesMap,
            folderFileCounts = folderCounts.associate { it.folderId to it.fileCount },
            totalActiveFiles = totalActive,
            trashedCount = trashed,
            hasFinishedTransfers = finishedTransfers > 0
        )
    }

    private val pagedFlow = combine(
        filesPaginator.state,
        folderDetailPaginator.state,
        searchPaginator.state,
        transfersPaginator.state,
        scannedFilesPaginator.state
    ) { pFiles, pFolder, pSearch, pTransfers, pScanned ->
        PagedSnapshot(pFiles, pFolder, pSearch, pTransfers, pScanned)
    }

    private val filesFilterFlow = combine(
        filesViewMode,
        filesCategoryFilter,
        filesSearchQuery,
        filesSort
    ) { viewMode, category, query, sort ->
        FilesFilterSnapshot(viewMode, category, query, sort)
    }

    private val folderFilterFlow = combine(
        activeFolderId,
        folderCategoryFilter,
        folderSearchQuery,
        folderSort
    ) { folderId, category, query, sort ->
        FolderFilterSnapshot(folderId, category, query, sort)
    }

    private val transfersFilterFlow = combine(
        searchSort,
        transfersSort,
        transfersSearchQuery,
        transfersStatusFilter
    ) { sSort, tSort, tQuery, tStatus ->
        TransfersFilterSnapshot(sSort, tSort, tQuery, tStatus)
    }

    private val scannedFilterFlow = combine(
        scannedPreviewFolderUri,
        scannedCategoryFilter,
        scannedSearchQuery,
        scannedSort
    ) { uri, cat, query, sort ->
        ScannedFilterSnapshot(uri, cat, query, sort)
    }

    private val filterStateFlow = combine(
        filesFilterFlow,
        folderFilterFlow,
        transfersFilterFlow,
        scannedFilterFlow
    ) { f, fld, tx, sc ->
        FilterSnapshot(f, fld, tx, sc)
    }

    private val settingsFlow = combine(
        repository.channelConfig,
        repository.metadataLimit,
        repository.lastSyncAt,
        cacheSummary,
        combine(
            repository.backupConfig,
            repository.failedBackupItems,
            repository.authConnectionSettings
        ) { backupCfg, failed, authConn ->
            Triple(backupCfg, failed, authConn)
        }
    ) { channel, limit, lastSync, cache, (backupCfg, failedItems, authConn) ->
        SettingsData(channel, limit, lastSync, cache, backupCfg, failedItems, authConn)
    }

    private val authBaseFlow = combine(
        onboardingStep,
        authBusy,
        authError
    ) { step, busy, err ->
        Triple(step, busy, err)
    }

    private val authProbeFlow = combine(
        backendHealth,
        backendProbeBusy
    ) { health, probeBusy ->
        health to probeBusy
    }

    private val authFlow = combine(authBaseFlow, authProbeFlow) { (step, busy, err), (health, probeBusy) ->
        AuthTransient(step, busy, err, health, probeBusy)
    }

    private val transientFlow = combine(
        selectionMode,
        selectedFileIds,
        searchCategory,
        searchQuery,
        syncing
    ) { selMode, selected, cat, query, isSyncing ->
        TransientUi(selMode, selected, cat, query, isSyncing, null, null)
    }.combine(statusBanner) { t, s ->
        t.copy(status = s)
    }.combine(errorBanner) { t, e ->
        t.copy(error = e)
    }

    private val liveFlow = combine(
        combinedBackupStatus,
        repository.thumbnailPaths,
        repository.uploadBatchSummaryFlow,
        repository.liveBackupItemsFlow
    ) { bStatus, thumbs, batch, live ->
        LiveSnapshot(bStatus, thumbs, batch, live)
    }

    val uiState: StateFlow<VaultUiState> = combine(
        coreFlow,
        combine(aggregatesFlow, pagedFlow, filterStateFlow) { agg, paged, filters ->
            Triple(agg, paged, filters)
        },
        settingsFlow,
        combine(authFlow, transientFlow) { auth, tr -> auth to tr },
        liveFlow
    ) { core, (agg, paged, filters), settings, (auth, transient), live ->
        VaultUiState(
            folders = core.folders,
            files = core.recentFiles,
            trashedFiles = core.trashed,
            transfers = core.activeTransfers,
            themePreference = core.theme,
            channelConfig = settings.channel,
            metadataLimit = settings.metadataLimit,
            lastSyncAt = settings.lastSyncAt,
            cacheSummary = settings.cacheSummary,
            selectionMode = transient.selectionMode,
            selectedFileIds = transient.selectedIds,
            searchCategory = transient.category,
            searchQuery = transient.query,
            searchSort = filters.transfers.searchSort,
            syncing = transient.syncing,
            statusBanner = transient.status,
            errorBanner = transient.error,
            onboardingStep = auth.step,
            authBusy = auth.busy,
            authError = auth.error,
            hasBackendAuthUrl = settings.authConnection.serverUrl.isNotBlank() ||
                settings.authConnection.directEnabled ||
                repository.isBackendConfigured(),
            authConnectionConfig = AuthConnectionConfig(
                serverUrl = settings.authConnection.serverUrl.ifBlank {
                    BackendAuthClient.configuredBuildBackendUrl()
                },
                directEnabled = settings.authConnection.directEnabled,
                directApiId = settings.authConnection.directApiId,
                directApiHash = settings.authConnection.directApiHash
            ),
            backendHealth = auth.health,
            backendProbeBusy = auth.probeBusy,
            backupConfig = settings.backupConfig,
            backupStatus = live.backupStatus,
            failedBackupItems = settings.failedBackupItems,
            thumbnailPaths = live.thumbnailPaths,
            pagedFiles = paged.pagedFiles,
            pagedFolderFiles = paged.pagedFolderFiles,
            pagedSearch = paged.pagedSearch,
            pagedTransfers = paged.pagedTransfers,
            pagedScannedFiles = paged.pagedScannedFiles,
            filesViewMode = filters.files.viewMode,
            filesCategoryFilter = filters.files.category,
            filesSearchQuery = filters.files.query,
            filesSort = filters.files.sort,
            activeFolderId = filters.folder.folderId,
            folderCategoryFilter = filters.folder.category,
            folderSearchQuery = filters.folder.query,
            folderSort = filters.folder.sort,
            transfersSort = filters.transfers.transfersSort,
            transfersSearchQuery = filters.transfers.transfersQuery,
            transfersStatusFilter = filters.transfers.transfersStatus,
            scannedPreviewFolderUri = filters.scanned.folderUri,
            scannedCategoryFilter = filters.scanned.category,
            scannedSearchQuery = filters.scanned.query,
            scannedSort = filters.scanned.sort,
            categoryCounts = agg.categoryCounts,
            categoryBytes = agg.categoryBytes,
            folderFileCounts = agg.folderFileCounts,
            totalActiveFiles = agg.totalActiveFiles,
            trashedCount = agg.trashedCount,
            hasFinishedTransfers = agg.hasFinishedTransfers,
            uploadBatchSummary = live.uploadBatchSummary,
            liveBackupItems = live.liveBackupItems
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000),
        initialValue = VaultUiState(hasBackendAuthUrl = repository.isBackendConfigured())
    )

    fun observeFile(fileId: String): Flow<VaultFileEntity?> = repository.observeFile(fileId)

    fun setThemePreference(mode: ThemePreference) {
        viewModelScope.launch { repository.setThemePreference(mode) }
    }

    fun setFilesViewMode(mode: FilesViewMode) {
        filesViewMode.value = mode
    }

    fun setFilesCategoryFilter(category: MediaCategory) {
        filesCategoryFilter.value = category
    }

    fun setFilesSearchQuery(query: String) {
        filesSearchQuery.value = query
    }

    fun setFilesSort(sort: SortOption) {
        filesSort.value = sort
    }

    fun loadNextFilesPage() = filesPaginator.loadNextPage()
    fun retryFilesPage() = filesPaginator.retry()

    fun openFolderDetail(folderId: String) {
        if (activeFolderId.value != folderId) {
            folderCategoryFilter.value = MediaCategory.ALL
            folderSearchQuery.value = ""
            activeFolderId.value = folderId
        } else {
            folderDetailPaginator.loadInitial(showLoading = false)
        }
    }

    fun setFolderCategoryFilter(category: MediaCategory) {
        folderCategoryFilter.value = category
    }

    fun setFolderSearchQuery(query: String) {
        folderSearchQuery.value = query
    }

    fun setFolderSort(sort: SortOption) {
        folderSort.value = sort
    }

    fun loadNextFolderFilesPage() = folderDetailPaginator.loadNextPage()
    fun retryFolderFilesPage() = folderDetailPaginator.retry()

    fun setSearchCategory(category: MediaCategory) {
        searchCategory.value = category
    }

    fun setSearchQuery(query: String) {
        searchQuery.value = query
    }

    fun setSearchSort(sort: SortOption) {
        searchSort.value = sort
    }

    fun loadNextSearchPage() = searchPaginator.loadNextPage()
    fun retrySearchPage() = searchPaginator.retry()

    fun setTransfersSort(sort: SortOption) {
        transfersSort.value = sort
    }

    fun setTransfersSearchQuery(query: String) {
        transfersSearchQuery.value = query
    }

    fun setTransfersStatusFilter(status: TransferStatus?) {
        transfersStatusFilter.value = status
    }

    fun loadNextTransfersPage() = transfersPaginator.loadNextPage()
    fun retryTransfersPage() = transfersPaginator.retry()

    fun openScannedPreview(folderUri: String) {
        scannedCategoryFilter.value = MediaCategory.ALL
        scannedSearchQuery.value = ""
        scannedSort.value = SortOption.NEWEST
        scannedPreviewFolderUri.value = folderUri
        scannedFilesPaginator.loadInitial(showLoading = true)
    }

    fun closeScannedPreview() {
        scannedPreviewFolderUri.value = null
    }

    fun setScannedCategoryFilter(category: MediaCategory) {
        scannedCategoryFilter.value = category
    }

    fun setScannedSearchQuery(query: String) {
        scannedSearchQuery.value = query
    }

    fun setScannedSort(sort: SortOption) {
        scannedSort.value = sort
    }

    fun loadNextScannedPage() = scannedFilesPaginator.loadNextPage()
    fun retryScannedPage() = scannedFilesPaginator.retry()

    fun clearBanners() {
        statusBanner.value = null
        errorBanner.value = null
    }

    fun prepareAuthOnboarding() {
        authError.value = null
        viewModelScope.launch {
            val cfg = repository.channelConfig.first()
            val hasValidSession = repository.hasValidSignedInSession()
            if (hasValidSession) {
                onboardingStep.value = OnboardingStep.ChannelSetup()
                authBusy.value = true
                runCatchingNonCancel { repository.discoverOwnedPrivateChannels() }
                    .onSuccess { discovery ->
                        onboardingStep.value = OnboardingStep.ChannelSetup(
                            matchedChannel = discovery.matchedDefault,
                            existingChannels = discovery.channels,
                            suggestedTitle = "My Cloud Storage"
                        )
                    }
                    .onFailure { err ->
                        if (err is MtprotoException && err.code == "SESSION_EXPIRED") {
                            onboardingStep.value = OnboardingStep.PhoneEntry(cfg.phone)
                        }
                        authError.value = err.message
                            ?: "Unable to scan your existing channels right now. You can create a new private channel or tap Refresh Existing Channels."
                    }
                authBusy.value = false
            } else {
                onboardingStep.value = OnboardingStep.PhoneEntry(cfg.phone)
                val conn = repository.authConnectionSettings.first()
                if (!conn.directEnabled) {
                    launch { checkHostedBackendHealth() }
                }
            }
        }
    }

    private suspend fun checkHostedBackendHealth() {
        if (backendProbeBusy.value) return
        backendProbeBusy.value = true
        try {
            val savedConn = repository.authConnectionSettings.first()
            val candidate = savedConn.serverUrl.ifBlank { BackendAuthClient.configuredBuildBackendUrl() }
            val health = repository.checkBackendHealth(candidate)
            backendHealth.value = health
        } finally {
            backendProbeBusy.value = false
        }
    }

    fun testBackendConnection(serverUrl: String) {
        viewModelScope.launch {
            backendProbeBusy.value = true
            authError.value = null
            val currentConn = repository.authConnectionSettings.first()
            val normalized = BackendAuthClient.normalizeServerUrl(serverUrl)
                .ifBlank { BackendAuthClient.DEFAULT_BACKEND_URL }
            repository.saveAuthConnectionSettings(
                serverUrl = normalized,
                directEnabled = false,
                directApiId = currentConn.directApiId,
                directApiHash = currentConn.directApiHash
            )
            val result = repository.checkBackendHealth(normalized)
            backendHealth.value = result
            if (result.reachable && result.telegramConfigured) {
                statusBanner.value = "Connected to auth server (${result.latencyMs}ms)."
            } else if (!result.errorMessage.isNullOrBlank()) {
                authError.value = result.errorMessage
            }
            backendProbeBusy.value = false
        }
    }

    fun refreshDiscoveryChannels() {
        viewModelScope.launch {
            authBusy.value = true
            authError.value = null
            val savedPhone = repository.channelConfig.first().phone
            runCatchingNonCancel { repository.discoverOwnedPrivateChannels() }
                .onSuccess { discovery ->
                    onboardingStep.value = OnboardingStep.ChannelSetup(
                        matchedChannel = discovery.matchedDefault,
                        existingChannels = discovery.channels,
                        suggestedTitle = "My Cloud Storage"
                    )
                }
                .onFailure { err ->
                    if (err is MtprotoException && err.code == "SESSION_EXPIRED") {
                        onboardingStep.value = OnboardingStep.PhoneEntry(savedPhone)
                    }
                    authError.value = err.message
                        ?: "Unable to refresh your Telegram channels right now."
                }
            authBusy.value = false
        }
    }

    fun resetToPhoneEntry() {
        authError.value = null
        val currentPhone = when (val s = onboardingStep.value) {
            is OnboardingStep.CodeVerification -> s.phone
            is OnboardingStep.TwoFactorPassword -> s.phone
            is OnboardingStep.PhoneEntry -> s.phone
            else -> ""
        }
        onboardingStep.value = OnboardingStep.PhoneEntry(currentPhone)
    }

    fun saveAuthConnectionSettings(
        serverUrl: String,
        directEnabled: Boolean,
        directApiId: String,
        directApiHash: String
    ) {
        viewModelScope.launch {
            runCatchingNonCancel {
                repository.saveAuthConnectionSettings(serverUrl, directEnabled, directApiId, directApiHash)
            }.onSuccess {
                authError.value = null
                if (directEnabled) {
                    statusBanner.value = "Saved Direct On-Device Login settings."
                } else if (serverUrl.isNotBlank()) {
                    testBackendConnection(serverUrl)
                } else {
                    statusBanner.value = "Saved Auth Server settings."
                }
            }.onFailure { err ->
                authError.value = err.message ?: "Failed to save connection settings."
            }
        }
    }

    fun sendPhoneCode(rawPhone: String, forceSms: Boolean = false) {
        val cleanPhone = BackendAuthClient.normalizePhoneNumber(rawPhone).ifBlank { rawPhone.trim() }
        if (!cleanPhone.startsWith("+") || cleanPhone.length < 8) {
            authError.value = "Enter your phone number in international format (e.g. +15550102345)."
            return
        }
        viewModelScope.launch {
            authBusy.value = true
            authError.value = null
            runCatchingNonCancel { repository.sendPhoneCode(cleanPhone, forceSms) }
                .onSuccess { res ->
                    when (res) {
                        is PhoneSendCodeResult.CodeSent -> {
                            onboardingStep.value = OnboardingStep.CodeVerification(
                                phone = cleanPhone,
                                authTxId = res.info.authTxId,
                                phoneCodeHash = res.info.phoneCodeHash,
                                deliveryChannel = res.info.deliveryChannel,
                                nextType = res.info.nextType,
                                timeoutSeconds = res.info.timeoutSeconds,
                                deliveryHint = res.info.deliveryHint,
                                isDirectMode = res.info.isDirectMode
                            )
                        }
                        is PhoneSendCodeResult.AlreadyAuthorized -> {
                            onboardingStep.value = OnboardingStep.ChannelSetup(
                                matchedChannel = res.discovery.matchedDefault,
                                existingChannels = res.discovery.channels,
                                suggestedTitle = "My Cloud Storage"
                            )
                        }
                    }
                }
                .onFailure { err ->
                    authError.value = err.message ?: "Failed to send Telegram login code."
                }
            authBusy.value = false
        }
    }

    fun resendOtpCode() {
        val step = onboardingStep.value as? OnboardingStep.CodeVerification ?: return
        viewModelScope.launch {
            authBusy.value = true
            authError.value = null
            runCatchingNonCancel {
                repository.resendPhoneCode(
                    authTxId = step.authTxId,
                    phoneNumber = step.phone,
                    phoneCodeHash = step.phoneCodeHash,
                    isDirectMode = step.isDirectMode
                )
            }.onSuccess { res ->
                when (res) {
                    is PhoneSendCodeResult.CodeSent -> {
                        onboardingStep.value = OnboardingStep.CodeVerification(
                            phone = step.phone,
                            authTxId = res.info.authTxId,
                            phoneCodeHash = res.info.phoneCodeHash,
                            deliveryChannel = res.info.deliveryChannel,
                            nextType = res.info.nextType,
                            timeoutSeconds = res.info.timeoutSeconds,
                            deliveryHint = res.info.deliveryHint,
                            isDirectMode = res.info.isDirectMode
                        )
                    }
                    is PhoneSendCodeResult.AlreadyAuthorized -> {
                        onboardingStep.value = OnboardingStep.ChannelSetup(
                            matchedChannel = res.discovery.matchedDefault,
                            existingChannels = res.discovery.channels,
                            suggestedTitle = "My Cloud Storage"
                        )
                    }
                }
            }.onFailure { err ->
                authError.value = err.message ?: "Failed to resend verification code."
            }
            authBusy.value = false
        }
    }

    fun verifyOtpCode(code: String) {
        val step = onboardingStep.value as? OnboardingStep.CodeVerification ?: return
        val cleanCode = code.trim()
        if (cleanCode.length < 4) {
            authError.value = "Enter the verification code sent by Telegram."
            return
        }
        viewModelScope.launch {
            authBusy.value = true
            authError.value = null
            runCatchingNonCancel {
                repository.verifyCodeAndDiscover(
                    authTxId = step.authTxId,
                    phoneNumber = step.phone,
                    phoneCodeHash = step.phoneCodeHash,
                    code = cleanCode,
                    isDirectMode = step.isDirectMode
                )
            }.onSuccess { result ->
                when (result) {
                    is PhoneLoginResult.RequiresTwoFactor -> {
                        onboardingStep.value = OnboardingStep.TwoFactorPassword(
                            phone = step.phone,
                            authTxId = result.authTxId,
                            isDirectMode = result.isDirectMode
                        )
                    }
                    is PhoneLoginResult.SignedIn -> {
                        onboardingStep.value = OnboardingStep.ChannelSetup(
                            matchedChannel = result.discovery.matchedDefault,
                            existingChannels = result.discovery.channels,
                            suggestedTitle = "My Cloud Storage"
                        )
                    }
                }
            }.onFailure { err ->
                authError.value = err.message ?: "Invalid or expired verification code."
            }
            authBusy.value = false
        }
    }

    fun verifyTwoFactorPassword(password: String) {
        val step = onboardingStep.value as? OnboardingStep.TwoFactorPassword ?: return
        if (password.isBlank()) {
            authError.value = "Enter your Two-Step Verification password."
            return
        }
        viewModelScope.launch {
            authBusy.value = true
            authError.value = null
            runCatchingNonCancel {
                repository.verifyTwoFactorAndDiscover(step.authTxId, password, step.isDirectMode)
            }
                .onSuccess { signedIn ->
                    onboardingStep.value = OnboardingStep.ChannelSetup(
                        matchedChannel = signedIn.discovery.matchedDefault,
                        existingChannels = signedIn.discovery.channels,
                        suggestedTitle = "My Cloud Storage"
                    )
                }
                .onFailure { err ->
                    authError.value = err.message ?: "Incorrect Two-Step Verification password."
                }
            authBusy.value = false
        }
    }

    fun createAndBindPrivateChannel(title: String, onComplete: () -> Unit = {}) {
        viewModelScope.launch {
            authBusy.value = true
            authError.value = null
            val savedPhone = repository.channelConfig.first().phone
            runCatchingNonCancel { repository.createAndBindPrivateChannel(title) }
                .onSuccess { cfg ->
                    statusBanner.value = "Created private channel \"${cfg.channelTitle}\"."
                    authBusy.value = false
                    onComplete()
                }
                .onFailure { err ->
                    if (err is MtprotoException && err.code == "SESSION_EXPIRED") {
                        onboardingStep.value = OnboardingStep.PhoneEntry(savedPhone)
                    }
                    authError.value = err.message ?: "Could not create private channel."
                    authBusy.value = false
                }
        }
    }

    fun bindExistingPrivateChannel(channel: DiscoveredChannel, onComplete: () -> Unit = {}) {
        viewModelScope.launch {
            authBusy.value = true
            authError.value = null
            val savedPhone = repository.channelConfig.first().phone
            runCatchingNonCancel { repository.bindExistingPrivateChannel(channel) }
                .onSuccess { cfg ->
                    statusBanner.value = "Connected to private channel \"${cfg.channelTitle}\"."
                    authBusy.value = false
                    launch { runCatchingNonCancel { repository.prefetchThumbnails() } }
                    onComplete()
                }
                .onFailure { err ->
                    if (err is MtprotoException && err.code == "SESSION_EXPIRED") {
                        onboardingStep.value = OnboardingStep.PhoneEntry(savedPhone)
                    }
                    authError.value = err.message ?: "Could not connect selected channel."
                    authBusy.value = false
                }
        }
    }

    fun logoutAndDisconnect() {
        viewModelScope.launch {
            authBusy.value = true
            runCatchingNonCancel { repository.logoutAndDisconnect() }
                .onSuccess {
                    onboardingStep.value = OnboardingStep.PhoneEntry()
                    statusBanner.value = "Signed out of Telegram and cleared session."
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Failed to sign out cleanly."
                }
            authBusy.value = false
        }
    }

    fun enterSelectionMode() {
        selectionMode.value = true
    }

    fun exitSelectionMode() {
        selectionMode.value = false
        selectedFileIds.value = emptySet()
    }

    fun toggleFileSelection(fileId: String) {
        selectionMode.value = true
        selectedFileIds.update { current ->
            if (fileId in current) current - fileId else current + fileId
        }
    }

    fun selectAllFiles(fileIds: List<String>) {
        selectionMode.value = true
        val targetSet = fileIds.toSet()
        selectedFileIds.update { current ->
            if (targetSet.isNotEmpty() && targetSet.all { it in current }) {
                current - targetSet
            } else {
                current + targetSet
            }
        }
    }

    fun clearSelection() {
        selectedFileIds.value = emptySet()
        selectionMode.value = false
    }

    fun createFolder(name: String, parentId: String = "root") {
        viewModelScope.launch {
            runCatchingNonCancel { repository.createFolder(name, parentId) }
                .onSuccess { statusBanner.value = "Created folder \"${it.name}\"." }
                .onFailure { errorBanner.value = it.message ?: "Failed to create folder." }
        }
    }

    fun renameFolder(folderId: String, newName: String) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.renameFolder(folderId, newName) }
                .onSuccess { statusBanner.value = "Folder renamed." }
                .onFailure { errorBanner.value = it.message }
        }
    }

    fun deleteFolder(folderId: String) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.deleteFolder(folderId) }
                .onSuccess { statusBanner.value = "Folder deleted." }
                .onFailure { errorBanner.value = it.message }
        }
    }

    fun uploadUris(uris: List<Uri>, folderId: String = "root") {
        if (uris.isEmpty()) return
        viewModelScope.launch {
            runCatchingNonCancel { repository.enqueueManualUploads(uris, folderId) }
                .onSuccess {
                    statusBanner.value = "Queued ${uris.size} file(s) for background upload."
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Upload failed."
                }
        }
    }

    fun retryAllFailedUploads() {
        viewModelScope.launch {
            runCatchingNonCancel { repository.retryAllFailedUploads() }
                .onSuccess {
                    statusBanner.value = "Retrying failed uploads..."
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Failed to retry uploads."
                }
        }
    }

    fun cancelAllActiveManualUploads() {
        viewModelScope.launch {
            runCatchingNonCancel { repository.cancelAllActiveManualUploads() }
                .onSuccess {
                    statusBanner.value = "Cancelled active uploads."
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Failed to cancel uploads."
                }
        }
    }

    fun renameFile(fileId: String, newName: String) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.renameFile(fileId, newName) }
                .onSuccess { statusBanner.value = "Renamed file to \"$newName\"." }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to rename file." }
        }
    }

    fun saveFileToDownloads(fileId: String) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.saveFileToDownloads(fileId) }
                .onSuccess { msg -> statusBanner.value = msg }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to save file to Downloads." }
        }
    }

    fun moveSelectedFiles(targetFolderId: String) {
        val ids = selectedFileIds.value.toList()
        if (ids.isEmpty()) return
        viewModelScope.launch {
            runCatchingNonCancel { repository.moveFiles(ids, targetFolderId) }
                .onSuccess {
                    selectedFileIds.value = emptySet()
                    selectionMode.value = false
                    statusBanner.value = "Moved ${ids.size} file(s)."
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Failed to move selected files."
                }
        }
    }

    fun moveSingleFile(fileId: String, targetFolderId: String) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.moveFiles(listOf(fileId), targetFolderId) }
                .onSuccess { statusBanner.value = "Moved file to folder." }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to move file." }
        }
    }

    fun setSelectedHold(hold: Boolean) {
        val ids = selectedFileIds.value.toList()
        if (ids.isEmpty()) return
        viewModelScope.launch {
            runCatchingNonCancel { repository.setFilesHold(ids, hold) }
                .onSuccess {
                    selectedFileIds.value = emptySet()
                    selectionMode.value = false
                    statusBanner.value = if (hold) "Temporary Hold enabled." else "Temporary Hold released."
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Failed to update Temporary Hold."
                }
        }
    }

    fun toggleSingleHold(fileId: String, currentHold: Boolean) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.setFilesHold(listOf(fileId), !currentHold) }
                .onSuccess {
                    statusBanner.value = if (!currentHold) "Temporary Hold enabled." else "Temporary Hold released."
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Failed to update Temporary Hold."
                }
        }
    }

    fun deleteSelectedFiles() {
        val ids = selectedFileIds.value.toList()
        if (ids.isEmpty()) return
        viewModelScope.launch {
            runCatchingNonCancel {
                var deleted = 0
                var heldSkipped = 0
                for (id in ids) {
                    if (repository.softDeleteFile(id)) {
                        deleted++
                    } else {
                        heldSkipped++
                    }
                }
                deleted to heldSkipped
            }.onSuccess { (deleted, heldSkipped) ->
                selectedFileIds.value = emptySet()
                selectionMode.value = false
                if (heldSkipped > 0 && deleted > 0) {
                    statusBanner.value = "Moved $deleted file(s) to Trash ($heldSkipped skipped due to Temporary Hold)."
                } else if (heldSkipped > 0) {
                    errorBanner.value = "Selected file(s) have Temporary Hold enabled and were not deleted."
                } else {
                    statusBanner.value = "Moved $deleted file(s) to Trash."
                }
            }.onFailure { err ->
                errorBanner.value = err.message ?: "Failed to delete selected files."
            }
        }
    }

    fun softDeleteFile(fileId: String, onDone: () -> Unit = {}) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.softDeleteFile(fileId) }
                .onSuccess { ok ->
                    if (ok) {
                        statusBanner.value = "Moved file to Trash."
                        onDone()
                    } else {
                        errorBanner.value = "Release Temporary Hold before deleting this file."
                    }
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Failed to delete file."
                }
        }
    }

    fun restoreFile(fileId: String) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.restoreFile(fileId) }
                .onSuccess { statusBanner.value = "File restored from Trash." }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to restore file." }
        }
    }

    fun purgeFile(fileId: String, onDone: () -> Unit = {}) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.purgeFile(fileId) }
                .onSuccess { ok ->
                    refreshCacheSummary()
                    if (ok) {
                        statusBanner.value = "Permanently purged file."
                        onDone()
                    } else {
                        errorBanner.value = "Release Temporary Hold before purging this file."
                    }
                }
                .onFailure { err ->
                    refreshCacheSummary()
                    errorBanner.value = err.message ?: "Failed to purge file."
                }
        }
    }

    fun updateFileMetadata(
        fileId: String,
        mimeType: String,
        cacheControl: String,
        customMetadata: Map<String, String>
    ) {
        viewModelScope.launch {
            runCatchingNonCancel {
                repository.updateFileMetadata(fileId, mimeType, cacheControl, customMetadata)
            }.onSuccess {
                statusBanner.value = "Updated object metadata."
            }.onFailure { err ->
                errorBanner.value = err.message ?: "Failed to update object metadata."
            }
        }
    }

    suspend fun getOrDownloadLocalFile(fileId: String): Result<File> =
        runCatchingNonCancel { repository.ensureFileDownloadedLocally(fileId) }.also {
            refreshCacheSummary()
        }

    fun prefetchThumbnailsForFiles(files: List<VaultFileEntity>) {
        if (files.isEmpty()) return
        viewModelScope.launch {
            runCatchingNonCancel { repository.prefetchThumbnails(files) }
        }
    }

    fun syncChannel() {
        viewModelScope.launch {
            syncing.value = true
            runCatchingNonCancel { repository.syncChannelHistory(loadOlder = false) }
                .onSuccess { msg ->
                    statusBanner.value = msg
                    launch { runCatchingNonCancel { repository.prefetchThumbnails() } }
                }
                .onFailure { err -> errorBanner.value = err.message ?: "Channel sync failed." }
            syncing.value = false
        }
    }

    fun loadOlderChannelHistory() {
        viewModelScope.launch {
            syncing.value = true
            runCatchingNonCancel { repository.syncChannelHistory(loadOlder = true) }
                .onSuccess { msg ->
                    statusBanner.value = msg
                    launch { runCatchingNonCancel { repository.prefetchThumbnails() } }
                }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to load older cloud history." }
            syncing.value = false
        }
    }

    fun setMetadataLimit(limit: Int) {
        viewModelScope.launch {
            repository.setMetadataLimit(limit)
            statusBanner.value = "Saved local index retention limit."
        }
    }

    fun dismissTransfer(transferId: String) {
        viewModelScope.launch { repository.dismissTransfer(transferId) }
    }

    fun clearFinishedTransfers() {
        viewModelScope.launch { repository.clearFinishedTransfers() }
    }

    fun clearCache() {
        viewModelScope.launch {
            runCatchingNonCancel {
                repository.clearLocalCacheFiles()
                refreshCacheSummary()
            }.onSuccess {
                statusBanner.value = "Cleared local file cache."
            }.onFailure { err ->
                errorBanner.value = err.message ?: "Failed to clear cache."
            }
        }
    }

    fun scanBackupFolders() {
        val current = repository.backupStatusFlow.value
        if (current.running || current.scanning) return
        viewModelScope.launch {
            runCatchingNonCancel { repository.scanBackupFolders() }
                .onSuccess { cfg ->
                    BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg)
                    val revokedCount = cfg.folders.count { !it.hasPermission }
                    val selectedMatched = cfg.folders.filter { it.selected }.sumOf { it.matchingCount }
                    repository.publishBackupStatus(
                        repository.backupStatusFlow.value.copy(
                            scanning = false,
                            message = when {
                                cfg.folders.isEmpty() -> "Tap Add Folder to choose folders to scan."
                                revokedCount > 0 ->
                                    "Scanned ${cfg.folders.size} folder(s) · $revokedCount need permission re-granted."
                                cfg.folders.any { it.selected } && selectedMatched == 0 ->
                                    "Scanned ${cfg.folders.size} folder(s) · No selected media found."
                                else -> "Scanned ${cfg.folders.size} folder(s) · $selectedMatched matching file(s)."
                            }
                        )
                    )
                }
                .onFailure { err ->
                    repository.publishBackupStatus(
                        repository.backupStatusFlow.value.copy(scanning = false, message = err.message)
                    )
                }
        }
    }

    fun addSafBackupFolder(treeUri: Uri) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.registerSafBackupFolder(treeUri) }
                .onSuccess { cfg ->
                    BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg)
                    val selectedMatched = cfg.folders.filter { it.selected }.sumOf { it.matchingCount }
                    repository.publishBackupStatus(
                        repository.backupStatusFlow.value.copy(
                            scanning = false,
                            message = "Ready: ${cfg.folders.size} folder(s) · $selectedMatched matching file(s)."
                        )
                    )
                }
                .onFailure { err ->
                    repository.publishBackupStatus(
                        repository.backupStatusFlow.value.copy(scanning = false)
                    )
                    errorBanner.value = err.message ?: "Could not access selected folder."
                }
        }
    }

    fun removeBackupFolder(uriString: String) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.removeBackupFolder(uriString) }
                .onSuccess { cfg ->
                    if (scannedPreviewFolderUri.value == uriString) {
                        scannedPreviewFolderUri.value = null
                    }
                    BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg)
                }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to remove backup folder." }
        }
    }

    fun toggleBackupFolderSelected(uriString: String) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.toggleBackupFolderSelected(uriString) }
                .onSuccess { cfg -> BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg) }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to update backup folder." }
        }
    }

    fun toggleFolderFilterCategory(uriString: String, category: MediaCategory) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.toggleFolderFilterCategory(uriString, category) }
                .onSuccess { cfg -> BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg) }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to update folder filter." }
        }
    }

    fun setAllFolderFilters(uriString: String, selectAll: Boolean) {
        viewModelScope.launch {
            runCatchingNonCancel { repository.setAllFolderFilters(uriString, selectAll) }
                .onSuccess { cfg -> BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg) }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to update folder filters." }
        }
    }

    fun updateBackupToggles(
        includePhotos: Boolean,
        includeVideos: Boolean,
        includePdfs: Boolean,
        includeDocuments: Boolean,
        includeAudio: Boolean,
        includeOther: Boolean,
        wifiOnly: Boolean
    ) {
        viewModelScope.launch {
            runCatchingNonCancel {
                repository.updateBackupToggles(
                    includePhotos = includePhotos,
                    includeVideos = includeVideos,
                    includePdfs = includePdfs,
                    includeDocuments = includeDocuments,
                    includeAudio = includeAudio,
                    includeOther = includeOther,
                    wifiOnly = wifiOnly
                )
            }.onSuccess { cfg ->
                BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg)
            }.onFailure { err ->
                errorBanner.value = err.message ?: "Failed to update backup defaults."
            }
        }
    }

    fun updateBackgroundPreferences(
        backgroundSyncEnabled: Boolean,
        syncIntervalHours: Int,
        pauseOnLowBattery: Boolean
    ) {
        viewModelScope.launch {
            runCatchingNonCancel {
                repository.updateBackgroundPreferences(
                    backgroundSyncEnabled = backgroundSyncEnabled,
                    syncIntervalHours = syncIntervalHours,
                    pauseOnLowBattery = pauseOnLowBattery
                )
            }.onSuccess { cfg ->
                BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg)
                statusBanner.value = if (cfg.backgroundSyncEnabled) {
                    "Periodic background sync set to every ${cfg.syncIntervalHours}h."
                } else {
                    "Periodic background sync paused."
                }
            }.onFailure { err ->
                errorBanner.value = err.message ?: "Failed to save background schedule."
            }
        }
    }

    fun cancelActiveBackup() {
        repository.requestCancelBackup()
        BackupWorkScheduler.cancelActiveBackup(getApplication())
        statusBanner.value = "Cancelling active folder backup."
    }

    fun runSelectedFoldersBackup(onCompleted: () -> Unit = {}) {
        viewModelScope.launch {
            val cfg = repository.getCurrentBackupConfig()
            val selected = cfg.folders.filter { it.selected }
            if (selected.isEmpty()) {
                errorBanner.value = "Select at least one phone folder to back up."
                return@launch
            }
            if (selected.all { !it.filters.anyEnabled }) {
                errorBanner.value = "No selected media found. Enable at least one file type in a selected folder."
                return@launch
            }
            if (selected.all { it.scanState == FolderScanState.READY && it.matchingCount == 0 }) {
                errorBanner.value = "No selected media found."
                return@launch
            }
            BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg)
            BackupWorkScheduler.enqueueImmediateBackup(
                context = getApplication(),
                wifiOnly = cfg.wifiOnly,
                pauseOnLowBattery = cfg.pauseOnLowBattery,
                userInitiated = true
            )
            statusBanner.value = if (cfg.wifiOnly) {
                "Folder backup queued — runs safely in background on Wi-Fi with live notification."
            } else {
                "Folder backup running in background — track progress in notification."
            }
            onCompleted()
        }
    }

    fun checkIncrementalBackupOnResume() {
        val nowElapsed = SystemClock.elapsedRealtime()
        if (lastResumeScanElapsedMs > 0L && nowElapsed - lastResumeScanElapsedMs < 5 * 60 * 1000L) {
            return
        }
        viewModelScope.launch {
            val cfg = repository.getCurrentBackupConfig()
            if (!cfg.backgroundSyncEnabled || cfg.folders.none { it.selected }) return@launch
            val status = repository.backupStatusFlow.value
            if (status.running || status.scanning) return@launch
            lastResumeScanElapsedMs = SystemClock.elapsedRealtime()
            BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg)
            BackupWorkScheduler.enqueueImmediateBackup(
                context = getApplication(),
                wifiOnly = cfg.wifiOnly,
                pauseOnLowBattery = cfg.pauseOnLowBattery,
                userInitiated = false
            )
        }
    }

    fun retryFailedBackupItems() {
        viewModelScope.launch {
            runCatchingNonCancel { repository.retryFailedBackupItems() }
                .onSuccess { result ->
                    when {
                        result.deferredReason != null -> errorBanner.value = result.deferredReason
                        result.failedCount > 0 -> errorBanner.value =
                            "Recovered ${result.uploadedCount} file(s); ${result.failedCount} still failed: ${result.lastError ?: "Check connection"}"
                        result.uploadedCount > 0 ->
                            statusBanner.value = "Retried and backed up ${result.uploadedCount} file(s)."
                        else -> statusBanner.value = "No failed backup items remaining."
                    }
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Failed to retry backup items."
                }
        }
    }

    fun clearFailedBackupItems() {
        viewModelScope.launch {
            runCatchingNonCancel { repository.clearFailedBackupItems() }
                .onSuccess { statusBanner.value = "Cleared failed backup list." }
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to clear failed items." }
        }
    }

    private suspend fun refreshCacheSummary() {
        cacheSummary.value = repository.getCacheSummary()
    }
}
