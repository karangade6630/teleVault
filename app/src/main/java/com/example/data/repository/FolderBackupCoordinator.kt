package com.example.data.repository

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import androidx.documentfile.provider.DocumentFile
import com.example.data.local.BackupQueueEntity
import com.example.data.local.PreferencesRepository
import com.example.data.local.ScannedFileCursor
import com.example.data.local.ScannedPhoneFileEntity
import com.example.data.local.VaultDao
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.local.VaultQueryBuilder
import com.example.data.model.BackupFolderSource
import com.example.data.model.BackupQueueStatus
import com.example.data.model.ChannelConnectionStatus
import com.example.data.model.FailedBackupItem
import com.example.data.model.FolderBackupConfig
import com.example.data.model.FolderBackupStats
import com.example.data.model.FolderBackupStatus
import com.example.data.model.FolderFilterSettings
import com.example.data.model.FolderScanState
import com.example.data.model.FolderSourceKind
import com.example.data.model.MediaCategory
import com.example.data.model.SortOption
import com.example.data.scanner.DiscoveredPhoneFile
import com.example.data.scanner.RecursiveSafScanner
import com.example.data.storage.AndroidBackupStorageService
import com.example.util.FileClassifier
import com.example.util.PowerThermalMonitor
import com.example.util.runCatchingNonCancel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.FileNotFoundException
import java.io.IOException
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

class WaitingForNetworkException(message: String) : Exception(message)

class WaitingForChannelException(message: String) : Exception(message)

class FolderBackupCoordinator(
    private val context: Context,
    private val dao: VaultDao,
    private val prefs: PreferencesRepository,
    private val createCloudFolder: suspend (name: String, parentId: String) -> VaultFolderEntity,
    private val uploadFileToCloudFolder: suspend (uri: Uri, folderId: String, fileIdHint: String) -> VaultFileEntity,
    private val cancelActiveMtprotoUpload: (fileId: String) -> Unit,
    private val verifyChannelForBackup: suspend () -> ChannelReadinessState = {
        ChannelReadinessState(ready = true, status = ChannelConnectionStatus.CONNECTED)
    }
) {
    private val storageService = AndroidBackupStorageService(context)
    private val _backupStatusFlow = MutableStateFlow(FolderBackupStatus())
    val backupStatusFlow: StateFlow<FolderBackupStatus> = _backupStatusFlow.asStateFlow()

    private val cancelRequested = AtomicBoolean(false)
    private val activeFileId = MutableStateFlow<String?>(null)
    private val executionMutex = Mutex()
    private val folderCreationMutex = Mutex()

    fun publishBackupStatus(status: FolderBackupStatus) {
        _backupStatusFlow.value = status
    }

    fun requestCancelBackup() {
        cancelRequested.set(true)
        activeFileId.value?.let { id ->
            runCatchingNonCancel { cancelActiveMtprotoUpload(id) }
        }
        _backupStatusFlow.value = _backupStatusFlow.value.copy(
            running = false,
            scanning = false,
            backgroundActive = false,
            cancelled = true,
            message = "Cancelling backup..."
        )
    }

    fun isCancelRequested(): Boolean = cancelRequested.get()

    suspend fun getCurrentBackupConfig(): FolderBackupConfig = prefs.backupConfig.first()

    suspend fun registerSafBackupFolder(
        treeUri: Uri,
        initialFilters: FolderFilterSettings? = null,
        replaceFolderUri: String? = null
    ): FolderBackupConfig = withContext(Dispatchers.IO) {
        storageService.isBlockedTreeUri(treeUri)?.let { blockedMsg ->
            throw IllegalArgumentException(blockedMsg)
        }
        storageService.takePersistableReadPermission(treeUri)
        val uriStr = storageService.canonicalizeFolderUri(treeUri.toString())
        val doc = DocumentFile.fromTreeUri(context, treeUri)
        val displayName = doc?.name?.takeIf { it.isNotBlank() } ?: "Phone Folder"

        if (replaceFolderUri != null && storageService.canonicalizeFolderUri(replaceFolderUri) != uriStr) {
            releaseBackupFolderArtifacts(replaceFolderUri)
        }

        val updated = prefs.updateBackupConfig { current ->
            val replacedTarget = replaceFolderUri?.let { oldUri ->
                val canonOld = storageService.canonicalizeFolderUri(oldUri)
                current.folders.firstOrNull { storageService.canonicalizeFolderUri(it.uriString) == canonOld }
            }
            val existing = current.folders.firstOrNull { storageService.canonicalizeFolderUri(it.uriString) == uriStr }
            val resolvedFilters = initialFilters
                ?: replacedTarget?.filters
                ?: existing?.filters
                ?: current.defaultFilters()
            val resolvedSelected = replacedTarget?.selected ?: existing?.selected ?: true

            val cleanedFolders = if (replaceFolderUri != null && storageService.canonicalizeFolderUri(replaceFolderUri) != uriStr) {
                val canonOld = storageService.canonicalizeFolderUri(replaceFolderUri)
                current.folders.filterNot { storageService.canonicalizeFolderUri(it.uriString) == canonOld }
            } else {
                current.folders
            }

            // Deduplicate if an un-canonicalized copy already existed
            val deduped = cleanedFolders.distinctBy { storageService.canonicalizeFolderUri(it.uriString) }
            val nextFolders = if (deduped.any { storageService.canonicalizeFolderUri(it.uriString) == uriStr }) {
                deduped.map { folder ->
                    if (storageService.canonicalizeFolderUri(folder.uriString) == uriStr) {
                        folder.copy(
                            uriString = uriStr,
                            name = displayName,
                            selected = resolvedSelected,
                            sourceKind = FolderSourceKind.SAF_TREE,
                            filters = resolvedFilters,
                            hasPermission = true,
                            scanState = FolderScanState.SCANNING,
                            lastError = null
                        )
                    } else {
                        folder
                    }
                }
            } else {
                deduped + BackupFolderSource(
                    uriString = uriStr,
                    name = displayName,
                    selected = resolvedSelected,
                    sourceKind = FolderSourceKind.SAF_TREE,
                    filters = resolvedFilters,
                    hasPermission = true,
                    scanState = FolderScanState.SCANNING
                )
            }
            current.copy(folders = nextFolders)
        }
        dao.promoteFolderQueueItemsToPending(uriStr)
        prefs.clearFailedBackupItems(uriStr)
        scanSingleAndPersist(updated, uriStr)
    }

    suspend fun createAndRegisterAppBackupFolder(): FolderBackupConfig = withContext(Dispatchers.IO) {
        val dir = storageService.getOrCreateAppBackupFolder()
        val uriStr = Uri.fromFile(dir).toString()
        val updated = prefs.updateBackupConfig { current ->
            val deduped = current.folders.distinctBy { storageService.canonicalizeFolderUri(it.uriString) }
            if (deduped.any { it.uriString == uriStr }) {
                deduped.let { list ->
                    current.copy(
                        folders = list.map { f ->
                            if (f.uriString == uriStr) {
                                f.copy(
                                    name = "App Backup Folder",
                                    sourceKind = FolderSourceKind.APP_BACKUP_FOLDER,
                                    selected = true,
                                    hasPermission = true,
                                    lastError = null
                                )
                            } else f
                        }
                    )
                }
            } else {
                current.copy(
                    folders = deduped + BackupFolderSource(
                        uriString = uriStr,
                        name = "App Backup Folder",
                        selected = true,
                        sourceKind = FolderSourceKind.APP_BACKUP_FOLDER,
                        filters = current.defaultFilters(),
                        hasPermission = true,
                        scanState = FolderScanState.SCANNING
                    )
                )
            }
        }
        dao.promoteFolderQueueItemsToPending(uriStr)
        prefs.clearFailedBackupItems(uriStr)
        scanSingleAndPersist(updated, uriStr)
    }

    suspend fun checkFolderPermissionsNow(): FolderBackupConfig = withContext(Dispatchers.IO) {
        val current = prefs.backupConfig.first()
        if (current.folders.isEmpty()) return@withContext current
        var anyRestored = false
        val updatedFolders = current.folders.map { folder ->
            val access = storageService.checkFolderAccess(folder.uriString, folder.name, folder.sourceKind)
            if (access.hasAccess) {
                if (!folder.hasPermission) {
                    anyRestored = true
                    dao.promoteFolderQueueItemsToPending(folder.uriString)
                    prefs.clearFailedBackupItems(folder.uriString)
                }
                folder.copy(
                    name = access.displayName,
                    hasPermission = true,
                    scanState = if (folder.scanState == FolderScanState.PERMISSION_REQUIRED) FolderScanState.READY else folder.scanState,
                    lastError = null
                )
            } else {
                folder.copy(
                    hasPermission = false,
                    scanState = FolderScanState.PERMISSION_REQUIRED,
                    lastError = access.errorReason
                )
            }
        }
        val nextCfg = prefs.updateBackupConfig { latest ->
            latest.copy(
                folders = updatedFolders,
                lastFolderStats = updatedFolders.toFolderStatsList()
            )
        }
        if (anyRestored) refreshFolderCountsInConfig() else nextCfg
    }

    suspend fun registerPickedFilesBackupFolder(
        folderName: String,
        uris: List<Uri>,
        filters: FolderFilterSettings,
        replaceFolderUri: String? = null
    ): FolderBackupConfig = withContext(Dispatchers.IO) {
        val cleanName = folderName.trim().ifBlank { "Downloads & Docs" }
        val slug = cleanName.lowercase()
            .replace(Regex("[^a-z0-9]+"), "_")
            .trim('_')
            .take(32)
            .ifBlank { "collection_${System.currentTimeMillis()}" }

        val collectionUri = if (!replaceFolderUri.isNullOrBlank() && RecursiveSafScanner.isPickedCollectionUri(replaceFolderUri)) {
            replaceFolderUri
        } else {
            "picked://$slug"
        }
        val stagingKey = collectionUri.removePrefix("picked://").replace(Regex("[^a-zA-Z0-9._-]"), "_")

        if (!replaceFolderUri.isNullOrBlank() && replaceFolderUri != collectionUri) {
            releaseBackupFolderArtifacts(replaceFolderUri)
        }

        val scanStart = System.currentTimeMillis()
        val now = scanStart
        val backedUp = prefs.backedUpSignatures.first()
        val persistedSet = context.contentResolver.persistedUriPermissions
            .filter { it.isReadPermission }
            .map { it.uri.toString() }
            .toMutableSet()

        val newlyDiscovered = mutableListOf<DiscoveredPhoneFile>()
        for (rawUri in uris) {
            val takeGranted = runCatchingNonCancel {
                context.contentResolver.takePersistableUriPermission(
                    rawUri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
                persistedSet.add(rawUri.toString())
                true
            }.getOrDefault(false)

            val hasPersisted = rawUri.scheme == "file" || takeGranted || rawUri.toString() in persistedSet
            val inspectedOriginal = RecursiveSafScanner.inspectSingleUri(
                context = context,
                folderUriString = collectionUri,
                folderName = cleanName,
                uri = rawUri
            ) ?: continue

            val effectiveUri = if (hasPersisted && RecursiveSafScanner.canReadUri(context, rawUri.toString())) {
                rawUri
            } else {
                stageUriIntoAppFiles(rawUri, stagingKey, inspectedOriginal.fileName) ?: rawUri
            }

            val finalFile = if (effectiveUri == rawUri) {
                inspectedOriginal
            } else {
                inspectedOriginal.copy(itemUriString = effectiveUri.toString())
            }
            newlyDiscovered += finalFile
        }

        val existingStored = if (replaceFolderUri == collectionUri) {
            emptyList()
        } else {
            dao.getAllScannedFilesForFolder(collectionUri)
                .filter { RecursiveSafScanner.canReadUri(context, it.itemUriString) }
                .map { entity ->
                    DiscoveredPhoneFile(
                        signature = entity.signature,
                        folderUriString = collectionUri,
                        folderName = cleanName,
                        relativeSubpath = entity.relativeSubpath,
                        itemUriString = entity.itemUriString,
                        fileName = entity.fileName,
                        mimeType = entity.mimeType,
                        category = runCatchingNonCancel { MediaCategory.valueOf(entity.category) }
                            .getOrDefault(FileClassifier.classify(entity.mimeType, entity.fileName)),
                        fileSize = entity.fileSize,
                        lastModified = entity.lastModified
                    )
                }
        }

        val mergedMap = linkedMapOf<String, DiscoveredPhoneFile>()
        for (item in existingStored) {
            mergedMap[item.signature] = item
        }
        for (item in newlyDiscovered) {
            mergedMap[item.signature] = item
        }
        val mergedFiles = mergedMap.values.toList()

        val cfgWithFolder = prefs.updateBackupConfig { current ->
            val cleaned = if (!replaceFolderUri.isNullOrBlank() && replaceFolderUri != collectionUri) {
                current.folders.filterNot { it.uriString == replaceFolderUri }
            } else {
                current.folders
            }
            val existing = cleaned.firstOrNull { it.uriString == collectionUri }
            val nextFolders = if (existing != null) {
                cleaned.map { folder ->
                    if (folder.uriString == collectionUri) {
                        folder.copy(
                            name = cleanName,
                            selected = true,
                            sourceKind = FolderSourceKind.PICKED_FILES,
                            filters = filters,
                            hasPermission = true,
                            scanState = FolderScanState.READY,
                            lastError = null
                        )
                    } else folder
                }
            } else {
                cleaned + BackupFolderSource(
                    uriString = collectionUri,
                    name = cleanName,
                    selected = true,
                    sourceKind = FolderSourceKind.PICKED_FILES,
                    filters = filters,
                    hasPermission = true,
                    scanState = FolderScanState.READY,
                    lastError = null
                )
            }
            current.copy(folders = nextFolders)
        }

        val targetFolder = cfgWithFolder.folders.first { it.uriString == collectionUri }
        persistScannedResult(targetFolder, cleanName, mergedFiles, scanStart, now, backedUp)
        val updatedSource = buildUpdatedFolderSource(
            folder = targetFolder,
            discovered = mergedFiles,
            backedUpSignatures = backedUp
        )

        prefs.updateBackupConfig { latest ->
            val next = latest.folders.map {
                if (it.uriString == collectionUri) updatedSource else it
            }
            latest.copy(
                folders = next,
                lastFolderStats = next.toFolderStatsList()
            )
        }
    }

    private fun stageUriIntoAppFiles(sourceUri: Uri, stagingKey: String, fileName: String): Uri? {
        return runCatchingNonCancel {
            val stagingRoot = java.io.File(context.filesDir, "backup_staging/$stagingKey")
            stagingRoot.mkdirs()
            val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            val dest = java.io.File(stagingRoot, "${UUID.randomUUID().toString().take(8)}_$safeName")
            context.contentResolver.openInputStream(sourceUri)?.use { input ->
                java.io.FileOutputStream(dest).use { output ->
                    input.copyTo(output, bufferSize = 64 * 1024)
                }
            } ?: return@runCatchingNonCancel null
            if (dest.length() <= 0L) {
                dest.delete()
                return@runCatchingNonCancel null
            }
            Uri.fromFile(dest)
        }.getOrNull()
    }

    private suspend fun releaseBackupFolderArtifacts(uriString: String) {
        if (!RecursiveSafScanner.isPickedCollectionUri(uriString)) {
            runCatchingNonCancel {
                context.contentResolver.releasePersistableUriPermission(
                    Uri.parse(uriString),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            }
        } else {
            val stagingKey = uriString.removePrefix("picked://").replace(Regex("[^a-zA-Z0-9._-]"), "_")
            runCatchingNonCancel {
                java.io.File(context.filesDir, "backup_staging/$stagingKey").deleteRecursively()
            }
        }
        dao.clearScannedFilesForFolder(uriString)
        dao.deleteQueueForFolder(uriString)
        prefs.clearFailedBackupItems(uriString)
    }

    suspend fun removeBackupFolder(uriString: String): FolderBackupConfig = withContext(Dispatchers.IO) {
        releaseBackupFolderArtifacts(uriString)
        prefs.updateBackupConfig { current ->
            val nextFolders = current.folders.filterNot { it.uriString == uriString }
            current.copy(
                folders = nextFolders,
                lastFolderStats = nextFolders.toFolderStatsList()
            )
        }
    }

    suspend fun toggleBackupFolderSelected(uriString: String): FolderBackupConfig {
        return prefs.updateBackupConfig { current ->
            current.copy(
                folders = current.folders.map { folder ->
                    if (folder.uriString == uriString) folder.copy(selected = !folder.selected) else folder
                }
            )
        }
    }

    suspend fun updateFolderFilters(uriString: String, filters: FolderFilterSettings): FolderBackupConfig {
        val cfg = prefs.updateBackupConfig { current ->
            current.copy(
                folders = current.folders.map { folder ->
                    if (folder.uriString == uriString) folder.copy(filters = filters) else folder
                }
            )
        }
        recalculateCountsAndSyncQueueForFolder(uriString, cfg)
        return prefs.backupConfig.first()
    }

    suspend fun toggleFolderFilterCategory(uriString: String, category: MediaCategory): FolderBackupConfig {
        val cfg = prefs.updateBackupConfig { current ->
            current.copy(
                folders = current.folders.map { folder ->
                    if (folder.uriString == uriString) {
                        folder.copy(filters = folder.filters.toggle(category))
                    } else {
                        folder
                    }
                }
            )
        }
        recalculateCountsAndSyncQueueForFolder(uriString, cfg)
        return prefs.backupConfig.first()
    }

    suspend fun setAllFolderFilters(uriString: String, selectAll: Boolean): FolderBackupConfig {
        val nextFilters = if (selectAll) {
            FolderFilterSettings.allSelected()
        } else {
            FolderFilterSettings.noneSelected()
        }
        return updateFolderFilters(uriString, nextFilters)
    }

    suspend fun updateBackupToggles(
        includePhotos: Boolean,
        includeVideos: Boolean,
        includePdfs: Boolean,
        includeDocuments: Boolean,
        includeAudio: Boolean,
        includeOther: Boolean,
        wifiOnly: Boolean
    ): FolderBackupConfig {
        return prefs.updateBackupConfig { current ->
            current.copy(
                includePhotos = includePhotos,
                includeVideos = includeVideos,
                includePdfs = includePdfs,
                includeDocuments = includeDocuments,
                includeAudio = includeAudio,
                includeOther = includeOther,
                wifiOnly = wifiOnly
            )
        }
    }

    suspend fun updateBackgroundPreferences(
        backgroundSyncEnabled: Boolean,
        syncIntervalHours: Int,
        pauseOnLowBattery: Boolean
    ): FolderBackupConfig {
        return prefs.updateBackupConfig { current ->
            current.copy(
                backgroundSyncEnabled = backgroundSyncEnabled,
                syncIntervalHours = syncIntervalHours.coerceIn(6, 24),
                pauseOnLowBattery = pauseOnLowBattery
            )
        }
    }

    suspend fun saveBackgroundTelemetry(outcome: String) {
        prefs.saveBackgroundTelemetry(System.currentTimeMillis(), outcome)
    }

    suspend fun clearFailedBackupItems(folderUriString: String? = null) {
        prefs.clearFailedBackupItems(folderUriString)
    }

    suspend fun loadScannedFilesPage(
        folderUriString: String,
        allowedCategories: Set<MediaCategory>?,
        categoryFilter: MediaCategory,
        searchQuery: String,
        sortOption: SortOption,
        cursor: ScannedFileCursor?,
        pageSize: Int
    ): Pair<List<ScannedPhoneFileEntity>, Boolean> = withContext(Dispatchers.IO) {
        val query = VaultQueryBuilder.buildPagedScannedFilesQuery(
            folderUriString = folderUriString,
            allowedCategories = allowedCategories,
            categoryFilter = categoryFilter,
            searchQuery = searchQuery,
            sortOption = sortOption,
            cursor = cursor,
            limit = pageSize + 1
        )
        val rows = dao.getPagedScannedFiles(query)
        val hasMore = rows.size > pageSize
        val page = if (hasMore) rows.take(pageSize) else rows
        page to hasMore
    }

    suspend fun scanBackupFolders(
        onProgress: suspend (FolderBackupStatus) -> Unit = {}
    ): FolderBackupConfig = withContext(Dispatchers.IO) {
        cancelRequested.set(false)
        val config = prefs.backupConfig.first()
        if (config.folders.isEmpty()) {
            val emptyStatus = FolderBackupStatus(scanning = false, message = "No folders added yet.")
            publishAndEmit(emptyStatus, onProgress)
            return@withContext config
        }
        val backedUpSignatures = prefs.backedUpSignatures.first()
        val now = System.currentTimeMillis()

        val updatedFolders = mutableListOf<BackupFolderSource>()
        var totalDiscovered = 0
        var totalMatching = 0
        var totalSkipped = 0

        for ((index, folder) in config.folders.withIndex()) {
            if (cancelRequested.get()) {
                updatedFolders.addAll(config.folders.drop(index))
                break
            }
            publishAndEmit(
                FolderBackupStatus(
                    running = false,
                    scanning = true,
                    currentFolder = folder.name,
                    foldersScanned = index,
                    totalFolders = config.folders.size,
                    discoveredCount = totalDiscovered,
                    matchingCount = totalMatching,
                    message = "Scanning ${folder.name}..."
                ),
                onProgress
            )

            val allowed = folder.filters.allowedCategories()
            val scanStart = System.currentTimeMillis()
            val result = if (folder.sourceKind == FolderSourceKind.PICKED_FILES ||
                RecursiveSafScanner.isPickedCollectionUri(folder.uriString)
            ) {
                scanPickedCollectionFolder(folder, allowed)
            } else {
                RecursiveSafScanner.scanFolder(
                    context = context,
                    folderUriString = folder.uriString,
                    folderNameHint = folder.name,
                    allowedCategories = allowed,
                    shouldCancel = { cancelRequested.get() },
                    onProgress = { subpath, count, folderMatching, currentFile ->
                        publishAndEmit(
                            FolderBackupStatus(
                                running = false,
                                scanning = true,
                                currentFolder = folder.name,
                                currentSubfolder = subpath.takeIf { it.isNotBlank() },
                                currentFile = currentFile,
                                foldersScanned = index,
                                totalFolders = config.folders.size,
                                discoveredCount = totalDiscovered + count,
                                matchingCount = totalMatching + folderMatching,
                                message = "Scanning ${folder.name} ($folderMatching matching · $count files)..."
                            ),
                            onProgress
                        )
                    }
                )
            }

            if (!result.hasPermission) {
                updatedFolders += folder.copy(
                    hasPermission = false,
                    scanState = FolderScanState.PERMISSION_REQUIRED,
                    lastError = result.error
                )
                continue
            }

            persistScannedResult(folder, result.folderName, result.files, scanStart, now, backedUpSignatures)
            val statsFolder = buildUpdatedFolderSource(
                folder = folder.copy(name = result.folderName, hasPermission = true),
                discovered = result.files,
                backedUpSignatures = backedUpSignatures
            )
            totalDiscovered += statsFolder.totalCount
            totalMatching += statsFolder.matchingCount
            totalSkipped += statsFolder.skippedCount
            updatedFolders += statsFolder
        }

        val finalConfig = prefs.updateBackupConfig { latest ->
            val currentByUri = latest.folders.associateBy { it.uriString }
            val merged = updatedFolders.map { scanned ->
                val live = currentByUri[scanned.uriString]
                if (live != null && live.filters != scanned.filters) {
                    scanned.copy(filters = live.filters, selected = live.selected)
                } else {
                    scanned.copy(selected = live?.selected ?: scanned.selected)
                }
            }
            latest.copy(
                folders = merged,
                lastFolderStats = merged.toFolderStatsList()
            )
        }
        val finalMsg = when {
            cancelRequested.get() -> "Scan cancelled."
            totalMatching == 0 && finalConfig.folders.any { it.selected } -> "No selected media found."
            else -> "Scanned ${finalConfig.folders.size} folder(s): $totalMatching matching · $totalDiscovered total"
        }
        publishAndEmit(
            FolderBackupStatus(
                running = false,
                scanning = false,
                foldersScanned = updatedFolders.size,
                totalFolders = updatedFolders.size,
                discoveredCount = totalDiscovered,
                matchingCount = totalMatching,
                skippedCount = totalSkipped,
                cancelled = cancelRequested.get(),
                message = finalMsg
            ),
            onProgress
        )
        finalConfig
    }

    suspend fun runSelectedFoldersBackup(
        isBackgroundRun: Boolean = false,
        onProgress: suspend (FolderBackupStatus) -> Unit = {}
    ): FolderBackupResult = executionMutex.withLock {
        withContext(Dispatchers.IO) {
            cancelRequested.set(false)
            dao.resetStaleUploadingItems()

            val scannedConfig = scanBackupFolders { scanStatus ->
                publishAndEmit(
                    scanStatus.copy(running = true, backgroundActive = isBackgroundRun),
                    onProgress
                )
            }

            if (cancelRequested.get()) {
                return@withContext FolderBackupResult(lastError = "Backup cancelled by user.")
            }

            val selectedFolders = scannedConfig.folders.filter { it.selected }
            if (selectedFolders.isEmpty()) {
                val msg = "No phone folders selected."
                publishAndEmit(FolderBackupStatus(running = false, message = msg), onProgress)
                return@withContext FolderBackupResult(lastError = msg)
            }

            val allowedByFolder = selectedFolders.associate { it.uriString to it.filters.allowedCategories() }
            val anyFiltersEnabled = allowedByFolder.values.any { it.isNotEmpty() }
            if (!anyFiltersEnabled) {
                val msg = "No selected media found."
                publishAndEmit(FolderBackupStatus(running = false, message = msg), onProgress)
                return@withContext FolderBackupResult(lastError = msg)
            }

            val powerPauseReason = PowerThermalMonitor.shouldPauseForPowerOrHeat(
                context = context,
                pauseOnLowBattery = scannedConfig.pauseOnLowBattery
            )
            if (powerPauseReason != null) {
                publishAndEmit(
                    FolderBackupStatus(
                        running = false,
                        backgroundActive = false,
                        thermalNote = powerPauseReason,
                        message = powerPauseReason
                    ),
                    onProgress
                )
                return@withContext FolderBackupResult(deferredReason = powerPauseReason)
            }

            val networkIssue = checkNetworkEligibility(scannedConfig.wifiOnly)
            if (networkIssue != null) {
                publishAndEmit(
                    FolderBackupStatus(running = false, backgroundActive = false, message = networkIssue),
                    onProgress
                )
                return@withContext FolderBackupResult(deferredReason = networkIssue)
            }

            val runnableStatuses = listOf(
                BackupQueueStatus.PENDING.name,
                BackupQueueStatus.WAITING_FOR_NETWORK.name,
                BackupQueueStatus.WAITING_FOR_CHANNEL.name,
                BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION.name
            )
            val channelReadiness = verifyChannelForBackup()
            if (!channelReadiness.ready) {
                val msg = channelReadiness.message ?: "No Telegram channel connected."
                if (channelReadiness.status != ChannelConnectionStatus.OFFLINE_UNVERIFIED) {
                    dao.moveActiveQueueToWaitingForChannel(msg)
                }
                refreshFolderCountsInConfig()
                publishAndEmit(
                    FolderBackupStatus(
                        running = false,
                        scanning = false,
                        backgroundActive = false,
                        lastError = msg,
                        message = msg
                    ),
                    onProgress
                )
                return@withContext FolderBackupResult(
                    deferredReason = msg,
                    lastError = msg,
                    folderStats = scannedConfig.lastFolderStats
                )
            }

            val nowMs = System.currentTimeMillis()
            val selectedUris = selectedFolders.map { it.uriString }
            val candidates = dao.getRunnableQueueForFolders(
                folderUris = selectedUris,
                statuses = runnableStatuses,
                nowMs = nowMs
            ).filter { item ->
                allowedByFolder[item.folderUriString]?.let { allowed ->
                    FileClassifier.matchesAllowedCategories(item.mimeType, item.fileName, allowed)
                } == true
            }

            if (candidates.isEmpty()) {
                val hasAnyMatchingAtAll = selectedFolders.sumOf { it.matchingCount } > 0
                val msg = if (!hasAnyMatchingAtAll) {
                    "No selected media found."
                } else {
                    "All selected files are already backed up."
                }
                publishAndEmit(
                    FolderBackupStatus(
                        running = false,
                        scanning = false,
                        backgroundActive = false,
                        message = msg
                    ),
                    onProgress
                )
                return@withContext FolderBackupResult(
                    skippedCount = selectedFolders.sumOf { it.skippedCount }
                )
            }

            val result = processQueueBatch(
                queueItems = candidates,
                config = scannedConfig,
                isBackgroundRun = isBackgroundRun,
                onProgress = onProgress
            )
            val refreshedConfig = refreshFolderCountsInConfig()
            result.copy(folderStats = refreshedConfig.lastFolderStats)
        }
    }

    suspend fun retryFailedBackupItems(
        onProgress: suspend (FolderBackupStatus) -> Unit = {}
    ): FolderBackupResult = executionMutex.withLock {
        withContext(Dispatchers.IO) {
            cancelRequested.set(false)
            val channelReadiness = verifyChannelForBackup()
            if (!channelReadiness.ready) {
                val msg = channelReadiness.message ?: "No Telegram channel connected. Connect or create a private channel first."
                if (channelReadiness.status != ChannelConnectionStatus.OFFLINE_UNVERIFIED) {
                    dao.moveActiveQueueToWaitingForChannel(msg)
                    refreshFolderCountsInConfig()
                }
                publishAndEmit(
                    FolderBackupStatus(
                        running = false,
                        scanning = false,
                        lastError = msg,
                        message = msg
                    ),
                    onProgress
                )
                return@withContext FolderBackupResult(deferredReason = msg, lastError = msg)
            }

            val refreshedFoldersConfig = checkFolderPermissionsNow()
            val networkIssue = checkNetworkEligibility(refreshedFoldersConfig.wifiOnly)
            if (networkIssue != null) {
                publishAndEmit(FolderBackupStatus(running = false, message = networkIssue), onProgress)
                return@withContext FolderBackupResult(deferredReason = networkIssue)
            }
            val powerPause = PowerThermalMonitor.shouldPauseForPowerOrHeat(context, refreshedFoldersConfig.pauseOnLowBattery)
            if (powerPause != null) {
                publishAndEmit(FolderBackupStatus(running = false, thermalNote = powerPause, message = powerPause), onProgress)
                return@withContext FolderBackupResult(deferredReason = powerPause)
            }

            val folderMap = refreshedFoldersConfig.folders.associateBy { it.uriString }
            val candidates = dao.getRunnableQueueBatch(
                statuses = listOf(
                    BackupQueueStatus.FAILED.name,
                    BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION.name,
                    BackupQueueStatus.WAITING_FOR_CHANNEL.name,
                    BackupQueueStatus.WAITING_FOR_NETWORK.name
                ),
                nowMs = Long.MAX_VALUE,
                limit = 500
            ).filter { item ->
                val folder = folderMap[item.folderUriString] ?: return@filter false
                val allowed = folder.filters.allowedCategories()
                folder.selected && FileClassifier.matchesAllowedCategories(item.mimeType, item.fileName, allowed)
            }

            if (candidates.isEmpty()) {
                val failed = prefs.failedBackupItems.first()
                if (failed.isEmpty()) {
                    return@withContext FolderBackupResult()
                }
                val stillFailed = mutableListOf<FailedBackupItem>()
                for (item in failed) {
                    val queueRow = dao.getQueueItem(item.signature)
                    if (queueRow?.status == BackupQueueStatus.UPLOADED) {
                        continue
                    }
                    val folder = folderMap[item.folderUriString]
                    val access = if (folder != null) {
                        storageService.checkFolderAccess(folder.uriString, folder.name, folder.sourceKind)
                    } else null
                    val readable = RecursiveSafScanner.canReadUri(context, item.itemUriString)
                    when {
                        access != null && !access.hasAccess -> {
                            stillFailed += item.copy(
                                errorCode = "PERMISSION_REVOKED",
                                errorReason = access.errorReason ?: "Folder access revoked — tap Re-grant in Scanner.",
                                retryable = true,
                                failedAt = System.currentTimeMillis()
                            )
                        }
                        !readable -> {
                            stillFailed += item.copy(
                                errorCode = "FILE_MISSING",
                                errorReason = "Source file is missing or unreadable.",
                                retryable = false,
                                failedAt = System.currentTimeMillis()
                            )
                        }
                    }
                }
                prefs.saveFailedBackupItems(stillFailed)
                return@withContext FolderBackupResult(
                    failedCount = stillFailed.size,
                    lastError = stillFailed.firstOrNull()?.errorReason
                )
            }

            // Re-enable selected failed / waiting items immediately before processing
            val now = System.currentTimeMillis()
            candidates.forEach { item ->
                dao.updateQueueState(
                    signature = item.signature,
                    status = BackupQueueStatus.PENDING,
                    attemptCount = item.attemptCount,
                    lastError = null,
                    targetFolderId = item.targetFolderId,
                    telegramMessageId = item.telegramMessageId,
                    nextRetryAt = 0L,
                    updatedAt = now
                )
            }

            val result = processQueueBatch(
                queueItems = candidates,
                config = refreshedFoldersConfig,
                isBackgroundRun = false,
                onProgress = onProgress
            )
            val latestFailed = prefs.failedBackupItems.first()
            val cleanedFailed = mutableListOf<FailedBackupItem>()
            for (entry in latestFailed) {
                val q = dao.getQueueItem(entry.signature)
                if (q != null && q.status != BackupQueueStatus.UPLOADED) {
                    cleanedFailed += entry
                }
            }
            if (cleanedFailed.size != latestFailed.size) {
                prefs.saveFailedBackupItems(cleanedFailed)
            }
            refreshFolderCountsInConfig()
            result
        }
    }

    private suspend fun processQueueBatch(
        queueItems: List<BackupQueueEntity>,
        config: FolderBackupConfig,
        isBackgroundRun: Boolean,
        onProgress: suspend (FolderBackupStatus) -> Unit
    ): FolderBackupResult {
        val total = queueItems.size
        var completed = 0
        var uploadedCount = 0
        var failedCount = 0
        var waitingCount = 0
        var lastError: String? = null
        var deferredReason: String? = null
        val completedFolderNames = linkedSetOf<String>()
        val folderPathCache = mutableMapOf<Pair<String, String>, VaultFolderEntity>()

        for (item in queueItems) {
            if (cancelRequested.get()) {
                dao.cancelActiveQueueItems()
                break
            }

            // Re-verify per-folder filter settings before touching the item so live filter toggles apply strictly.
            val liveConfig = prefs.backupConfig.first()
            val folderConfig = liveConfig.folders.firstOrNull { it.uriString == item.folderUriString }
            if (folderConfig == null || !folderConfig.selected ||
                !FileClassifier.matchesAllowedCategories(
                    item.mimeType,
                    item.fileName,
                    folderConfig.filters.allowedCategories()
                )
            ) {
                dao.updateQueueState(
                    signature = item.signature,
                    status = BackupQueueStatus.SKIPPED,
                    attemptCount = item.attemptCount,
                    lastError = "Excluded by folder filter",
                    targetFolderId = item.targetFolderId,
                    telegramMessageId = item.telegramMessageId,
                    nextRetryAt = 0L,
                    updatedAt = System.currentTimeMillis()
                )
                continue
            }

            val thermalPause = PowerThermalMonitor.shouldPauseForPowerOrHeat(context, liveConfig.pauseOnLowBattery)
            if (thermalPause != null) {
                deferredReason = thermalPause
                publishAndEmit(
                    FolderBackupStatus(
                        running = false,
                        backgroundActive = false,
                        completed = completed,
                        total = total,
                        uploadedCount = uploadedCount,
                        failedCount = failedCount,
                        thermalNote = thermalPause,
                        message = thermalPause
                    ),
                    onProgress
                )
                break
            }

            val networkIssue = checkNetworkEligibility(liveConfig.wifiOnly)
            if (networkIssue != null) {
                deferredReason = networkIssue
                waitingCount++
                break
            }

            val channelCheck = verifyChannelForBackup()
            if (!channelCheck.ready) {
                val reason = channelCheck.message ?: "No Telegram channel connected."
                deferredReason = reason
                waitingCount++
                if (channelCheck.status != ChannelConnectionStatus.OFFLINE_UNVERIFIED) {
                    dao.moveActiveQueueToWaitingForChannel(reason)
                }
                break
            }

            val folderAccess = storageService.checkFolderAccess(
                folderUriString = folderConfig.uriString,
                folderNameHint = folderConfig.name,
                sourceKind = folderConfig.sourceKind
            )
            if (!folderAccess.hasAccess) {
                val reason = folderAccess.errorReason ?: "Folder permission revoked — re-grant access in Scanner."
                prefs.updateBackupConfig { latest ->
                    latest.copy(
                        folders = latest.folders.map { f ->
                            if (f.uriString == item.folderUriString) {
                                f.copy(
                                    hasPermission = false,
                                    scanState = FolderScanState.PERMISSION_REQUIRED,
                                    lastError = reason
                                )
                            } else f
                        }
                    )
                }
                dao.updateQueueState(
                    signature = item.signature,
                    status = BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION,
                    attemptCount = item.attemptCount + 1,
                    lastError = reason,
                    targetFolderId = item.targetFolderId,
                    telegramMessageId = item.telegramMessageId,
                    nextRetryAt = 0L,
                    updatedAt = System.currentTimeMillis()
                )
                prefs.upsertFailedBackupItem(
                    FailedBackupItem(
                        signature = item.signature,
                        folderUriString = item.folderUriString,
                        folderName = item.folderName,
                        itemUriString = item.itemUriString,
                        fileName = item.fileName,
                        mimeType = item.mimeType,
                        fileSize = item.fileSize,
                        errorReason = reason,
                        errorCode = "PERMISSION_REVOKED",
                        retryable = true
                    )
                )
                failedCount++
                waitingCount++
                lastError = reason
                continue
            }

            if (!RecursiveSafScanner.canReadUri(context, item.itemUriString)) {
                val missingMsg = "Source file is missing or unreadable."
                dao.updateQueueState(
                    signature = item.signature,
                    status = BackupQueueStatus.FAILED,
                    attemptCount = item.attemptCount + 1,
                    lastError = missingMsg,
                    targetFolderId = item.targetFolderId,
                    telegramMessageId = item.telegramMessageId,
                    nextRetryAt = Long.MAX_VALUE,
                    updatedAt = System.currentTimeMillis()
                )
                prefs.upsertFailedBackupItem(
                    FailedBackupItem(
                        signature = item.signature,
                        folderUriString = item.folderUriString,
                        folderName = item.folderName,
                        itemUriString = item.itemUriString,
                        fileName = item.fileName,
                        mimeType = item.mimeType,
                        fileSize = item.fileSize,
                        errorReason = missingMsg,
                        errorCode = "FILE_MISSING",
                        retryable = false
                    )
                )
                failedCount++
                completed++
                lastError = missingMsg
                continue
            }

            val fileIdHint = "bkp_${UUID.randomUUID().toString().take(8)}"
            activeFileId.value = fileIdHint

            publishAndEmit(
                FolderBackupStatus(
                    running = true,
                    scanning = false,
                    backgroundActive = isBackgroundRun,
                    currentFolder = item.folderName,
                    currentSubfolder = item.relativeSubpath.takeIf { it.isNotBlank() },
                    currentFile = item.fileName,
                    completed = completed,
                    total = total,
                    uploadedCount = uploadedCount,
                    waitingCount = waitingCount,
                    failedCount = failedCount,
                    message = "Backing up ${item.fileName}..."
                ),
                onProgress
            )

            dao.updateQueueState(
                signature = item.signature,
                status = BackupQueueStatus.UPLOADING,
                attemptCount = item.attemptCount + 1,
                lastError = null,
                targetFolderId = item.targetFolderId,
                telegramMessageId = item.telegramMessageId,
                nextRetryAt = 0L,
                updatedAt = System.currentTimeMillis()
            )

            try {
                val targetFolderId = resolveMirroredCloudFolderId(
                    rootFolderName = item.folderName,
                    relativeSubpath = item.relativeSubpath,
                    cache = folderPathCache
                )
                val uploadedEntity = uploadFileToCloudFolder(
                    Uri.parse(item.itemUriString),
                    targetFolderId,
                    fileIdHint
                )
                val now = System.currentTimeMillis()
                dao.updateQueueState(
                    signature = item.signature,
                    status = BackupQueueStatus.UPLOADED,
                    attemptCount = item.attemptCount + 1,
                    lastError = null,
                    targetFolderId = targetFolderId,
                    telegramMessageId = uploadedEntity.telegramMessageId,
                    nextRetryAt = 0L,
                    updatedAt = now
                )
                prefs.addBackedUpSignature(item.signature)
                prefs.removeFailedBackupItem(item.signature)
                cleanupStagedCopyIfOwned(item.itemUriString)
                uploadedCount++
                completed++
                completedFolderNames += item.folderName
            } catch (cancel: CancellationException) {
                dao.updateQueueState(
                    signature = item.signature,
                    status = if (cancelRequested.get()) BackupQueueStatus.CANCELLED else BackupQueueStatus.WAITING_FOR_NETWORK,
                    attemptCount = item.attemptCount,
                    lastError = if (cancelRequested.get()) "Cancelled by user" else "Paused — ready to resume",
                    targetFolderId = item.targetFolderId,
                    telegramMessageId = item.telegramMessageId,
                    nextRetryAt = System.currentTimeMillis(),
                    updatedAt = System.currentTimeMillis()
                )
                activeFileId.value = null
                throw cancel
            } catch (waitingChannel: WaitingForChannelException) {
                val reason = waitingChannel.message ?: "No Telegram channel connected."
                deferredReason = reason
                waitingCount++
                dao.moveActiveQueueToWaitingForChannel(reason)
                activeFileId.value = null
                break
            } catch (waiting: WaitingForNetworkException) {
                deferredReason = waiting.message
                waitingCount++
                dao.updateQueueState(
                    signature = item.signature,
                    status = BackupQueueStatus.WAITING_FOR_NETWORK,
                    attemptCount = item.attemptCount,
                    lastError = waiting.message,
                    targetFolderId = item.targetFolderId,
                    telegramMessageId = item.telegramMessageId,
                    nextRetryAt = System.currentTimeMillis() + 60_000L,
                    updatedAt = System.currentTimeMillis()
                )
                activeFileId.value = null
                break
            } catch (err: Exception) {
                val isPermissionErr = err is SecurityException ||
                    (err.message?.contains("Permission", ignoreCase = true) == true)
                val isMissingFile = err is FileNotFoundException ||
                    (err.message?.contains("does not exist", ignoreCase = true) == true) ||
                    (err.message?.contains("Unable to read", ignoreCase = true) == true)
                val networkLostNow = !isPermissionErr && !isMissingFile &&
                    (err is IOException && checkNetworkEligibility(liveConfig.wifiOnly) != null)

                if (networkLostNow) {
                    val waitReason = checkNetworkEligibility(liveConfig.wifiOnly) ?: "Connection lost — waiting to resume."
                    deferredReason = waitReason
                    waitingCount++
                    dao.updateQueueState(
                        signature = item.signature,
                        status = BackupQueueStatus.WAITING_FOR_NETWORK,
                        attemptCount = item.attemptCount,
                        lastError = waitReason,
                        targetFolderId = item.targetFolderId,
                        telegramMessageId = item.telegramMessageId,
                        nextRetryAt = System.currentTimeMillis() + 60_000L,
                        updatedAt = System.currentTimeMillis()
                    )
                    activeFileId.value = null
                    break
                }

                if (isPermissionErr) {
                    prefs.updateBackupConfig { latest ->
                        latest.copy(
                            folders = latest.folders.map { f ->
                                if (f.uriString == item.folderUriString) {
                                    f.copy(
                                        hasPermission = false,
                                        scanState = FolderScanState.PERMISSION_REQUIRED,
                                        lastError = "Folder access revoked. Re-grant permission."
                                    )
                                } else f
                            }
                        )
                    }
                }

                val retryable = !isMissingFile
                val msg = when {
                    isPermissionErr -> "Folder permission revoked — re-grant access in Scanner."
                    isMissingFile -> "Source file was deleted or moved."
                    else -> err.message ?: "Upload failed"
                }
                val errorCode = when {
                    isPermissionErr -> "PERMISSION_REVOKED"
                    isMissingFile -> "FILE_MISSING"
                    else -> "UPLOAD_ERROR"
                }
                val nextStatus = if (isPermissionErr) {
                    BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION
                } else {
                    BackupQueueStatus.FAILED
                }
                lastError = msg
                failedCount++
                completed++
                val nextRetry = when {
                    isPermissionErr -> 0L
                    retryable -> System.currentTimeMillis() + (30_000L shl item.attemptCount.coerceIn(0, 4))
                    else -> Long.MAX_VALUE
                }
                dao.updateQueueState(
                    signature = item.signature,
                    status = nextStatus,
                    attemptCount = item.attemptCount + 1,
                    lastError = msg,
                    targetFolderId = item.targetFolderId,
                    telegramMessageId = item.telegramMessageId,
                    nextRetryAt = nextRetry,
                    updatedAt = System.currentTimeMillis()
                )
                prefs.upsertFailedBackupItem(
                    FailedBackupItem(
                        signature = item.signature,
                        folderUriString = item.folderUriString,
                        folderName = item.folderName,
                        itemUriString = item.itemUriString,
                        fileName = item.fileName,
                        mimeType = item.mimeType,
                        fileSize = item.fileSize,
                        errorReason = msg,
                        errorCode = errorCode,
                        retryable = retryable
                    )
                )
            } finally {
                activeFileId.value = null
            }

            val cooldown = PowerThermalMonitor.interFileCooldownMs(context)
            if (cooldown > 0L && !cancelRequested.get()) {
                delay(cooldown)
            }
        }

        if (uploadedCount > 0) {
            prefs.updateBackupConfig { latest ->
                latest.copy(
                    totalBackedUp = latest.totalBackedUp + uploadedCount,
                    lastBackupAt = System.currentTimeMillis()
                )
            }
        }

        val finalMessage = when {
            cancelRequested.get() -> "Backup cancelled ($uploadedCount uploaded)."
            deferredReason != null -> deferredReason
            failedCount > 0 -> "Backed up $uploadedCount file(s); $failedCount failed."
            uploadedCount > 0 -> "Backed up $uploadedCount file(s)."
            else -> "Up to date."
        }
        publishAndEmit(
            FolderBackupStatus(
                running = false,
                scanning = false,
                backgroundActive = false,
                completed = completed,
                total = total,
                uploadedCount = uploadedCount,
                waitingCount = waitingCount,
                failedCount = failedCount,
                cancelled = cancelRequested.get(),
                lastError = lastError,
                message = finalMessage
            ),
            onProgress
        )

        return FolderBackupResult(
            uploadedCount = uploadedCount,
            failedCount = failedCount,
            completedFolders = completedFolderNames,
            deferredReason = deferredReason,
            lastError = lastError
        )
    }

    private suspend fun resolveMirroredCloudFolderId(
        rootFolderName: String,
        relativeSubpath: String,
        cache: MutableMap<Pair<String, String>, VaultFolderEntity>
    ): String {
        return folderCreationMutex.withLock {
            var parentId = getOrCreateChildCloudFolder(rootFolderName, "root", cache).id
            if (relativeSubpath.isNotBlank()) {
                val segments = relativeSubpath.split('/').map { it.trim() }.filter { it.isNotEmpty() }
                for (segment in segments) {
                    parentId = getOrCreateChildCloudFolder(segment, parentId, cache).id
                }
            }
            parentId
        }
    }

    private suspend fun getOrCreateChildCloudFolder(
        name: String,
        parentId: String,
        cache: MutableMap<Pair<String, String>, VaultFolderEntity>
    ): VaultFolderEntity {
        val clean = name.trim().ifBlank { "Folder" }
        val key = parentId to clean.lowercase()
        cache[key]?.let { return it }
        val existing = dao.findChildFolderByName(parentId, clean)
        if (existing != null) {
            cache[key] = existing
            return existing
        }
        val created = createCloudFolder(clean, parentId)
        cache[key] = created
        return created
    }

    private suspend fun scanSingleAndPersist(
        config: FolderBackupConfig,
        folderUriString: String
    ): FolderBackupConfig {
        val folder = config.folders.firstOrNull { it.uriString == folderUriString } ?: return config
        val allowed = folder.filters.allowedCategories()
        val scanStart = System.currentTimeMillis()
        val now = scanStart
        val backedUp = prefs.backedUpSignatures.first()
        _backupStatusFlow.value = FolderBackupStatus(
            running = false,
            scanning = true,
            currentFolder = folder.name,
            foldersScanned = 0,
            totalFolders = 1,
            message = "Scanning ${folder.name}..."
        )
        val result = RecursiveSafScanner.scanFolder(
            context = context,
            folderUriString = folderUriString,
            folderNameHint = folder.name,
            allowedCategories = allowed,
            shouldCancel = { cancelRequested.get() },
            onProgress = { subpath, count, folderMatching, currentFile ->
                _backupStatusFlow.value = FolderBackupStatus(
                    running = false,
                    scanning = true,
                    currentFolder = folder.name,
                    currentSubfolder = subpath.takeIf { it.isNotBlank() },
                    currentFile = currentFile,
                    foldersScanned = 0,
                    totalFolders = 1,
                    discoveredCount = count,
                    matchingCount = folderMatching,
                    message = "Scanning ${folder.name} ($folderMatching matching · $count files)..."
                )
            }
        )
        if (!result.hasPermission) {
            return prefs.updateBackupConfig { latest ->
                val updatedFolders = latest.folders.map {
                    if (it.uriString == folderUriString) {
                        it.copy(
                            hasPermission = false,
                            scanState = FolderScanState.PERMISSION_REQUIRED,
                            lastError = result.error
                        )
                    } else it
                }
                latest.copy(
                    folders = updatedFolders,
                    lastFolderStats = updatedFolders.toFolderStatsList()
                )
            }
        }
        persistScannedResult(folder, result.folderName, result.files, scanStart, now, backedUp)
        val updatedSource = buildUpdatedFolderSource(
            folder = folder.copy(name = result.folderName, hasPermission = true),
            discovered = result.files,
            backedUpSignatures = backedUp
        )
        return prefs.updateBackupConfig { latest ->
            val updatedFolders = latest.folders.map {
                if (it.uriString == folderUriString) updatedSource else it
            }
            latest.copy(
                folders = updatedFolders,
                lastFolderStats = updatedFolders.toFolderStatsList()
            )
        }
    }

    private suspend fun persistScannedResult(
        folder: BackupFolderSource,
        resolvedName: String,
        files: List<DiscoveredPhoneFile>,
        scanStartedAt: Long,
        now: Long,
        backedUpSignatures: Set<String>
    ) {
        val entities = files.map { it.toScannedEntity(now) }
        entities.chunked(200).forEach { chunk ->
            dao.upsertScannedFiles(chunk)
        }
        dao.deleteStaleScannedFiles(folder.uriString, scanStartedAt)
        syncQueueWithFilters(folder.copy(name = resolvedName), entities, backedUpSignatures, now)
    }

    private suspend fun recalculateCountsAndSyncQueueForFolder(
        folderUriString: String,
        config: FolderBackupConfig
    ) {
        val folder = config.folders.firstOrNull { it.uriString == folderUriString } ?: return
        val scanned = dao.getAllScannedFilesForFolder(folderUriString)
        val backedUp = prefs.backedUpSignatures.first()
        val now = System.currentTimeMillis()
        syncQueueWithFilters(folder, scanned, backedUp, now)

        val allowed = folder.filters.allowedCategories()
        val matching = scanned.count { FileClassifier.matchesAllowedCategories(it.mimeType, it.fileName, allowed) }
        val total = scanned.size
        val queueCounts = dao.getQueueCountsByFolder().filter { it.folderUriString == folderUriString }
        val uploadedCount = maxOf(
            queueCounts.filter { it.status == BackupQueueStatus.UPLOADED.name }.sumOf { it.itemCount },
            scanned.count { it.signature in backedUp && FileClassifier.matchesAllowedCategories(it.mimeType, it.fileName, allowed) }
        )
        val waitingCount = queueCounts.filter {
            it.status == BackupQueueStatus.PENDING.name ||
                it.status == BackupQueueStatus.WAITING_FOR_NETWORK.name ||
                it.status == BackupQueueStatus.WAITING_FOR_CHANNEL.name ||
                it.status == BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION.name
        }.sumOf { it.itemCount }
        val failedCount = queueCounts.filter {
            it.status == BackupQueueStatus.FAILED.name ||
                it.status == BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION.name
        }.sumOf { it.itemCount }

        prefs.updateBackupConfig { latest ->
            val updatedFolders = latest.folders.map {
                if (it.uriString == folderUriString) {
                    it.copy(
                        matchingCount = matching,
                        totalCount = total,
                        skippedCount = (total - matching).coerceAtLeast(0),
                        uploadedCount = uploadedCount,
                        waitingCount = waitingCount,
                        failedCount = failedCount
                    )
                } else it
            }
            latest.copy(
                folders = updatedFolders,
                lastFolderStats = updatedFolders.toFolderStatsList()
            )
        }
    }

    private suspend fun syncQueueWithFilters(
        folder: BackupFolderSource,
        scanned: List<ScannedPhoneFileEntity>,
        backedUpSignatures: Set<String>,
        now: Long
    ) {
        val allowed = folder.filters.allowedCategories()
        val toUpsert = mutableListOf<BackupQueueEntity>()

        for (file in scanned) {
            val matches = FileClassifier.matchesAllowedCategories(file.mimeType, file.fileName, allowed)
            val existing = dao.getQueueItem(file.signature)
            val alreadyBackedUp = file.signature in backedUpSignatures
            when {
                alreadyBackedUp -> {
                    if (existing != null && existing.status != BackupQueueStatus.UPLOADED) {
                        toUpsert += existing.copy(status = BackupQueueStatus.UPLOADED, updatedAt = now)
                    }
                }
                matches -> {
                    if (existing == null ||
                        existing.status == BackupQueueStatus.SKIPPED ||
                        existing.status == BackupQueueStatus.CANCELLED ||
                        existing.status == BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION
                    ) {
                        toUpsert += BackupQueueEntity(
                            signature = file.signature,
                            folderUriString = file.folderUriString,
                            folderName = folder.name,
                            relativeSubpath = file.relativeSubpath,
                            itemUriString = file.itemUriString,
                            fileName = file.fileName,
                            mimeType = file.mimeType,
                            category = file.category,
                            fileSize = file.fileSize,
                            lastModified = file.lastModified,
                            status = BackupQueueStatus.PENDING,
                            createdAt = existing?.createdAt ?: now,
                            updatedAt = now
                        )
                    }
                }
                else -> {
                    if (existing != null && (existing.status == BackupQueueStatus.PENDING || existing.status == BackupQueueStatus.WAITING_FOR_NETWORK)) {
                        toUpsert += existing.copy(
                            status = BackupQueueStatus.SKIPPED,
                            lastError = "Filtered out by folder settings",
                            updatedAt = now
                        )
                    }
                }
            }
        }
        toUpsert.chunked(200).forEach { chunk ->
            dao.upsertQueueItems(chunk)
        }
    }

    private suspend fun buildUpdatedFolderSource(
        folder: BackupFolderSource,
        discovered: List<DiscoveredPhoneFile>,
        backedUpSignatures: Set<String>
    ): BackupFolderSource {
        val allowed = folder.filters.allowedCategories()
        val matching = discovered.count { FileClassifier.matchesAllowedCategories(it.mimeType, it.fileName, allowed) }
        val total = discovered.size
        val queueCounts = dao.getQueueCountsByFolder().filter { it.folderUriString == folder.uriString }
        val uploadedQueue = queueCounts.filter { it.status == BackupQueueStatus.UPLOADED.name }.sumOf { it.itemCount }
        val uploadedSig = discovered.count { it.signature in backedUpSignatures && FileClassifier.matchesAllowedCategories(it.mimeType, it.fileName, allowed) }
        val waiting = queueCounts.filter {
            it.status == BackupQueueStatus.PENDING.name ||
                it.status == BackupQueueStatus.WAITING_FOR_NETWORK.name ||
                it.status == BackupQueueStatus.WAITING_FOR_CHANNEL.name ||
                it.status == BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION.name
        }.sumOf { it.itemCount }
        val failed = queueCounts.filter {
            it.status == BackupQueueStatus.FAILED.name ||
                it.status == BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION.name
        }.sumOf { it.itemCount }

        return folder.copy(
            matchingCount = matching,
            totalCount = total,
            skippedCount = (total - matching).coerceAtLeast(0),
            uploadedCount = maxOf(uploadedQueue, uploadedSig),
            waitingCount = waiting,
            failedCount = failed,
            hasPermission = true,
            scanState = FolderScanState.READY,
            lastError = null
        )
    }

    suspend fun refreshFolderCountsPublic(): FolderBackupConfig = refreshFolderCountsInConfig()

    private suspend fun refreshFolderCountsInConfig(): FolderBackupConfig {
        val countsByFolder = dao.getQueueCountsByFolder().groupBy { it.folderUriString }
        return prefs.updateBackupConfig { latest ->
            val updatedFolders = latest.folders.map { folder ->
                val rows = countsByFolder[folder.uriString].orEmpty()
                val uploaded = rows.filter { it.status == BackupQueueStatus.UPLOADED.name }.sumOf { it.itemCount }
                val waiting = rows.filter {
                    it.status == BackupQueueStatus.PENDING.name ||
                        it.status == BackupQueueStatus.WAITING_FOR_NETWORK.name ||
                        it.status == BackupQueueStatus.WAITING_FOR_CHANNEL.name ||
                        it.status == BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION.name
                }.sumOf { it.itemCount }
                val failed = rows.filter {
                    it.status == BackupQueueStatus.FAILED.name ||
                        it.status == BackupQueueStatus.WAITING_FOR_FOLDER_PERMISSION.name
                }.sumOf { it.itemCount }
                folder.copy(
                    uploadedCount = maxOf(folder.uploadedCount, uploaded),
                    waitingCount = waiting,
                    failedCount = failed
                )
            }
            latest.copy(
                folders = updatedFolders,
                lastFolderStats = updatedFolders.toFolderStatsList()
            )
        }
    }

    private suspend fun scanPickedCollectionFolder(
        folder: BackupFolderSource,
        allowedCategories: Set<MediaCategory>
    ): com.example.data.scanner.RecursiveScanResult {
        val stored = dao.getAllScannedFilesForFolder(folder.uriString)
        if (stored.isEmpty()) {
            return com.example.data.scanner.RecursiveScanResult(
                folderUriString = folder.uriString,
                folderName = folder.name,
                hasPermission = true,
                files = emptyList()
            )
        }
        val readable = stored.filter { entity ->
            RecursiveSafScanner.canReadUri(context, entity.itemUriString)
        }
        if (readable.isEmpty()) {
            return com.example.data.scanner.RecursiveScanResult(
                folderUriString = folder.uriString,
                folderName = folder.name,
                hasPermission = false,
                files = emptyList(),
                error = "Access to picked files expired. Tap Re-grant to pick files again."
            )
        }
        val files = readable.map { entity ->
            DiscoveredPhoneFile(
                signature = entity.signature,
                folderUriString = folder.uriString,
                folderName = folder.name,
                relativeSubpath = entity.relativeSubpath,
                itemUriString = entity.itemUriString,
                fileName = entity.fileName,
                mimeType = entity.mimeType,
                category = runCatchingNonCancel { MediaCategory.valueOf(entity.category) }
                    .getOrDefault(FileClassifier.classify(entity.mimeType, entity.fileName)),
                fileSize = entity.fileSize,
                lastModified = entity.lastModified
            )
        }
        return com.example.data.scanner.RecursiveScanResult(
            folderUriString = folder.uriString,
            folderName = folder.name,
            hasPermission = true,
            files = files
        )
    }

    private fun cleanupStagedCopyIfOwned(itemUriString: String) {
        if (!itemUriString.startsWith("file://")) return
        runCatchingNonCancel {
            val parsed = Uri.parse(itemUriString)
            val path = parsed.path ?: return@runCatchingNonCancel
            val stagingRootPath = java.io.File(context.filesDir, "backup_staging").absolutePath
            if (path.startsWith(stagingRootPath)) {
                java.io.File(path).delete()
            }
        }
    }

    private fun List<BackupFolderSource>.toFolderStatsList(): List<FolderBackupStats> = map {
        FolderBackupStats(
            folderUriString = it.uriString,
            folderName = it.name,
            sourceKind = it.sourceKind,
            scannedCount = it.totalCount,
            matchingCount = it.matchingCount,
            uploadedCount = it.uploadedCount,
            waitingCount = it.waitingCount,
            skippedCount = it.skippedCount,
            failedCount = it.failedCount,
            hasPermission = it.hasPermission,
            lastError = it.lastError
        )
    }

    private fun checkNetworkEligibility(wifiOnly: Boolean): String? {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return null
        val network = cm.activeNetwork ?: return "No active internet connection — backup queued to resume automatically."
        val caps = cm.getNetworkCapabilities(network)
            ?: return "Network unavailable — backup queued to resume automatically."
        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
            return "Waiting for internet connectivity..."
        }
        if (wifiOnly) {
            val isUnmeteredOrWifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
            if (!isUnmeteredOrWifi) {
                return "Wi-Fi Only enabled — waiting for Wi-Fi connection."
            }
        }
        return null
    }

    private suspend fun publishAndEmit(
        status: FolderBackupStatus,
        onProgress: suspend (FolderBackupStatus) -> Unit
    ) {
        _backupStatusFlow.value = status
        onProgress(status)
    }
}
