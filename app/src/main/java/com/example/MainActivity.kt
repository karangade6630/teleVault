package com.example

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import com.example.data.local.VaultFileEntity
import com.example.data.model.BackupFolderSource
import com.example.data.model.MediaCategory
import com.example.data.model.ThemePreference
import com.example.data.model.TransferStatus
import com.example.data.model.VaultFormatters
import com.example.data.scanner.RecursiveSafScanner
import com.example.ui.components.AddBackupSourceDialog
import com.example.ui.components.FileActionsSheetHost
import com.example.ui.components.FolderAccessRecoveryDialog
import com.example.ui.components.FolderBackupScannerDialog
import com.example.ui.components.NewFolderBackupConfigDialog
import com.example.ui.components.UploadSourceBottomSheet
import com.example.ui.navigation.ChannelSetupRoute
import com.example.ui.navigation.FileInspectorRoute
import com.example.ui.navigation.FilesRoute
import com.example.ui.navigation.FolderDetailRoute
import com.example.ui.navigation.HomeRoute
import com.example.ui.navigation.MediaGalleryRoute
import com.example.ui.navigation.SearchRoute
import com.example.ui.navigation.SettingsRoute
import com.example.ui.navigation.UploadsRoute
import com.example.ui.screens.AuthAndChannelScreen
import com.example.ui.screens.DashboardScreen
import com.example.ui.screens.FileInspectorScreen
import com.example.ui.screens.FilesScreen
import com.example.ui.screens.FolderDetailScreen
import com.example.ui.screens.FullScreenGalleryScreen
import com.example.ui.screens.SearchScreen
import com.example.ui.screens.SettingsScreen
import com.example.ui.screens.UploadsScreen
import com.example.ui.theme.TeleVaultTheme
import com.example.ui.viewmodel.VaultViewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val viewModel: VaultViewModel = viewModel()
            val state by viewModel.uiState.collectAsStateWithLifecycle()
            val darkTheme = when (state.themePreference) {
                ThemePreference.SYSTEM -> isSystemInDarkTheme()
                ThemePreference.LIGHT -> false
                ThemePreference.DARK -> true
            }

            TeleVaultTheme(darkTheme = darkTheme) {
                TeleVaultApp(viewModel = viewModel)
            }
        }
    }
}

private data class TopLevelNavItem(
    val route: Any,
    val label: String,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector,
    val testTag: String
)

@OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
@Composable
private fun TeleVaultApp(viewModel: VaultViewModel) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentDest = backStackEntry?.destination
    val snackbarHostState = remember { SnackbarHostState() }

    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val windowSizeClass = (context as? Activity)?.let { calculateWindowSizeClass(it) }
    val useRail = windowSizeClass?.widthSizeClass != WindowWidthSizeClass.Compact &&
        windowSizeClass != null

    DisposableEffect(lifecycleOwner, viewModel) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                viewModel.checkIncrementalBackupOnResume()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    var uploadSheetOpen by remember { mutableStateOf(false) }
    var targetUploadFolderId by remember { mutableStateOf("root") }
    var backupScannerOpen by remember { mutableStateOf(false) }
    var addSourceDialogOpen by remember { mutableStateOf(false) }
    var recoveryFolder by remember { mutableStateOf<BackupFolderSource?>(null) }
    var showSafBlockedHelper by remember { mutableStateOf(false) }
    var pendingCollectionDefaultName by remember { mutableStateOf("Downloads") }
    var pendingCollectionReplaceUri by remember { mutableStateOf<String?>(null) }
    var safLaunchOriginWasRecovery by remember { mutableStateOf(false) }
    var activeMoreFile by remember { mutableStateOf<VaultFileEntity?>(null) }

    val mediaPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia()
    ) { uris ->
        if (uris.isNotEmpty()) {
            viewModel.uploadUris(uris, targetUploadFolderId)
        }
    }

    val audioPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            viewModel.uploadUris(uris, targetUploadFolderId)
        }
    }

    val documentPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            viewModel.uploadUris(uris, targetUploadFolderId)
        }
    }

    val backupCollectionDocsLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        val replaceUri = pendingCollectionReplaceUri
        pendingCollectionReplaceUri = null
        if (uris.isNotEmpty()) {
            viewModel.preparePendingPickedFiles(
                uris = uris,
                defaultFolderName = pendingCollectionDefaultName,
                replaceFolderUri = replaceUri
            )
        }
    }

    val backupCollectionMediaLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia()
    ) { uris ->
        val replaceUri = pendingCollectionReplaceUri
        pendingCollectionReplaceUri = null
        if (uris.isNotEmpty()) {
            viewModel.preparePendingPickedFiles(
                uris = uris,
                defaultFolderName = pendingCollectionDefaultName,
                replaceFolderUri = replaceUri
            )
        }
    }

    val safFolderPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree()
    ) { treeUri ->
        val wasRecovery = safLaunchOriginWasRecovery
        safLaunchOriginWasRecovery = false
        if (treeUri != null) {
            recoveryFolder = null
            showSafBlockedHelper = false
            viewModel.preparePendingSafFolder(treeUri)
        } else {
            viewModel.setRegrantTargetFolderUri(null)
            if (!wasRecovery) {
                showSafBlockedHelper = true
            }
        }
    }

    var pendingNotificationAction by remember { mutableStateOf<(() -> Unit)?>(null) }

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { _ ->
        val action = pendingNotificationAction
        pendingNotificationAction = null
        if (action != null) {
            action()
        } else {
            viewModel.runSelectedFoldersBackup {
                backupScannerOpen = false
            }
        }
    }

    val runWithNotificationPermission: (() -> Unit) -> Unit = { action ->
        val needsNotifPermission = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) != PackageManager.PERMISSION_GRANTED
        if (needsNotifPermission) {
            pendingNotificationAction = action
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            action()
        }
    }

    LaunchedEffect(state.statusBanner, state.errorBanner) {
        val msg = state.errorBanner ?: state.statusBanner
        if (!msg.isNullOrBlank()) {
            snackbarHostState.showSnackbar(msg)
            viewModel.clearBanners()
        }
    }

    val topLevelItems = remember {
        listOf(
            TopLevelNavItem(HomeRoute, "Home", Icons.Filled.Home, Icons.Outlined.Home, "tab_home"),
            TopLevelNavItem(FilesRoute, "Files", Icons.Filled.Folder, Icons.Outlined.Folder, "tab_files"),
            TopLevelNavItem(UploadsRoute, "Uploads", Icons.Filled.CloudUpload, Icons.Outlined.CloudUpload, "tab_uploads"),
            TopLevelNavItem(SearchRoute, "Search", Icons.Filled.Search, Icons.Outlined.Search, "tab_search"),
            TopLevelNavItem(SettingsRoute, "Settings", Icons.Filled.Settings, Icons.Outlined.Settings, "tab_settings")
        )
    }

    val showChrome = currentDest?.hasRoute<HomeRoute>() == true ||
        currentDest?.hasRoute<FilesRoute>() == true ||
        currentDest?.hasRoute<UploadsRoute>() == true ||
        currentDest?.hasRoute<SearchRoute>() == true ||
        currentDest?.hasRoute<SettingsRoute>() == true

    val activeUploadCount = maxOf(
        state.transfers.count { it.status == TransferStatus.ACTIVE || it.status == TransferStatus.QUEUED },
        state.uploadBatchSummary.uploadingCount + state.uploadBatchSummary.pendingCount
    )

    val openUploadPicker: (String) -> Unit = { folderId ->
        targetUploadFolderId = folderId
        uploadSheetOpen = true
    }

    val openVaultFile: (VaultFileEntity, String?, Boolean, Boolean) -> Unit = { file, folderId, fromSearch, fromDashboard ->
        val category = VaultFormatters.classifyMimeType(file.mimeType, file.fileName)
        if (category == MediaCategory.IMAGE) {
            val route = MediaGalleryRoute(
                startFileId = file.id,
                folderId = folderId,
                fromSearch = fromSearch,
                fromDashboard = fromDashboard
            )
            viewModel.openGallery(route)
            navController.navigate(route)
        } else {
            navController.navigate(FileInspectorRoute(file.id))
        }
    }

    val navigateTab: (Any) -> Unit = { route ->
        navController.navigate(route) {
            popUpTo(navController.graph.findStartDestination().id) {
                saveState = true
            }
            launchSingleTop = true
            restoreState = true
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
        bottomBar = {
            if (showChrome && !useRail) {
                NavigationBar(windowInsets = WindowInsets.navigationBars) {
                    topLevelItems.forEach { item ->
                        val selected = when (item.route) {
                            HomeRoute -> currentDest?.hasRoute<HomeRoute>() == true
                            FilesRoute -> currentDest?.hasRoute<FilesRoute>() == true
                            UploadsRoute -> currentDest?.hasRoute<UploadsRoute>() == true
                            SearchRoute -> currentDest?.hasRoute<SearchRoute>() == true
                            SettingsRoute -> currentDest?.hasRoute<SettingsRoute>() == true
                            else -> false
                        }
                        NavigationBarItem(
                            selected = selected,
                            onClick = { navigateTab(item.route) },
                            icon = {
                                BadgedBox(
                                    badge = {
                                        if (item.route == UploadsRoute && activeUploadCount > 0) {
                                            Badge { Text(activeUploadCount.toString()) }
                                        }
                                    }
                                ) {
                                    Icon(
                                        imageVector = if (selected) item.selectedIcon else item.unselectedIcon,
                                        contentDescription = item.label
                                    )
                                }
                            },
                            label = { Text(item.label) },
                            modifier = Modifier.testTag(item.testTag)
                        )
                    }
                }
            }
        }
    ) { innerPadding ->
        Row(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            if (showChrome && useRail) {
                NavigationRail {
                    topLevelItems.forEach { item ->
                        val selected = when (item.route) {
                            HomeRoute -> currentDest?.hasRoute<HomeRoute>() == true
                            FilesRoute -> currentDest?.hasRoute<FilesRoute>() == true
                            UploadsRoute -> currentDest?.hasRoute<UploadsRoute>() == true
                            SearchRoute -> currentDest?.hasRoute<SearchRoute>() == true
                            SettingsRoute -> currentDest?.hasRoute<SettingsRoute>() == true
                            else -> false
                        }
                        NavigationRailItem(
                            selected = selected,
                            onClick = { navigateTab(item.route) },
                            icon = {
                                BadgedBox(
                                    badge = {
                                        if (item.route == UploadsRoute && activeUploadCount > 0) {
                                            Badge { Text(activeUploadCount.toString()) }
                                        }
                                    }
                                ) {
                                    Icon(
                                        imageVector = if (selected) item.selectedIcon else item.unselectedIcon,
                                        contentDescription = item.label
                                    )
                                }
                            },
                            label = { Text(item.label) },
                            modifier = Modifier.testTag(item.testTag)
                        )
                    }
                }
            }

            Box(modifier = Modifier.weight(1f)) {
                NavHost(
                    navController = navController,
                    startDestination = HomeRoute
                ) {
                    composable<HomeRoute> {
                        DashboardScreen(
                            state = state,
                            onUploadClick = { openUploadPicker("root") },
                            onConfigureChannel = { navController.navigate(ChannelSetupRoute) },
                            onSyncChannel = viewModel::syncChannel,
                            onLoadOlderHistory = viewModel::loadOlderChannelHistory,
                            onOpenCategory = { category ->
                                viewModel.setSearchCategory(category)
                                navigateTab(SearchRoute)
                            },
                            onOpenFilesTab = { navigateTab(FilesRoute) },
                            onOpenUploadsTab = { navigateTab(UploadsRoute) },
                            onOpenFile = { file -> openVaultFile(file, null, false, true) },
                            onMoreFile = { activeMoreFile = it },
                            onPrefetchThumbnails = viewModel::prefetchThumbnailsForFiles
                        )
                    }

                    composable<FilesRoute> {
                        FilesScreen(
                            state = state,
                            onCreateFolder = { name -> viewModel.createFolder(name, "root") },
                            onOpenFolder = { folder ->
                                viewModel.clearSelection()
                                navController.navigate(FolderDetailRoute(folder.id))
                            },
                            onOpenFile = { file -> openVaultFile(file, null, false, false) },
                            onUploadClick = { openUploadPicker("root") },
                            onSetViewMode = viewModel::setFilesViewMode,
                            onCategoryFilterChange = viewModel::setFilesCategoryFilter,
                            onSearchQueryChange = viewModel::setFilesSearchQuery,
                            onSortChange = viewModel::setFilesSort,
                            onLoadNextPage = viewModel::loadNextFilesPage,
                            onRetryPage = viewModel::retryFilesPage,
                            onEnterSelectionMode = viewModel::enterSelectionMode,
                            onSelectAll = viewModel::selectAllFiles,
                            onToggleSelect = viewModel::toggleFileSelection,
                            onClearSelection = viewModel::clearSelection,
                            onMoveSelected = viewModel::moveSelectedFiles,
                            onSetHoldSelected = viewModel::setSelectedHold,
                            onDeleteSelected = viewModel::deleteSelectedFiles,
                            onRestoreFile = viewModel::restoreFile,
                            onPurgeFile = { id -> viewModel.purgeFile(id) },
                            onMoreFile = { activeMoreFile = it },
                            onPrefetchThumbnails = viewModel::prefetchThumbnailsForFiles
                        )
                    }

                    composable<UploadsRoute> {
                        UploadsScreen(
                            state = state,
                            onUploadClick = { openUploadPicker("root") },
                            onOpenBackupScanner = { backupScannerOpen = true },
                            onRetryFailedBackup = viewModel::retryFailedBackupItems,
                            onClearFailedBackup = viewModel::clearFailedBackupItems,
                            onCancelBackup = viewModel::cancelActiveBackup,
                            onCancelManualUploads = viewModel::cancelAllActiveManualUploads,
                            onRetryManualUploads = viewModel::retryAllFailedUploads,
                            onSearchQueryChange = viewModel::setTransfersSearchQuery,
                            onStatusFilterChange = viewModel::setTransfersStatusFilter,
                            onSortChange = viewModel::setTransfersSort,
                            onLoadNextPage = viewModel::loadNextTransfersPage,
                            onRetryPage = viewModel::retryTransfersPage,
                            onDismissTransfer = viewModel::dismissTransfer,
                            onClearFinished = viewModel::clearFinishedTransfers
                        )
                    }

                    composable<SearchRoute> {
                        SearchScreen(
                            state = state,
                            onQueryChange = viewModel::setSearchQuery,
                            onCategoryChange = viewModel::setSearchCategory,
                            onSortChange = viewModel::setSearchSort,
                            onSetViewMode = viewModel::setFilesViewMode,
                            onLoadNextPage = viewModel::loadNextSearchPage,
                            onRetryPage = viewModel::retrySearchPage,
                            onOpenFile = { file -> openVaultFile(file, null, true, false) },
                            onToggleSelect = viewModel::toggleFileSelection,
                            onMoreFile = { activeMoreFile = it },
                            onPrefetchThumbnails = viewModel::prefetchThumbnailsForFiles
                        )
                    }

                    composable<SettingsRoute> {
                        SettingsScreen(
                            state = state,
                            onSelectTheme = viewModel::setThemePreference,
                            onOpenChannelSetup = { navController.navigate(ChannelSetupRoute) },
                            onOpenBackupScanner = { backupScannerOpen = true },
                            onUpdateBackgroundPreferences = viewModel::updateBackgroundPreferences,
                            onCancelBackup = viewModel::cancelActiveBackup,
                            onLogoutAccount = viewModel::logoutAndDisconnect,
                            onSaveMetadataLimit = viewModel::setMetadataLimit,
                            onClearCache = viewModel::clearCache
                        )
                    }

                    composable<FolderDetailRoute> { entry ->
                        val route = entry.toRoute<FolderDetailRoute>()
                        FolderDetailScreen(
                            folderId = route.folderId,
                            state = state,
                            onOpenFolderDetail = viewModel::openFolderDetail,
                            onBack = {
                                viewModel.clearSelection()
                                navController.popBackStack()
                            },
                            onCreateSubfolder = viewModel::createFolder,
                            onRenameFolder = viewModel::renameFolder,
                            onDeleteFolder = viewModel::deleteFolder,
                            onOpenFolder = { folder ->
                                viewModel.clearSelection()
                                navController.navigate(FolderDetailRoute(folder.id))
                            },
                            onOpenFile = { file -> openVaultFile(file, route.folderId, false, false) },
                            onUploadHere = { openUploadPicker(route.folderId) },
                            onSetViewMode = viewModel::setFilesViewMode,
                            onCategoryFilterChange = viewModel::setFolderCategoryFilter,
                            onSearchQueryChange = viewModel::setFolderSearchQuery,
                            onSortChange = viewModel::setFolderSort,
                            onLoadNextPage = viewModel::loadNextFolderFilesPage,
                            onRetryPage = viewModel::retryFolderFilesPage,
                            onEnterSelectionMode = viewModel::enterSelectionMode,
                            onSelectAll = viewModel::selectAllFiles,
                            onToggleSelect = viewModel::toggleFileSelection,
                            onClearSelection = viewModel::clearSelection,
                            onMoveSelected = viewModel::moveSelectedFiles,
                            onSetHoldSelected = viewModel::setSelectedHold,
                            onDeleteSelected = viewModel::deleteSelectedFiles,
                            onMoreFile = { activeMoreFile = it },
                            onPrefetchThumbnails = viewModel::prefetchThumbnailsForFiles
                        )
                    }

                    composable<MediaGalleryRoute> { entry ->
                        val route = entry.toRoute<MediaGalleryRoute>()
                        val galleryImages by viewModel.galleryImages.collectAsStateWithLifecycle()
                        val galleryLoading by viewModel.galleryLoading.collectAsStateWithLifecycle()
                        LaunchedEffect(route) {
                            if (galleryImages.none { it.id == route.startFileId }) {
                                viewModel.openGallery(route)
                            }
                        }
                        FullScreenGalleryScreen(
                            startFileId = route.startFileId,
                            images = galleryImages,
                            isLoading = galleryLoading,
                            state = state,
                            onBack = { navController.popBackStack() },
                            onEnsureDownloaded = viewModel::getOrDownloadLocalFile,
                            onPrefetchThumbnails = viewModel::prefetchThumbnailsForFiles,
                            onShareFile = { fileId -> viewModel.shareFile(context, fileId) },
                            onSaveToDevice = viewModel::saveFileToDownloads,
                            onToggleSelect = viewModel::toggleFileSelection,
                            onRenameFile = viewModel::renameFile,
                            onMoveFile = viewModel::moveSingleFile,
                            onToggleHold = viewModel::toggleSingleHold,
                            onOpenInspector = { fileId -> navController.navigate(FileInspectorRoute(fileId)) },
                            onOpenWith = { fileId -> viewModel.openFileWith(context, fileId) },
                            onSoftDelete = viewModel::softDeleteFile
                        )
                    }

                    composable<FileInspectorRoute> { entry ->
                        val route = entry.toRoute<FileInspectorRoute>()
                        val observedFile by viewModel.observeFile(route.fileId)
                            .collectAsStateWithLifecycle(initialValue = null)
                        FileInspectorScreen(
                            file = observedFile,
                            folders = state.folders,
                            thumbnailPath = state.thumbnailPaths[route.fileId],
                            onBack = { navController.popBackStack() },
                            onEnsureDownloaded = viewModel::getOrDownloadLocalFile,
                            onPrefetchThumbnails = viewModel::prefetchThumbnailsForFiles,
                            onToggleHold = viewModel::toggleSingleHold,
                            onMoveFile = viewModel::moveSingleFile,
                            onRenameFile = viewModel::renameFile,
                            onSaveToDevice = viewModel::saveFileToDownloads,
                            onSaveMetadata = viewModel::updateFileMetadata,
                            onSoftDelete = viewModel::softDeleteFile,
                            onPurge = viewModel::purgeFile
                        )
                    }

                    composable<ChannelSetupRoute> {
                        AuthAndChannelScreen(
                            step = state.onboardingStep,
                            busy = state.authBusy,
                            errorText = state.authError,
                            hasBackendAuthUrl = state.hasBackendAuthUrl,
                            connectionConfig = state.authConnectionConfig,
                            backendHealth = state.backendHealth,
                            backendProbeBusy = state.backendProbeBusy,
                            onPrepare = viewModel::prepareAuthOnboarding,
                            onBack = { navController.popBackStack() },
                            onSendPhoneCode = viewModel::sendPhoneCode,
                            onResendOtp = viewModel::resendOtpCode,
                            onVerifyOtp = viewModel::verifyOtpCode,
                            onVerifyTwoFactor = viewModel::verifyTwoFactorPassword,
                            onResetToPhone = viewModel::resetToPhoneEntry,
                            onSaveConnectionSettings = viewModel::saveAuthConnectionSettings,
                            onTestBackendConnection = viewModel::testBackendConnection,
                            onCreatePrivateChannel = { title ->
                                viewModel.createAndBindPrivateChannel(title) {
                                    navController.popBackStack()
                                }
                            },
                            onBindExistingChannel = { channel ->
                                viewModel.bindExistingPrivateChannel(channel) {
                                    navController.popBackStack()
                                }
                            },
                            onRefreshChannels = viewModel::refreshDiscoveryChannels
                        )
                    }
                }
            }
        }
    }

    if (uploadSheetOpen) {
        UploadSourceBottomSheet(
            onPickPhotosAndVideos = {
                mediaPickerLauncher.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)
                )
            },
            onPickAudio = {
                audioPickerLauncher.launch(arrayOf("audio/*"))
            },
            onPickDocuments = {
                documentPickerLauncher.launch(arrayOf("*/*"))
            },
            onDismiss = { uploadSheetOpen = false }
        )
    }

    if (backupScannerOpen) {
        FolderBackupScannerDialog(
            config = state.backupConfig,
            status = state.backupStatus,
            failedItems = state.failedBackupItems,
            isChannelConnected = state.channelConfig.isConnected,
            channelTitle = state.channelConfig.channelTitle,
            scannedPreviewFolderUri = state.scannedPreviewFolderUri,
            pagedScannedFiles = state.pagedScannedFiles,
            scannedCategoryFilter = state.scannedCategoryFilter,
            scannedSearchQuery = state.scannedSearchQuery,
            scannedSort = state.scannedSort,
            onDismiss = {
                viewModel.closeScannedPreview()
                backupScannerOpen = false
            },
            onRescan = viewModel::scanBackupFolders,
            onAddFolderClick = { addSourceDialogOpen = true },
            onRecoverFolder = { folder -> recoveryFolder = folder },
            onToggleFolder = viewModel::toggleBackupFolderSelected,
            onRemoveFolder = viewModel::removeBackupFolder,
            onToggleFolderFilter = viewModel::toggleFolderFilterCategory,
            onSetAllFolderFilters = viewModel::setAllFolderFilters,
            onOpenScannedPreview = viewModel::openScannedPreview,
            onCloseScannedPreview = viewModel::closeScannedPreview,
            onScannedCategoryChange = viewModel::setScannedCategoryFilter,
            onScannedSearchChange = viewModel::setScannedSearchQuery,
            onScannedSortChange = viewModel::setScannedSort,
            onLoadNextScannedPage = viewModel::loadNextScannedPage,
            onRetryScannedPage = viewModel::retryScannedPage,
            onUpdateToggles = viewModel::updateBackupToggles,
            onUpdateBackgroundPreferences = viewModel::updateBackgroundPreferences,
            onRetryFailed = viewModel::retryFailedBackupItems,
            onClearFailed = viewModel::clearFailedBackupItems,
            onCancelBackup = viewModel::cancelActiveBackup,
            onStartBackup = {
                runWithNotificationPermission {
                    viewModel.runSelectedFoldersBackup {
                        backupScannerOpen = false
                    }
                }
            }
        )
    }

    if (addSourceDialogOpen) {
        AddBackupSourceDialog(
            onPickSafFolder = {
                addSourceDialogOpen = false
                viewModel.setRegrantTargetFolderUri(null)
                safLaunchOriginWasRecovery = false
                safFolderPickerLauncher.launch(RecursiveSafScanner.defaultDocumentsInitialTreeUri())
            },
            onPickDocuments = {
                addSourceDialogOpen = false
                pendingCollectionDefaultName = "Downloads"
                pendingCollectionReplaceUri = null
                backupCollectionDocsLauncher.launch(arrayOf("*/*"))
            },
            onPickMedia = {
                addSourceDialogOpen = false
                pendingCollectionDefaultName = "Phone Media"
                pendingCollectionReplaceUri = null
                backupCollectionMediaLauncher.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)
                )
            },
            onDismiss = { addSourceDialogOpen = false }
        )
    }

    if (recoveryFolder != null || showSafBlockedHelper) {
        val targetFolder = recoveryFolder
        FolderAccessRecoveryDialog(
            folder = targetFolder,
            isCancelledPrompt = showSafBlockedHelper && targetFolder == null,
            onRetrySafFolder = {
                recoveryFolder = null
                showSafBlockedHelper = false
                viewModel.setRegrantTargetFolderUri(targetFolder?.uriString)
                safLaunchOriginWasRecovery = targetFolder != null
                safFolderPickerLauncher.launch(RecursiveSafScanner.defaultDocumentsInitialTreeUri())
            },
            onPickDocumentsFallback = {
                recoveryFolder = null
                showSafBlockedHelper = false
                pendingCollectionDefaultName = targetFolder?.name ?: "Downloads"
                pendingCollectionReplaceUri = targetFolder?.uriString
                backupCollectionDocsLauncher.launch(arrayOf("*/*"))
            },
            onPickMediaFallback = {
                recoveryFolder = null
                showSafBlockedHelper = false
                pendingCollectionDefaultName = targetFolder?.name ?: "Phone Media"
                pendingCollectionReplaceUri = targetFolder?.uriString
                backupCollectionMediaLauncher.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)
                )
            },
            onRemoveFolder = targetFolder?.let { broken ->
                {
                    recoveryFolder = null
                    viewModel.removeBackupFolder(broken.uriString)
                }
            },
            onDismiss = {
                recoveryFolder = null
                showSafBlockedHelper = false
                viewModel.setRegrantTargetFolderUri(null)
            }
        )
    }

    state.pendingSafFolder?.let { draft ->
        NewFolderBackupConfigDialog(
            draft = draft,
            onNameChange = viewModel::updatePendingSafFolderName,
            onToggleCategory = viewModel::togglePendingSafFolderCategory,
            onSetAllFilters = viewModel::setAllPendingSafFolderFilters,
            onConfirmScanAndBackup = {
                runWithNotificationPermission {
                    viewModel.confirmPendingSafFolderAndBackup {
                        backupScannerOpen = false
                    }
                }
            },
            onCancel = viewModel::cancelPendingSafFolder
        )
    }

    FileActionsSheetHost(
        activeFile = activeMoreFile,
        folders = state.folders,
        onDismissSheet = { activeMoreFile = null },
        onOpenPreview = { file ->
            val folderId = if (currentDest?.hasRoute<FolderDetailRoute>() == true) state.activeFolderId else null
            val fromSearch = currentDest?.hasRoute<SearchRoute>() == true
            val fromDashboard = currentDest?.hasRoute<HomeRoute>() == true
            openVaultFile(file, folderId, fromSearch, fromDashboard)
        },
        onOpenInspector = { file -> navController.navigate(FileInspectorRoute(file.id)) },
        onRenameFile = viewModel::renameFile,
        onMoveFile = viewModel::moveSingleFile,
        onShareFile = { fileId -> viewModel.shareFile(context, fileId) },
        onDownloadFile = viewModel::saveFileToDownloads,
        onOpenWith = { fileId -> viewModel.openFileWith(context, fileId) },
        onToggleHold = viewModel::toggleSingleHold,
        onSoftDelete = { fileId -> viewModel.softDeleteFile(fileId) }
    )
}
