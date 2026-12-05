package com.example.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.NavigateBefore
import androidx.compose.material.icons.automirrored.outlined.NavigateNext
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.LockOpen
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.model.MediaCategory
import com.example.data.model.VaultFormatters
import com.example.ui.components.DeleteFileConfirmationDialog
import com.example.ui.components.FolderPickerDialog
import com.example.ui.components.RenameFileDialog
import com.example.ui.viewmodel.VaultUiState
import com.example.util.runCatchingNonCancel
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FullScreenGalleryScreen(
    startFileId: String,
    folderId: String?,
    fromSearch: Boolean,
    state: VaultUiState,
    onBack: () -> Unit,
    onEnsureDownloaded: suspend (String) -> Result<File>,
    onPrefetchThumbnails: (List<VaultFileEntity>) -> Unit,
    onShareFile: (String) -> Unit,
    onSaveToDevice: (String) -> Unit,
    onToggleSelect: (String) -> Unit,
    onRenameFile: (String, String) -> Unit,
    onMoveFile: (String, String) -> Unit,
    onToggleHold: (String, Boolean) -> Unit,
    onOpenInspector: (String) -> Unit,
    onOpenWith: (String) -> Unit,
    onSoftDelete: (String, () -> Unit) -> Unit,
    modifier: Modifier = Modifier
) {
    val images = remember(
        state.files,
        state.pagedFiles.items,
        state.pagedFolderFiles.items,
        state.pagedSearch.items,
        folderId,
        fromSearch,
        state.searchQuery,
        state.searchCategory
    ) {
        val allFiles = (state.files + state.pagedFiles.items + state.pagedFolderFiles.items + state.pagedSearch.items).distinctBy { it.id }
        val base = when {
            folderId != null && folderId != "root" -> allFiles.filter { it.folderId == folderId }
            fromSearch -> {
                val q = state.searchQuery.trim().lowercase(Locale.US)
                allFiles.filter { file ->
                    val matchesQuery = q.isEmpty() ||
                        file.fileName.lowercase(Locale.US).contains(q) ||
                        file.mimeType.lowercase(Locale.US).contains(q)
                    val matchesCat = state.searchCategory == MediaCategory.ALL ||
                        VaultFormatters.classifyMimeType(file.mimeType, file.fileName) == state.searchCategory
                    matchesQuery && matchesCat
                }
            }
            else -> allFiles
        }
        base.filter { VaultFormatters.classifyMimeType(it.mimeType, it.fileName) == MediaCategory.IMAGE }
    }

    LaunchedEffect(images.isEmpty()) {
        if (images.isEmpty()) {
            onBack()
        }
    }

    if (images.isEmpty()) {
        Box(
            modifier = modifier
                .fillMaxSize()
                .background(Color.Black),
            contentAlignment = Alignment.Center
        ) {
            CircularProgressIndicator(color = Color.White)
        }
        return
    }

    val initialIndex = remember(startFileId, images) {
        images.indexOfFirst { it.id == startFileId }.takeIf { it >= 0 } ?: 0
    }
    val pagerState = rememberPagerState(initialPage = initialIndex, pageCount = { images.size })
    val scope = rememberCoroutineScope()

    var showChrome by remember { mutableStateOf(true) }
    var isCurrentZoomed by remember { mutableStateOf(false) }
    var showInfoSheet by remember { mutableStateOf(false) }
    var showEditSheet by remember { mutableStateOf(false) }
    var renameTarget by remember { mutableStateOf<VaultFileEntity?>(null) }
    var moveTarget by remember { mutableStateOf<VaultFileEntity?>(null) }
    var deleteTarget by remember { mutableStateOf<VaultFileEntity?>(null) }
    var localPaths by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var downloadingIds by remember { mutableStateOf<Set<String>>(emptySet()) }

    val safeIndex = pagerState.currentPage.coerceIn(0, images.lastIndex)
    val currentImage = images[safeIndex]

    LaunchedEffect(currentImage.id, state.channelConfig.isConnected) {
        val neighbors = listOfNotNull(
            images.getOrNull(safeIndex - 1),
            currentImage,
            images.getOrNull(safeIndex + 1)
        )
        if (state.channelConfig.isConnected) {
            onPrefetchThumbnails(neighbors)
        }
        val cached = currentImage.localCachePath?.takeIf { File(it).exists() && File(it).length() > 0L }
            ?: localPaths[currentImage.id]?.takeIf { File(it).exists() && File(it).length() > 0L }
        if (cached == null &&
            currentImage.telegramMessageId != null &&
            currentImage.telegramMessageId > 0L &&
            currentImage.fileSize <= 25L * 1024L * 1024L &&
            currentImage.id !in downloadingIds
        ) {
            downloadingIds = downloadingIds + currentImage.id
            onEnsureDownloaded(currentImage.id).onSuccess { downloaded ->
                localPaths = localPaths + (currentImage.id to downloaded.absolutePath)
            }
            downloadingIds = downloadingIds - currentImage.id
        }
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(Color.Black)
            .testTag("fullscreen_gallery_root")
    ) {
        HorizontalPager(
            state = pagerState,
            userScrollEnabled = !isCurrentZoomed,
            key = { index -> images[index].id },
            modifier = Modifier
                .fillMaxSize()
                .testTag("gallery_pager")
        ) { page ->
            val file = images[page]
            val hdPath = localPaths[file.id]?.takeIf { File(it).exists() && File(it).length() > 0L }
                ?: file.localCachePath?.takeIf { File(it).exists() && File(it).length() > 0L }
            val thumbPath = state.thumbnailPaths[file.id]?.takeIf { File(it).exists() && File(it).length() > 0L }
            val displayPath = hdPath ?: thumbPath
            val isLoadingHd = hdPath == null && file.id in downloadingIds

            GalleryZoomablePage(
                file = file,
                displayPath = displayPath,
                isLoadingHd = isLoadingHd,
                isActivePage = page == safeIndex,
                onTap = { showChrome = !showChrome },
                onZoomChanged = { zoomed ->
                    if (page == safeIndex) {
                        isCurrentZoomed = zoomed
                    }
                }
            )
        }

        AnimatedVisibility(
            visible = showChrome,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.align(Alignment.TopCenter)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.62f))
                    .windowInsetsPadding(WindowInsets.statusBars)
                    .padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(
                    onClick = onBack,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .testTag("gallery_back_button")
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Outlined.ArrowBack,
                        contentDescription = "Back",
                        tint = Color.White
                    )
                }
                Spacer(Modifier.width(4.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = currentImage.fileName,
                        style = MaterialTheme.typography.titleMedium,
                        color = Color.White,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = "${safeIndex + 1} of ${images.size} · ${VaultFormatters.formatBytes(currentImage.fileSize)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White.copy(alpha = 0.78f)
                    )
                }
                if (currentImage.temporaryHold) {
                    Icon(
                        imageVector = Icons.Outlined.Lock,
                        contentDescription = "Temporary Hold active",
                        tint = Color(0xFFFFD54F),
                        modifier = Modifier.padding(end = 10.dp)
                    )
                }
            }
        }

        AnimatedVisibility(
            visible = showChrome && images.size > 1 && !isCurrentZoomed,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier
                .align(Alignment.CenterStart)
                .padding(start = 8.dp)
        ) {
            if (safeIndex > 0) {
                IconButton(
                    onClick = {
                        scope.launch { pagerState.animateScrollToPage(safeIndex - 1) }
                    },
                    modifier = Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.45f))
                        .testTag("gallery_prev_button")
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Outlined.NavigateBefore,
                        contentDescription = "Previous image",
                        tint = Color.White
                    )
                }
            }
        }

        AnimatedVisibility(
            visible = showChrome && images.size > 1 && !isCurrentZoomed,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier
                .align(Alignment.CenterEnd)
                .padding(end = 8.dp)
        ) {
            if (safeIndex < images.lastIndex) {
                IconButton(
                    onClick = {
                        scope.launch { pagerState.animateScrollToPage(safeIndex + 1) }
                    },
                    modifier = Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.45f))
                        .testTag("gallery_next_button")
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Outlined.NavigateNext,
                        contentDescription = "Next image",
                        tint = Color.White
                    )
                }
            }
        }

        AnimatedVisibility(
            visible = showChrome,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.align(Alignment.BottomCenter)
        ) {
            val isSelected = currentImage.id in state.selectedFileIds
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.72f))
                    .windowInsetsPadding(WindowInsets.navigationBars)
                    .padding(horizontal = 4.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically
            ) {
                GalleryBottomAction(
                    icon = Icons.Outlined.Share,
                    label = "Share",
                    testTag = "gallery_share_button",
                    onClick = { onShareFile(currentImage.id) }
                )
                GalleryBottomAction(
                    icon = Icons.Outlined.Download,
                    label = "Download",
                    testTag = "gallery_download_button",
                    onClick = { onSaveToDevice(currentImage.id) }
                )
                GalleryBottomAction(
                    icon = if (isSelected) Icons.Outlined.CheckBox else Icons.Outlined.CheckBoxOutlineBlank,
                    label = if (isSelected) "Selected" else "Select",
                    tint = if (isSelected) MaterialTheme.colorScheme.primary else Color.White,
                    testTag = "gallery_select_button",
                    onClick = { onToggleSelect(currentImage.id) }
                )
                GalleryBottomAction(
                    icon = Icons.Outlined.Info,
                    label = "Info",
                    testTag = "gallery_info_button",
                    onClick = { showInfoSheet = true }
                )
                GalleryBottomAction(
                    icon = Icons.Outlined.Edit,
                    label = "Edit",
                    testTag = "gallery_edit_button",
                    onClick = { showEditSheet = true }
                )
                GalleryBottomAction(
                    icon = Icons.Outlined.Delete,
                    label = "Delete",
                    tint = if (currentImage.temporaryHold) Color.White.copy(alpha = 0.5f) else Color(0xFFFF8A80),
                    testTag = "gallery_delete_button",
                    onClick = { deleteTarget = currentImage }
                )
            }
        }
    }

    if (showInfoSheet) {
        GalleryInfoSheet(
            file = currentImage,
            folders = state.folders,
            onOpenFullInspector = {
                showInfoSheet = false
                onOpenInspector(currentImage.id)
            },
            onDismiss = { showInfoSheet = false }
        )
    }

    if (showEditSheet) {
        ModalBottomSheet(onDismissRequest = { showEditSheet = false }) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 24.dp)
            ) {
                Text(
                    text = "Manage Image",
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp)
                )
                ListItem(
                    headlineContent = { Text("Rename") },
                    leadingContent = { Icon(Icons.Outlined.DriveFileRenameOutline, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            showEditSheet = false
                            renameTarget = currentImage
                        }
                        .testTag("gallery_edit_rename")
                )
                ListItem(
                    headlineContent = { Text("Move to Folder") },
                    leadingContent = { Icon(Icons.Outlined.DriveFileMove, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            showEditSheet = false
                            moveTarget = currentImage
                        }
                        .testTag("gallery_edit_move")
                )
                ListItem(
                    headlineContent = {
                        Text(if (currentImage.temporaryHold) "Release Temporary Hold" else "Apply Temporary Hold")
                    },
                    leadingContent = {
                        Icon(
                            if (currentImage.temporaryHold) Icons.Outlined.LockOpen else Icons.Outlined.Lock,
                            contentDescription = null
                        )
                    },
                    modifier = Modifier
                        .clickable {
                            showEditSheet = false
                            onToggleHold(currentImage.id, currentImage.temporaryHold)
                        }
                        .testTag("gallery_edit_hold")
                )
                ListItem(
                    headlineContent = { Text("Edit Object Metadata") },
                    leadingContent = { Icon(Icons.Outlined.Tune, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            showEditSheet = false
                            onOpenInspector(currentImage.id)
                        }
                        .testTag("gallery_edit_inspector")
                )
                ListItem(
                    headlineContent = { Text("Open With External App…") },
                    leadingContent = { Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null) },
                    modifier = Modifier
                        .clickable {
                            showEditSheet = false
                            onOpenWith(currentImage.id)
                        }
                        .testTag("gallery_edit_open_with")
                )
            }
        }
    }

    renameTarget?.let { target ->
        RenameFileDialog(
            currentName = target.fileName,
            onConfirm = { nextName ->
                renameTarget = null
                onRenameFile(target.id, nextName)
            },
            onDismiss = { renameTarget = null }
        )
    }

    moveTarget?.let { target ->
        FolderPickerDialog(
            title = "Move \"${target.fileName}\"",
            folders = state.folders,
            excludeFolderId = target.folderId,
            onSelect = { destFolderId ->
                moveTarget = null
                onMoveFile(target.id, destFolderId)
            },
            onDismiss = { moveTarget = null }
        )
    }

    deleteTarget?.let { target ->
        DeleteFileConfirmationDialog(
            fileName = target.fileName,
            temporaryHold = target.temporaryHold,
            onConfirm = {
                deleteTarget = null
                val wasLast = images.size <= 1
                onSoftDelete(target.id) {
                    if (wasLast) onBack()
                }
            },
            onDismiss = { deleteTarget = null }
        )
    }
}

@Composable
private fun GalleryZoomablePage(
    file: VaultFileEntity,
    displayPath: String?,
    isLoadingHd: Boolean,
    isActivePage: Boolean,
    onTap: () -> Unit,
    onZoomChanged: (Boolean) -> Unit
) {
    val context = LocalContext.current
    var scale by remember(file.id) { mutableFloatStateOf(1f) }
    var offset by remember(file.id) { mutableStateOf(Offset.Zero) }

    LaunchedEffect(isActivePage) {
        if (!isActivePage) {
            scale = 1f
            offset = Offset.Zero
        }
    }

    LaunchedEffect(scale) {
        onZoomChanged(scale > 1.05f)
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(file.id) {
                detectTapGestures(
                    onTap = { onTap() },
                    onDoubleTap = {
                        if (scale > 1.2f) {
                            scale = 1f
                            offset = Offset.Zero
                        } else {
                            scale = 2.5f
                        }
                    }
                )
            }
            .pointerInput(file.id) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val event = awaitPointerEvent()
                        val activePointers = event.changes.count { it.pressed }
                        if (activePointers >= 2 || scale > 1.05f) {
                            val zoomChange = event.calculateZoom()
                            val panChange = event.calculatePan()
                            val nextScale = (scale * zoomChange).coerceIn(1f, 4f)
                            scale = nextScale
                            offset = if (nextScale > 1.02f) offset + panChange else Offset.Zero
                            if (activePointers >= 2 || nextScale > 1.05f) {
                                event.changes.forEach { change ->
                                    if (change.positionChanged()) change.consume()
                                }
                            }
                        }
                    } while (event.changes.any { it.pressed })
                }
            },
        contentAlignment = Alignment.Center
    ) {
        if (displayPath != null) {
            AsyncImage(
                model = ImageRequest.Builder(context)
                    .data(File(displayPath))
                    .crossfade(150)
                    .build(),
                contentDescription = file.fileName,
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer(
                        scaleX = scale,
                        scaleY = scale,
                        translationX = offset.x,
                        translationY = offset.y
                    )
            )
        } else {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator(color = Color.White)
                Spacer(Modifier.height(10.dp))
                Text(
                    text = "Loading image…",
                    style = MaterialTheme.typography.bodySmall,
                    color = Color.White.copy(alpha = 0.85f)
                )
            }
        }

        if (isLoadingHd && displayPath != null) {
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = Color.Black.copy(alpha = 0.72f),
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .windowInsetsPadding(WindowInsets.statusBars)
                    .padding(top = 64.dp, end = 16.dp)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(14.dp),
                        strokeWidth = 2.dp,
                        color = Color.White
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "Loading full quality…",
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White
                    )
                }
            }
        }
    }
}

@Composable
private fun GalleryBottomAction(
    icon: ImageVector,
    label: String,
    testTag: String,
    tint: Color = Color.White,
    onClick: () -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .minimumInteractiveComponentSize()
            .padding(horizontal = 6.dp, vertical = 6.dp)
            .testTag(testTag)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = tint,
            modifier = Modifier.size(22.dp)
        )
        Spacer(Modifier.height(2.dp))
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = tint,
            maxLines = 1
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GalleryInfoSheet(
    file: VaultFileEntity,
    folders: List<VaultFolderEntity>,
    onOpenFullInspector: () -> Unit,
    onDismiss: () -> Unit
) {
    val json = remember { Json { ignoreUnknownKeys = true } }
    val customMeta = remember(file.customMetadataJson) {
        runCatchingNonCancel { json.decodeFromString<Map<String, String>>(file.customMetadataJson) }
            .getOrDefault(emptyMap())
    }
    val folderName = remember(file.folderId, folders) {
        folders.find { it.id == file.folderId }?.name ?: "Root Vault"
    }
    val fmt = remember { SimpleDateFormat("MMM d, yyyy · h:mm a", Locale.US) }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = "File Information",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold
            )
            HorizontalDivider()
            MetadataLine("File Name", file.fileName)
            MetadataLine("Folder", folderName)
            MetadataLine("Size", "${VaultFormatters.formatBytes(file.fileSize)} (${file.fileSize} bytes)")
            MetadataLine("Type", file.mimeType)
            MetadataLine("Uploaded", fmt.format(Date(file.uploadedAt)))
            if (file.updatedAt > 0L) {
                MetadataLine("Updated", fmt.format(Date(file.updatedAt)))
            }
            MetadataLine(
                "Sync Status",
                when {
                    file.syncState == "UPDATED" && file.telegramMessageId != null -> "Uploaded (Updated version)"
                    file.telegramMessageId != null -> "Uploaded to private channel"
                    else -> "Local vault"
                }
            )
            if (file.telegramMessageId != null) {
                MetadataLine("Telegram Msg ID", "#${file.telegramMessageId}")
            }
            MetadataLine("SHA-256", file.checksum)
            MetadataLine("Temporary Hold", if (file.temporaryHold) "Active (Protected)" else "Inactive")
            if (file.cacheControl.isNotBlank()) {
                MetadataLine("Cache-Control", file.cacheControl)
            }
            customMeta.forEach { (k, v) ->
                MetadataLine("Meta · $k", v)
            }
            Spacer(Modifier.height(6.dp))
            ListItem(
                headlineContent = { Text("Open Metadata Inspector") },
                leadingContent = { Icon(Icons.Outlined.Tune, contentDescription = null) },
                modifier = Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(onClick = onOpenFullInspector)
            )
        }
    }
}

@Composable
private fun MetadataLine(label: String, value: String) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurface
        )
    }
}
