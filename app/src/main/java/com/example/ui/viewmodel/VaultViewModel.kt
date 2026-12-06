package com.example.ui.viewmodel

import android.app.Application
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import androidx.documentfile.provider.DocumentFile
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
import com.example.data.model.ChannelConnectionStatus
import com.example.data.model.DateGroupingSource
import com.example.data.model.FailedBackupItem
import com.example.data.model.FilesViewMode
import com.example.data.model.FolderBackupConfig
import com.example.data.model.FolderBackupStatus
import com.example.data.model.FolderFilterSettings
import com.example.data.model.FolderScanState
import com.example.data.model.LiveBackupItem
import com.example.data.model.MediaCategory
import com.example.data.model.PagedListState
import com.example.data.model.SortOption
import com.example.data.model.TelegramChannelConfig
import com.example.data.model.ThemePreference
import com.example.data.model.TransferStatus
import com.example.data.model.UploadBatchSummary
import com.example.data.model.VaultFormatters
import com.example.data.remote.BackendAuthClient
import com.example.data.remote.BackendHealthResult
import com.example.data.remote.CodeDeliveryChannel
import com.example.data.remote.DiscoveredChannel
import com.example.data.remote.MtprotoException
import com.example.data.repository.CacheSummary
import com.example.data.repository.PhoneLoginResult
import com.example.data.repository.PhoneSendCodeResult
import com.example.data.repository.VaultRepository
import com.example.data.storage.AndroidBackupStorageService
import com.example.ui.navigation.MediaGalleryRoute
import com.example.util.DeviceExportHelper
import com.example.util.runCatchingNonCancel
import com.example.worker.BackupWorkScheduler
import kotlinx.coroutines.Dispatchers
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
import kotlinx.coroutines.withContext
import java.io.File

data class PendingSafFolderDraft(
    val uri: Uri? = null,
    val pickedUris: List<Uri> = emptyList(),
    val displayName: String,
    val isPickedCollection: Boolean = false,
    val editableName: Boolean = false,
    val replaceFolderUri: String? = null,
    val filters: FolderFilterSettings = FolderFilterSettings()
)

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
    val dateGroupingSource: DateGroupingSource = DateGroupingSource.PHOTO_DATE,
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
    val rootActiveFiles: Int = 0,
    val trashedCount: Int = 0,
    val hasFinishedTransfers: Boolean = false,
    val loadingOlderRemote: Boolean = false,
    val remoteHistoryError: String? = null,
    val pendingSafFolder: PendingSafFolderDraft? = null,
    val retryingFailedBackup: Boolean = false,
    val blockedSafWarning: String? = null,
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

    private val galleryRoute = MutableStateFlow<MediaGalleryRoute?>(null)
    private val _galleryImages = MutableStateFlow<List<VaultFileEntity>>(emptyList())
    val galleryImages: StateFlow<List<VaultFileEntity>> = _galleryImages
    private val _galleryLoading = MutableStateFlow(false)
    val galleryLoading: StateFlow<Boolean> = _galleryLoading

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

    private val storageService = AndroidBackupStorageService(application)
    private val loadingOlderRemote = MutableStateFlow(false)
    private val remoteHistoryError = MutableStateFlow<String?>(null)
    private val pendingSafFolderDraft = MutableStateFlow<PendingSafFolderDraft?>(null)
    private val regrantTargetFolderUri = MutableStateFlow<String?>(null)
    private val retryingFailedBackup = MutableStateFlow(false)
    private val blockedSafWarning = MutableStateFlow<String?>(null)

    private var lastResumeScanElapsedMs: Long = 0L
    private var lastChannelVerifyElapsedMs: Long = 0L

    private val filesPaginator = CursorPaginator<VaultFileEntity, VaultFileCursor>(
        scope = viewModelScope,
        defaultPageSize = 50,
        keySelector = { it.id },
        cursorSelector = {
            VaultFileCursor(
                id = it.id,
                fileName = it.fileName,
                category = it.category,
                fileSize = it.fileSize,
                uploadedAt = it.uploadedAt,
                effectiveCapturedAt = it.capturedAt.takeIf { ts -> ts > 0L } ?: it.sourceModifiedAt
            )
        },
        pageLoader = { cursor, limit ->
            val rootOnly = filesCategoryFilter.value == MediaCategory.ALL &&
                filesSearchQuery.value.isBlank()
            repository.loadFilesPage(
                folderIds = if (rootOnly) listOf("root") else null,
                category = filesCategoryFilter.value,
                searchQuery = filesSearchQuery.value,
                sortOption = filesSort.value,
                cursor = cursor,
                pageSize = limit
            )
        }
    )

    private val folderDetailPaginator = CursorPaginator<VaultFileEntity, VaultFileCursor>(
        scope = viewModelScope,
        defaultPageSize = 50,
        keySelector = { it.id },
        cursorSelector = {
            VaultFileCursor(
                id = it.id,
                fileName = it.fileName,
                category = it.category,
                fileSize = it.fileSize,
                uploadedAt = it.uploadedAt,
                effectiveCapturedAt = it.capturedAt.takeIf { ts -> ts > 0L } ?: it.sourceModifiedAt
            )
        },
        pageLoader = { cursor, limit ->
            val recursive = folderSearchQuery.value.isNotBlank() ||
                folderCategoryFilter.value != MediaCategory.ALL
            repository.loadFilesPage(
                folderIds = listOf(activeFolderId.value),
                includeSubfolders = recursive,
                category = folderCategoryFilter.value,
                searchQuery = folderSearchQuery.value,
                sortOption = folderSort.value,
                cursor = cursor,
                pageSize = limit
            )
        }
    )

    private val searchPaginator = CursorPaginator<VaultFileEntity, VaultFileCursor>(
        scope = viewModelScope,
        defaultPageSize = 50,
        keySelector = { it.id },
        cursorSelector = {
            VaultFileCursor(
                id = it.id,
                fileName = it.fileName,
                category = it.category,
                fileSize = it.fileSize,
                uploadedAt = it.uploadedAt,
                effectiveCapturedAt = it.capturedAt.takeIf { ts -> ts > 0L } ?: it.sourceModifiedAt
            )
        },
        pageLoader = { cursor, limit ->
            repository.loadFilesPage(
                folderIds = null,
                category = searchCategory.value,
                searchQuery = searchQuery.value,
                sortOption = searchSort.value,
                cursor = cursor,
                pageSize = limit
            )
        }
    )

    private val transfersPaginator = CursorPaginator<TransferJobEntity, TransferCursor>(
        scope = viewModelScope,
        defaultPageSize = 50,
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
        pageLoader = { cursor, limit ->
            repository.loadTransfersPage(
                statusFilter = transfersStatusFilter.value,
                searchQuery = transfersSearchQuery.value,
                sortOption = transfersSort.value,
                cursor = cursor,
                pageSize = limit
            )
        }
    )

    private val scannedFilesPaginator = CursorPaginator<ScannedPhoneFileEntity, ScannedFileCursor>(
        scope = viewModelScope,
        defaultPageSize = 50,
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
        pageLoader = { cursor, limit ->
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
                    cursor = cursor,
                    pageSize = limit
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
            runCatchingNonCancel { repository.checkFolderPermissionsNow() }
            val restored = repository.restoreSavedSessionIfPresent()
            if (restored?.hasBoundChannelId == true) {
                lastChannelVerifyElapsedMs = SystemClock.elapsedRealtime()
                val verification = runCatchingNonCancel {
                    repository.verifyConnectedChannel(forceRefresh = true)
                }.getOrNull()
                if (verification?.accessible == true && !verification.transientNetworkError) {
                    launch {
                        runCatchingNonCancel { repository.syncChannelHistory(loadOlder = false) }
                        runCatchingNonCancel { repository.prefetchThumbnails() }
                    }
                } else if (verification != null && !verification.accessible) {
                    errorBanner.value = verification.message
                }
            }
        }

        // Initial page loads
        filesPaginator.loadInitial(showLoading = true)
        folderDetailPaginator.loadInitial(showLoading = true)
        searchPaginator.loadInitial(showLoading = true)
        transfersPaginator.loadInitial(showLoading = true)

        // Reset/refresh paginators whenever active channel connection changes
        viewModelScope.launch {
            repository.channelConfig
                .combine(repository.dateGroupingSource) { cfg, dateSrc ->
                    Triple(cfg.channelId, cfg.isConnected, dateSrc)
                }
                .distinctUntilChanged()
                .drop(1)
                .collect {
                    filesPaginator.loadInitial(showLoading = false)
                    folderDetailPaginator.loadInitial(showLoading = false)
                    searchPaginator.loadInitial(showLoading = false)
                }
        }

        // Reactive refreshes for All Files (filter changes reset to page 1; DB mutations preserve scroll window)
        viewModelScope.launch {
            combine(
                filesCategoryFilter,
                filesSort,
                filesSearchQuery.debounce(250L).distinctUntilChanged()
            ) { _, _, _ -> Unit }
                .drop(1)
                .collect {
                    filesPaginator.loadInitial(showLoading = false)
                }
        }
        viewModelScope.launch {
            repository.filesMutationToken
                .drop(1)
                .collect {
                    filesPaginator.refreshPreservingCount()
                }
        }

        // Reactive refreshes for Folder Detail
        viewModelScope.launch {
            combine(
                activeFolderId,
                folderCategoryFilter,
                folderSort,
                folderSearchQuery.debounce(250L).distinctUntilChanged()
            ) { _, _, _, _ -> Unit }
                .drop(1)
                .collect {
                    folderDetailPaginator.loadInitial(showLoading = false)
                }
        }
        viewModelScope.launch {
            repository.filesMutationToken
                .drop(1)
                .collect {
                    folderDetailPaginator.refreshPreservingCount()
                }
        }

        // Reactive refreshes for Search
        viewModelScope.launch {
            combine(
                searchCategory,
                searchSort,
                searchQuery.debounce(250L).distinctUntilChanged()
            ) { _, _, _ -> Unit }
                .drop(1)
                .collect {
                    searchPaginator.loadInitial(showLoading = false)
                }
        }
        viewModelScope.launch {
            repository.filesMutationToken
                .drop(1)
                .collect {
                    searchPaginator.refreshPreservingCount()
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

        // Reactive refreshes for FullScreenGalleryScreen on any DB file mutation or date source toggle
        viewModelScope.launch {
            combine(
                galleryRoute,
                repository.filesMutationToken,
                filesSort,
                folderSort,
                combine(searchSort, repository.dateGroupingSource) { s, d -> s to d }
            ) { route, _, _, _, _ -> route }
                .collect { route ->
                    if (route == null) return@collect
                    val list = runCatchingNonCancel { loadGalleryListForRoute(route) }.getOrNull()
                    if (list != null) {
                        _galleryImages.value = list
                    }
                    _galleryLoading.value = false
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
        val rootActiveFiles: Int,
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
        val dateGroupingSource: DateGroupingSource,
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
        val liveBackupItems: List<LiveBackupItem>,
        val loadingOlderRemote: Boolean,
        val remoteHistoryError: String?,
        val pendingSafFolder: PendingSafFolderDraft?,
        val retryingFailedBackup: Boolean,
        val blockedSafWarning: String?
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
        combine(repository.totalActiveFileCount, repository.rootActiveFileCount) { total, root ->
            total to root
        },
        repository.trashedCount,
        repository.finishedTransferCount
    ) { catAggs, folderCounts, (totalActive, rootActive), trashed, finishedTransfers ->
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
            rootActiveFiles = rootActive,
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
        repository.filesViewMode,
        repository.dateGroupingSource,
        filesCategoryFilter,
        filesSearchQuery,
        filesSort
    ) { viewMode, dateSource, category, query, sort ->
        FilesFilterSnapshot(viewMode, dateSource, category, query, sort)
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

    private val scannerExtrasFlow = combine(
        loadingOlderRemote,
        remoteHistoryError,
        pendingSafFolderDraft,
        retryingFailedBackup,
        blockedSafWarning
    ) { loadingRemote, remoteErr, draft, retrying, blocked ->
        listOf(loadingRemote, remoteErr, draft, retrying, blocked)
    }

    private val liveFlow = combine(
        combinedBackupStatus,
        repository.thumbnailPaths,
        repository.uploadBatchSummaryFlow,
        repository.liveBackupItemsFlow,
        scannerExtrasFlow
    ) { bStatus, thumbs, batch, live, extras ->
        LiveSnapshot(
            backupStatus = bStatus,
            thumbnailPaths = thumbs,
            uploadBatchSummary = batch,
            liveBackupItems = live,
            loadingOlderRemote = extras[0] as Boolean,
            remoteHistoryError = extras[1] as String?,
            pendingSafFolder = extras[2] as PendingSafFolderDraft?,
            retryingFailedBackup = extras[3] as Boolean,
            blockedSafWarning = extras[4] as String?
        )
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
            dateGroupingSource = filters.files.dateGroupingSource,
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
            rootActiveFiles = agg.rootActiveFiles,
            trashedCount = agg.trashedCount,
            hasFinishedTransfers = agg.hasFinishedTransfers,
            loadingOlderRemote = live.loadingOlderRemote,
            remoteHistoryError = live.remoteHistoryError,
            pendingSafFolder = live.pendingSafFolder,
            retryingFailedBackup = live.retryingFailedBackup,
            blockedSafWarning = live.blockedSafWarning,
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
        viewModelScope.launch { repository.setFilesViewMode(mode) }
    }

    fun setDateGroupingSource(source: DateGroupingSource) {
        viewModelScope.launch { repository.setDateGroupingSource(source) }
    }

    fun openGallery(route: MediaGalleryRoute) {
        val seedSource = when {
            route.fromSearch -> searchPaginator.state.value.items
            route.folderId != null -> folderDetailPaginator.state.value.items
            route.fromDashboard -> uiState.value.files
            else -> filesPaginator.state.value.items
        }.filter { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.IMAGE }

        val initial = if (seedSource.any { it.id == route.startFileId }) {
            seedSource
        } else {
            uiState.value.files.filter {
                it.id == route.startFileId &&
                    VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.IMAGE
            }
        }
        _galleryImages.value = initial
        _galleryLoading.value = true
        galleryRoute.value = route
        viewModelScope.launch {
            val list = runCatchingNonCancel { loadGalleryListForRoute(route) }.getOrNull()
            if (list != null) {
                _galleryImages.value = list
            }
            _galleryLoading.value = false
        }
    }

    private suspend fun loadGalleryListForRoute(route: MediaGalleryRoute): List<VaultFileEntity> {
        val loaded = when {
            route.fromDashboard -> repository.loadGalleryImages(sortOption = SortOption.NEWEST)
            route.fromSearch -> repository.loadGalleryImages(
                searchQuery = searchQuery.value,
                sortOption = searchSort.value
            )
            route.folderId != null -> {
                val recursive = folderSearchQuery.value.isNotBlank() ||
                    folderCategoryFilter.value != MediaCategory.ALL
                repository.loadGalleryImages(
                    folderId = route.folderId,
                    includeSubfolders = recursive,
                    searchQuery = folderSearchQuery.value,
                    sortOption = folderSort.value
                )
            }
            else -> {
                val rootOnly = filesCategoryFilter.value == MediaCategory.ALL &&
                    filesSearchQuery.value.isBlank()
                repository.loadGalleryImages(
                    folderIds = if (rootOnly) listOf("root") else null,
                    searchQuery = filesSearchQuery.value,
                    sortOption = filesSort.value
                )
            }
        }
        if (loaded.any { it.id == route.startFileId }) return loaded
        val target = repository.observeFile(route.startFileId).first()
        return if (target != null && target.deletedAt == null) listOf(target) + loaded else loaded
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

    fun loadNextFilesPage() {
        val snap = filesPaginator.state.value
        if (snap.hasMore) {
            filesPaginator.loadNextPage()
        } else if (!snap.isInitialLoading && !snap.isLoadingMore && snap.error == null) {
            loadOlderChannelHistoryInternal(isUserRetry = false)
        }
    }

    fun retryFilesPage() {
        remoteHistoryError.value = null
        val snap = filesPaginator.state.value
        if (snap.error != null || snap.items.isEmpty() || snap.hasMore) {
            filesPaginator.retry()
        } else {
            loadOlderChannelHistoryInternal(isUserRetry = true)
        }
    }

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

    fun loadNextFolderFilesPage() {
        val snap = folderDetailPaginator.state.value
        if (snap.hasMore) {
            folderDetailPaginator.loadNextPage()
        } else if (!snap.isInitialLoading && !snap.isLoadingMore && snap.error == null) {
            loadOlderChannelHistoryInternal(isUserRetry = false)
        }
    }

    fun retryFolderFilesPage() {
        remoteHistoryError.value = null
        val snap = folderDetailPaginator.state.value
        if (snap.error != null || snap.items.isEmpty() || snap.hasMore) {
            folderDetailPaginator.retry()
        } else {
            loadOlderChannelHistoryInternal(isUserRetry = true)
        }
    }

    fun setSearchCategory(category: MediaCategory) {
        searchCategory.value = category
    }

    fun setSearchQuery(query: String) {
        searchQuery.value = query
    }

    fun setSearchSort(sort: SortOption) {
        searchSort.value = sort
    }

    fun loadNextSearchPage() {
        val snap = searchPaginator.state.value
        if (snap.hasMore) {
            searchPaginator.loadNextPage()
        } else if (!snap.isInitialLoading && !snap.isLoadingMore && snap.error == null) {
            loadOlderChannelHistoryInternal(isUserRetry = false)
        }
    }

    fun retrySearchPage() {
        remoteHistoryError.value = null
        val snap = searchPaginator.state.value
        if (snap.error != null || snap.items.isEmpty() || snap.hasMore) {
            searchPaginator.retry()
        } else {
            loadOlderChannelHistoryInternal(isUserRetry = true)
        }
    }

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
                .onFailure { err -> errorBanner.value = err.message ?: "Failed to save file to device." }
        }
    }

    fun shareFile(context: Context, fileId: String) {
        viewModelScope.launch {
            runCatchingNonCancel {
                val (file, localFile) = repository.getLocalFileForAction(fileId)
                refreshCacheSummary()
                val intent = DeviceExportHelper.buildShareIntent(
                    context = context,
                    localFile = localFile,
                    mimeType = file.mimeType,
                    fileName = file.fileName
                )
                val chooser = Intent.createChooser(intent, "Share ${file.fileName}").apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(chooser)
            }.onFailure { err ->
                errorBanner.value = err.message ?: "Unable to share file."
            }
        }
    }

    fun openFileWith(context: Context, fileId: String) {
        viewModelScope.launch {
            runCatchingNonCancel {
                val (file, localFile) = repository.getLocalFileForAction(fileId)
                refreshCacheSummary()
                val intent = DeviceExportHelper.buildOpenWithIntent(
                    context = context,
                    localFile = localFile,
                    mimeType = file.mimeType
                )
                val chooser = Intent.createChooser(intent, "Open ${file.fileName}").apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(chooser)
            }.onFailure { err ->
                errorBanner.value = err.message ?: "No external app found to open this file."
            }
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
            runCatchingNonCancel { repository.purgeFileWithStatus(fileId) }
                .onSuccess { res ->
                    refreshCacheSummary()
                    if (res.deletedLocally) {
                        if (!res.warningMessage.isNullOrBlank()) {
                            statusBanner.value = res.warningMessage
                        } else {
                            statusBanner.value = "Permanently deleted from vault and Telegram."
                        }
                        onDone()
                    } else {
                        errorBanner.value = res.warningMessage ?: "Release Temporary Hold before purging this file."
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
            remoteHistoryError.value = null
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
        loadOlderChannelHistoryInternal(isUserRetry = true)
    }

    private fun loadOlderChannelHistoryInternal(isUserRetry: Boolean) {
        if (loadingOlderRemote.value || syncing.value) return
        if (!isUserRetry && remoteHistoryError.value != null) return
        viewModelScope.launch {
            val cfg = repository.channelConfig.first()
            if (!cfg.isConnected || cfg.channelHistoryExhausted) return@launch
            loadingOlderRemote.value = true
            remoteHistoryError.value = null
            runCatchingNonCancel { repository.syncChannelHistory(loadOlder = true) }
                .onSuccess { msg ->
                    filesPaginator.refreshPreservingCount(extraItems = 50)
                    folderDetailPaginator.refreshPreservingCount(extraItems = 50)
                    searchPaginator.refreshPreservingCount(extraItems = 50)
                    statusBanner.value = msg
                    launch {
                        runCatchingNonCancel {
                            val tailCandidates = filesPaginator.state.value.items.takeLast(50)
                            repository.prefetchThumbnails(tailCandidates.ifEmpty { null })
                        }
                    }
                }
                .onFailure { err ->
                    val message = err.message ?: "Failed to load older cloud history."
                    remoteHistoryError.value = message
                    errorBanner.value = message
                }
            loadingOlderRemote.value = false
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

    fun defaultSafPickerInitialUri(): Uri = storageService.defaultInitialPickerUri()

    fun dismissBlockedSafWarning() {
        blockedSafWarning.value = null
    }

    fun createAppBackupFolder() {
        viewModelScope.launch {
            runCatchingNonCancel { repository.createAndRegisterAppBackupFolder() }
                .onSuccess { cfg ->
                    blockedSafWarning.value = null
                    BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg)
                    statusBanner.value = "App Backup Folder ready (TeleVaultBackups)."
                }
                .onFailure { err ->
                    errorBanner.value = err.message ?: "Could not create App Backup Folder."
                }
        }
    }

    fun setRegrantTargetFolderUri(folderUri: String?) {
        regrantTargetFolderUri.value = folderUri
    }

    fun preparePendingSafFolder(treeUri: Uri) {
        val blockedReason = storageService.isBlockedTreeUri(treeUri)
        if (blockedReason != null) {
            blockedSafWarning.value = blockedReason
            errorBanner.value = blockedReason
            return
        }
        blockedSafWarning.value = null
        val replaceTarget = regrantTargetFolderUri.value
        regrantTargetFolderUri.value = null
        viewModelScope.launch {
            val existingTarget = replaceTarget?.let { target ->
                repository.getCurrentBackupConfig().folders.firstOrNull { it.uriString == target }
            }
            val (displayName, canRead) = withContext(Dispatchers.IO) {
                storageService.takePersistableReadPermission(treeUri)
                val doc = DocumentFile.fromTreeUri(getApplication(), treeUri)
                val name = doc?.name?.takeIf { it.isNotBlank() } ?: "Phone Folder"
                val readable = doc != null && doc.exists() && doc.canRead()
                name to readable
            }
            if (!canRead) {
                val msg = "Android denied read access to that folder. Try picking a subfolder, creating the App Backup Folder, or picking files directly."
                blockedSafWarning.value = msg
                errorBanner.value = msg
                return@launch
            }
            pendingSafFolderDraft.value = PendingSafFolderDraft(
                uri = treeUri,
                displayName = displayName,
                isPickedCollection = false,
                editableName = false,
                replaceFolderUri = replaceTarget,
                filters = existingTarget?.filters ?: FolderFilterSettings()
            )
        }
    }

    fun preparePendingPickedFiles(
        uris: List<Uri>,
        defaultFolderName: String,
        replaceFolderUri: String? = null
    ) {
        if (uris.isEmpty()) return
        val effectiveReplace = replaceFolderUri ?: regrantTargetFolderUri.value
        regrantTargetFolderUri.value = null
        viewModelScope.launch {
            val existingTarget = effectiveReplace?.let { target ->
                repository.getCurrentBackupConfig().folders.firstOrNull { it.uriString == target }
            }
            val suggestedName = existingTarget?.name?.takeIf { it.isNotBlank() }
                ?: defaultFolderName.trim().ifBlank { "Downloads & Docs" }
            pendingSafFolderDraft.value = PendingSafFolderDraft(
                uri = null,
                pickedUris = uris,
                displayName = suggestedName,
                isPickedCollection = true,
                editableName = true,
                replaceFolderUri = effectiveReplace,
                filters = existingTarget?.filters ?: FolderFilterSettings.allSelected()
            )
        }
    }

    fun updatePendingSafFolderName(name: String) {
        pendingSafFolderDraft.update { draft ->
            draft?.copy(displayName = name)
        }
    }

    fun togglePendingSafFolderCategory(category: MediaCategory) {
        pendingSafFolderDraft.update { draft ->
            draft?.copy(filters = draft.filters.toggle(category))
        }
    }

    fun setAllPendingSafFolderFilters(selectAll: Boolean) {
        pendingSafFolderDraft.update { draft ->
            draft?.copy(
                filters = if (selectAll) {
                    FolderFilterSettings.allSelected()
                } else {
                    FolderFilterSettings.noneSelected()
                }
            )
        }
    }

    fun cancelPendingSafFolder() {
        pendingSafFolderDraft.value = null
        regrantTargetFolderUri.value = null
    }

    fun confirmPendingSafFolderAndBackup(onStarted: () -> Unit = {}) {
        val draft = pendingSafFolderDraft.value ?: return
        if (!draft.filters.anyEnabled) {
            errorBanner.value = "Select at least one file type to scan and back up."
            return
        }
        val cleanName = draft.displayName.trim().ifBlank { "Downloads & Docs" }
        pendingSafFolderDraft.value = null
        regrantTargetFolderUri.value = null
        viewModelScope.launch {
            runCatchingNonCancel {
                if (draft.isPickedCollection) {
                    repository.registerPickedFilesBackupFolder(
                        folderName = cleanName,
                        uris = draft.pickedUris,
                        filters = draft.filters,
                        replaceFolderUri = draft.replaceFolderUri
                    )
                } else {
                    val treeUri = requireNotNull(draft.uri) { "Folder URI missing." }
                    repository.registerSafBackupFolder(
                        treeUri = treeUri,
                        filters = draft.filters,
                        replaceFolderUri = draft.replaceFolderUri
                    )
                }
            }.onSuccess { cfg ->
                BackupWorkScheduler.syncPeriodicSchedule(getApplication(), cfg)
                val added = if (draft.isPickedCollection) {
                    cfg.folders.firstOrNull { it.name.equals(cleanName, ignoreCase = true) }
                        ?: cfg.folders.lastOrNull()
                } else {
                    cfg.folders.firstOrNull { it.uriString == draft.uri?.toString() }
                }
                val matched = added?.matchingCount ?: 0
                val folderLabel = added?.name ?: cleanName
                val channelConnected = repository.channelConfig.first().isConnected
                repository.publishBackupStatus(
                    repository.backupStatusFlow.value.copy(
                        scanning = false,
                        message = when {
                            matched > 0 && channelConnected ->
                                "Scanned $folderLabel · $matched matching file(s). Starting backup..."
                            matched > 0 ->
                                "Scanned $folderLabel · $matched local file(s) ready (connect Telegram channel to back up)."
                            else ->
                                "Scanned $folderLabel · No selected media found."
                        }
                    )
                )
                if (matched > 0 && channelConnected) {
                    BackupWorkScheduler.enqueueImmediateBackup(
                        context = getApplication(),
                        wifiOnly = cfg.wifiOnly,
                        pauseOnLowBattery = cfg.pauseOnLowBattery,
                        userInitiated = true
                    )
                    statusBanner.value = if (cfg.wifiOnly) {
                        "Folder backup queued for $folderLabel — runs safely on Wi-Fi."
                    } else {
                        "Backing up $matched file(s) from $folderLabel..."
                    }
                    onStarted()
                } else if (matched > 0) {
                    statusBanner.value = "Added $folderLabel ($matched local file(s) scanned). Connect a Telegram channel to back up."
                } else {
                    statusBanner.value = "Added $folderLabel (no matching files found for selected types)."
                }
            }.onFailure { err ->
                repository.publishBackupStatus(
                    repository.backupStatusFlow.value.copy(scanning = false)
                )
                errorBanner.value = err.message ?: "Could not access selected folder."
            }
        }
    }

    fun addSafBackupFolder(treeUri: Uri) {
        preparePendingSafFolder(treeUri)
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
            if (selected.none { it.hasPermission }) {
                errorBanner.value = "Selected folder(s) need permission re-granted before backing up."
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
            val channelCheck = runCatchingNonCancel {
                repository.verifyConnectedChannel(forceRefresh = false)
            }.getOrNull()
            if (channelCheck == null || (!channelCheck.accessible && !channelCheck.transientNetworkError)) {
                errorBanner.value = channelCheck?.message
                    ?: "No Telegram channel connected — connect or create a channel before backing up."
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

    fun onAppForegroundResumed() {
        val nowElapsed = SystemClock.elapsedRealtime()
        viewModelScope.launch {
            runCatchingNonCancel { repository.checkFolderPermissionsNow() }

            if (lastChannelVerifyElapsedMs == 0L || nowElapsed - lastChannelVerifyElapsedMs >= 20_000L) {
                lastChannelVerifyElapsedMs = nowElapsed
                val channelCfg = repository.channelConfig.first()
                if (channelCfg.hasBoundChannelId) {
                    val verification = runCatchingNonCancel {
                        repository.verifyConnectedChannel(forceRefresh = true)
                    }.getOrNull()
                    if (verification?.accessible == true && !verification.transientNetworkError && !syncing.value) {
                        launch {
                            runCatchingNonCancel { repository.syncChannelHistory(loadOlder = false) }
                        }
                    } else if (verification != null && !verification.accessible) {
                        errorBanner.value = verification.message
                    }
                }
            }

            if (lastResumeScanElapsedMs == 0L || nowElapsed - lastResumeScanElapsedMs >= 5 * 60 * 1000L) {
                val cfg = repository.getCurrentBackupConfig()
                val channelCfg = repository.channelConfig.first()
                if (!cfg.backgroundSyncEnabled || !channelCfg.isConnected || cfg.folders.none { it.selected && it.hasPermission }) {
                    return@launch
                }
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
    }

    fun checkIncrementalBackupOnResume() = onAppForegroundResumed()

    fun retryFailedBackupItems() {
        if (retryingFailedBackup.value) return
        viewModelScope.launch {
            retryingFailedBackup.value = true
            try {
                runCatchingNonCancel { repository.retryFailedBackupItems() }
                    .onSuccess { result ->
                        when {
                            result.deferredReason != null -> errorBanner.value = result.deferredReason
                            result.failedCount > 0 -> errorBanner.value =
                                "Recovered ${result.uploadedCount} file(s); ${result.failedCount} still failed: ${result.lastError ?: "Check permissions or file access"}"
                            result.uploadedCount > 0 ->
                                statusBanner.value = "Retried and backed up ${result.uploadedCount} file(s)."
                            else -> statusBanner.value = "All eligible failed backup items were cleared."
                        }
                    }
                    .onFailure { err ->
                        errorBanner.value = err.message ?: "Failed to retry backup items."
                    }
            } finally {
                retryingFailedBackup.value = false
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
