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
import androidx.compose.foundation.layout.consumeWindowInsets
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
import com.example.data.model.ThemePreference
import com.example.data.model.TransferStatus
import com.example.ui.components.FolderBackupScannerDialog
import com.example.ui.components.PendingSafFolderConfigDialog
import com.example.ui.components.UploadSourceBottomSheet
import com.example.ui.navigation.ChannelSetupRoute
import com.example.ui.navigation.FileInspectorRoute
import com.example.ui.navigation.FilesRoute
import com.example.ui.navigation.FolderDetailRoute
import com.example.ui.navigation.HomeRoute
import com.example.ui.navigation.SearchRoute
import com.example.ui.navigation.SettingsRoute
import com.example.ui.navigation.UploadsRoute
import com.example.ui.screens.AuthAndChannelScreen
import com.example.ui.screens.DashboardScreen
import com.example.ui.screens.FileInspectorScreen
import com.example.ui.screens.FilesScreen
import com.example.ui.screens.FolderDetailScreen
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
                viewModel.onAppForegroundResumed()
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

    val safFolderPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree()
    ) { treeUri ->
        if (treeUri != null) {
            viewModel.preparePendingSafFolder(treeUri)
        } else {
            viewModel.setRegrantTargetFolderUri(null)
        }
    }

    val scannerDirectFilesPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            viewModel.preparePendingPickedFiles(uris, "Selected Files")
        } else {
            viewModel.setRegrantTargetFolderUri(null)
        }
    }

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { _ ->
        viewModel.runSelectedFoldersBackup {
            backupScannerOpen = false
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
                .consumeWindowInsets(innerPadding)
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
                            onOpenFile = { file -> navController.navigate(FileInspectorRoute(file.id)) },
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
                            onOpenFile = { file -> navController.navigate(FileInspectorRoute(file.id)) },
                            onUploadClick = { openUploadPicker("root") },
                            onConfigureChannel = { navController.navigate(ChannelSetupRoute) },
                            onDateSourceChange = viewModel::setDateGroupingSource,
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
                            onPrefetchThumbnails = viewModel::prefetchThumbnailsForFiles
                        )
                    }

                    composable<UploadsRoute> {
                        UploadsScreen(
                            state = state,
                            onUploadClick = { openUploadPicker("root") },
                            onOpenBackupScanner = { backupScannerOpen = true },
                            onConfigureChannel = { navController.navigate(ChannelSetupRoute) },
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
                            onLoadNextPage = viewModel::loadNextSearchPage,
                            onRetryPage = viewModel::retrySearchPage,
                            onOpenFile = { file -> navController.navigate(FileInspectorRoute(file.id)) },
                            onConfigureChannel = { navController.navigate(ChannelSetupRoute) },
                            onPrefetchThumbnails = viewModel::prefetchThumbnailsForFiles
                        )
                    }

                    composable<SettingsRoute> {
                        SettingsScreen(
                            state = state,
                            onSelectTheme = viewModel::setThemePreference,
                            onSetDateGroupingSource = viewModel::setDateGroupingSource,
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
                            onOpenFile = { file -> navController.navigate(FileInspectorRoute(file.id)) },
                            onUploadHere = { openUploadPicker(route.folderId) },
                            onConfigureChannel = { navController.navigate(ChannelSetupRoute) },
                            onDateSourceChange = viewModel::setDateGroupingSource,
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
                            onPrefetchThumbnails = viewModel::prefetchThumbnailsForFiles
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
            retryingFailed = state.retryingFailedBackup,
            blockedSafWarning = state.blockedSafWarning,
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
            onDismissBlockedWarning = viewModel::dismissBlockedSafWarning,
            onRescan = viewModel::scanBackupFolders,
            onAddFolderClick = {
                viewModel.setRegrantTargetFolderUri(null)
                safFolderPickerLauncher.launch(viewModel.defaultSafPickerInitialUri())
            },
            onCreateAppBackupFolder = viewModel::createAppBackupFolder,
            onPickFilesDirectlyClick = {
                viewModel.setRegrantTargetFolderUri(null)
                scannerDirectFilesPickerLauncher.launch(arrayOf("*/*"))
            },
            onRegrantFolderClick = { uri ->
                viewModel.setRegrantTargetFolderUri(uri)
                safFolderPickerLauncher.launch(viewModel.defaultSafPickerInitialUri())
            },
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
                val needsNotifPermission = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.POST_NOTIFICATIONS
                    ) != PackageManager.PERMISSION_GRANTED
                if (needsNotifPermission) {
                    notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                } else {
                    viewModel.runSelectedFoldersBackup {
                        backupScannerOpen = false
                    }
                }
            }
        )
    }

    state.pendingSafFolder?.let { draft ->
        PendingSafFolderConfigDialog(
            draft = draft,
            onUpdateName = viewModel::updatePendingSafFolderName,
            onToggleCategory = viewModel::togglePendingSafFolderCategory,
            onSetAllFilters = viewModel::setAllPendingSafFolderFilters,
            onCancel = viewModel::cancelPendingSafFolder,
            onConfirm = {
                viewModel.confirmPendingSafFolderAndBackup {
                    backupScannerOpen = false
                }
            }
        )
    }
}
