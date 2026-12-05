package com.example.ui.screens

import com.example.util.runCatchingNonCancel
import android.content.Intent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.LockOpen
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import coil.compose.AsyncImage
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.model.MediaCategory
import com.example.data.model.VaultFormatters
import com.example.ui.components.AudioPlayerPreview
import com.example.ui.components.DeleteFileConfirmationDialog
import com.example.ui.components.FolderPickerDialog
import com.example.ui.components.PdfPagePreview
import com.example.ui.components.RenameFileDialog
import com.example.ui.components.UnsupportedFileFallbackCard
import com.example.ui.components.VideoPlayerPreview
import com.example.ui.components.ZoomableImagePreview
import com.example.ui.theme.LocalTeleVaultColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import java.io.File
import java.util.Locale

private data class MetadataPair(val key: String, val value: String)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun FileInspectorScreen(
    file: VaultFileEntity?,
    folders: List<VaultFolderEntity>,
    thumbnailPath: String? = null,
    onBack: () -> Unit,
    onEnsureDownloaded: suspend (String) -> Result<File>,
    onPrefetchThumbnails: (List<VaultFileEntity>) -> Unit = {},
    onToggleHold: (String, Boolean) -> Unit,
    onMoveFile: (String, String) -> Unit,
    onRenameFile: (String, String) -> Unit = { _, _ -> },
    onSaveToDevice: (String) -> Unit = {},
    onSaveMetadata: (String, String, String, Map<String, String>) -> Unit,
    onSoftDelete: (String, () -> Unit) -> Unit,
    onPurge: (String, () -> Unit) -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val ext = LocalTeleVaultColors.current
    val json = remember { Json { ignoreUnknownKeys = true } }

    if (file == null) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { Text("Object Not Found") },
                    navigationIcon = {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
                        }
                    }
                )
            }
        ) { padding ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding),
                contentAlignment = Alignment.Center
            ) {
                Text("This object is no longer available.")
            }
        }
        return
    }

    var localFile by remember(file.id, file.localCachePath) {
        mutableStateOf(
            file.localCachePath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0 }
        )
    }
    var downloading by remember { mutableStateOf(false) }
    var actionNotice by remember { mutableStateOf<String?>(null) }
    var moveOpen by remember { mutableStateOf(false) }
    var renameOpen by remember { mutableStateOf(false) }
    var confirmSoftDelete by remember { mutableStateOf(false) }
    var confirmPurge by remember { mutableStateOf(false) }

    var mimeInput by remember(file.id) { mutableStateOf(file.mimeType) }
    var cacheControlInput by remember(file.id) { mutableStateOf(file.cacheControl) }
    var metadataPairs by remember(file.id) {
        val initial = runCatchingNonCancel {
            json.decodeFromString<Map<String, String>>(file.customMetadataJson)
        }.getOrDefault(emptyMap())
        mutableStateOf(initial.entries.map { MetadataPair(it.key, it.value) })
    }

    val category = VaultFormatters.classifyMimeType(file.mimeType, file.fileName)
    val thumbFile = remember(thumbnailPath) {
        thumbnailPath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0L }
    }
    val isPdf = file.mimeType.equals("application/pdf", ignoreCase = true) ||
        file.fileName.lowercase(Locale.US).endsWith(".pdf")
    var textSnippet by remember(localFile?.absolutePath) { mutableStateOf<String?>(null) }

    LaunchedEffect(file.id, file.telegramMessageId) {
        val currentCached = file.localCachePath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0L }
        if (currentCached == null && file.telegramMessageId != null && file.telegramMessageId > 0L) {
            if (thumbFile == null && (category == MediaCategory.IMAGE || category == MediaCategory.VIDEO)) {
                onPrefetchThumbnails(listOf(file))
            }
            if (category == MediaCategory.IMAGE && file.fileSize <= 25L * 1024L * 1024L) {
                downloading = true
                onEnsureDownloaded(file.id)
                    .onSuccess { localFile = it }
                    .onFailure { err -> actionNotice = err.message ?: "Could not load HD image." }
                downloading = false
            }
        }
    }

    LaunchedEffect(localFile?.absolutePath, file.mimeType, file.fileName) {
        val target = localFile
        val lower = file.fileName.lowercase(Locale.US)
        val isText = file.mimeType.startsWith("text/") ||
            file.mimeType == "application/json" ||
            listOf(".txt", ".md", ".json", ".csv", ".xml", ".log", ".kt", ".ts", ".tsx").any { lower.endsWith(it) }
        textSnippet = if (target != null && isText) {
            withContext(Dispatchers.IO) {
                runCatchingNonCancel { target.readText().take(6000) }.getOrNull()
            }
        } else {
            null
        }
    }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(file.fileName, maxLines = 1, style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = "${VaultFormatters.formatBytes(file.fileSize)} · ${file.mimeType}",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                    }
                },
                navigationIcon = {
                    IconButton(
                        onClick = onBack,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("inspector_back_button")
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
                    }
                }
            )
        }
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .consumeWindowInsets(padding),
            contentAlignment = Alignment.TopCenter
        ) {
            LazyColumn(
                modifier = Modifier
                    .fillMaxSize()
                    .widthIn(max = 760.dp)
                    .imePadding(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                item {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.large,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, ext.cardBorder)
                    ) {
                        val cached = localFile
                        val previewImageFile = cached ?: thumbFile
                        when {
                            previewImageFile != null && category == MediaCategory.IMAGE -> {
                                Box(modifier = Modifier.fillMaxWidth()) {
                                    ZoomableImagePreview(file = previewImageFile, contentDescription = file.fileName)
                                    if (cached == null && downloading) {
                                        Surface(
                                            shape = RoundedCornerShape(999.dp),
                                            color = Color.Black.copy(alpha = 0.72f),
                                            modifier = Modifier
                                                .align(Alignment.TopEnd)
                                                .padding(12.dp)
                                        ) {
                                            Row(
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                                verticalAlignment = Alignment.CenterVertically
                                            ) {
                                                CircularProgressIndicator(
                                                    modifier = Modifier.size(14.dp),
                                                    strokeWidth = 2.dp,
                                                    color = Color.White
                                                )
                                                Spacer(Modifier.width(6.dp))
                                                Text(
                                                    text = "Loading HD…",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = Color.White
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                            cached != null && category == MediaCategory.VIDEO -> {
                                VideoPlayerPreview(file = cached)
                            }
                            thumbFile != null && category == MediaCategory.VIDEO -> {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(260.dp)
                                        .clip(MaterialTheme.shapes.large),
                                    contentAlignment = Alignment.Center
                                ) {
                                    AsyncImage(
                                        model = thumbFile,
                                        contentDescription = file.fileName,
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier.fillMaxSize()
                                    )
                                    if (downloading) {
                                        Surface(
                                            shape = RoundedCornerShape(999.dp),
                                            color = Color.Black.copy(alpha = 0.72f),
                                            modifier = Modifier
                                                .align(Alignment.TopEnd)
                                                .padding(12.dp)
                                        ) {
                                            Row(
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                                verticalAlignment = Alignment.CenterVertically
                                            ) {
                                                CircularProgressIndicator(
                                                    modifier = Modifier.size(14.dp),
                                                    strokeWidth = 2.dp,
                                                    color = Color.White
                                                )
                                                Spacer(Modifier.width(6.dp))
                                                Text(
                                                    text = "Downloading…",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = Color.White
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                            downloading -> {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(220.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                        CircularProgressIndicator()
                                        Spacer(Modifier.height(10.dp))
                                        Text("Downloading from private channel...", style = MaterialTheme.typography.bodySmall)
                                    }
                                }
                            }
                            cached != null && category == MediaCategory.AUDIO -> {
                                AudioPlayerPreview(file = cached, title = file.fileName)
                            }
                            cached != null && isPdf -> {
                                PdfPagePreview(file = cached)
                            }
                            textSnippet != null -> {
                                Text(
                                    text = textSnippet ?: "",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    modifier = Modifier.padding(16.dp)
                                )
                            }
                            cached != null -> {
                                UnsupportedFileFallbackCard(
                                    fileName = file.fileName,
                                    mimeType = file.mimeType,
                                    fileSize = file.fileSize,
                                    onOpenWith = {
                                        val uri = FileProvider.getUriForFile(
                                            context,
                                            "${context.packageName}.fileprovider",
                                            cached
                                        )
                                        val openIntent = Intent(Intent.ACTION_VIEW).apply {
                                            setDataAndType(uri, file.mimeType)
                                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                        }
                                        runCatchingNonCancel {
                                            context.startActivity(Intent.createChooser(openIntent, "Open ${file.fileName}"))
                                        }.onFailure {
                                            actionNotice = "No external app installed for ${file.mimeType}."
                                        }
                                    },
                                    onShare = {
                                        val uri = FileProvider.getUriForFile(
                                            context,
                                            "${context.packageName}.fileprovider",
                                            cached
                                        )
                                        val share = Intent(Intent.ACTION_SEND).apply {
                                            type = file.mimeType
                                            putExtra(Intent.EXTRA_STREAM, uri)
                                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                        }
                                        context.startActivity(Intent.createChooser(share, file.fileName))
                                    },
                                    onSaveToDownloads = { onSaveToDevice(file.id) }
                                )
                            }
                            else -> {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(24.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Description,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.size(44.dp)
                                    )
                                    Spacer(Modifier.height(10.dp))
                                    Text(
                                        text = "Stored in your private Telegram channel",
                                        style = MaterialTheme.typography.titleMedium
                                    )
                                    Text(
                                        text = "SHA-256 ${file.checksum.take(16)}…",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = ext.mutedText
                                    )
                                }
                            }
                        }
                    }
                }

                if (actionNotice != null) {
                    item {
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = MaterialTheme.shapes.medium,
                            color = ext.skyBadgeBg,
                            border = BorderStroke(1.dp, ext.skyBadgeBorder)
                        ) {
                            Text(
                                text = actionNotice ?: "",
                                style = MaterialTheme.typography.bodySmall,
                                color = ext.skyAccentText,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }
                }

                item {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.large,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, ext.cardBorder)
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Text(
                                text = if (file.temporaryHold) "Temporary Hold: Active (Protected)" else "Temporary Hold: Inactive",
                                style = MaterialTheme.typography.labelLarge,
                                color = if (file.temporaryHold) ext.amberText else ext.mutedText
                            )
                            Spacer(Modifier.height(12.dp))
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Button(
                                    enabled = !downloading,
                                    onClick = {
                                        scope.launch {
                                            downloading = true
                                            onEnsureDownloaded(file.id)
                                                .onSuccess {
                                                    localFile = it
                                                    actionNotice = "Cached locally at ${it.name}."
                                                }
                                                .onFailure {
                                                    actionNotice = it.message ?: "Download failed."
                                                }
                                            downloading = false
                                        }
                                    },
                                    modifier = Modifier.testTag("inspector_download_button")
                                ) {
                                    Icon(Icons.Outlined.Download, contentDescription = null)
                                    Spacer(Modifier.width(6.dp))
                                    Text(if (localFile != null) "Verify Cache" else "Download Preview")
                                }

                                if (localFile != null) {
                                    OutlinedButton(
                                        onClick = {
                                            val f = localFile ?: return@OutlinedButton
                                            val uri = FileProvider.getUriForFile(
                                                context,
                                                "${context.packageName}.fileprovider",
                                                f
                                            )
                                            val openIntent = Intent(Intent.ACTION_VIEW).apply {
                                                setDataAndType(uri, file.mimeType)
                                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                            }
                                            runCatchingNonCancel {
                                                context.startActivity(Intent.createChooser(openIntent, "Open ${file.fileName}"))
                                            }.onFailure {
                                                actionNotice = "No external app installed for ${file.mimeType}."
                                            }
                                        },
                                        modifier = Modifier.testTag("inspector_open_button")
                                    ) {
                                        Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null)
                                        Spacer(Modifier.width(6.dp))
                                        Text("Open With")
                                    }

                                    OutlinedButton(
                                        onClick = {
                                            val f = localFile ?: return@OutlinedButton
                                            val uri = FileProvider.getUriForFile(
                                                context,
                                                "${context.packageName}.fileprovider",
                                                f
                                            )
                                            val share = Intent(Intent.ACTION_SEND).apply {
                                                type = file.mimeType
                                                putExtra(Intent.EXTRA_STREAM, uri)
                                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                            }
                                            context.startActivity(Intent.createChooser(share, file.fileName))
                                        },
                                        modifier = Modifier.testTag("inspector_share_button")
                                    ) {
                                        Icon(Icons.Outlined.Share, contentDescription = null)
                                        Spacer(Modifier.width(6.dp))
                                        Text("Share")
                                    }
                                }

                                OutlinedButton(
                                    onClick = { onSaveToDevice(file.id) },
                                    modifier = Modifier.testTag("inspector_save_to_device_button")
                                ) {
                                    Icon(Icons.Outlined.Download, contentDescription = null)
                                    Spacer(Modifier.width(6.dp))
                                    Text("Save to Device")
                                }

                                OutlinedButton(
                                    onClick = { onToggleHold(file.id, file.temporaryHold) },
                                    modifier = Modifier.testTag("inspector_hold_button")
                                ) {
                                    Icon(
                                        if (file.temporaryHold) Icons.Outlined.LockOpen else Icons.Outlined.Lock,
                                        contentDescription = null
                                    )
                                    Spacer(Modifier.width(6.dp))
                                    Text(if (file.temporaryHold) "Release Hold" else "Apply Hold")
                                }

                                OutlinedButton(
                                    onClick = { renameOpen = true },
                                    modifier = Modifier.testTag("inspector_rename_button")
                                ) {
                                    Icon(Icons.Outlined.DriveFileRenameOutline, contentDescription = null)
                                    Spacer(Modifier.width(6.dp))
                                    Text("Rename")
                                }

                                OutlinedButton(
                                    onClick = { moveOpen = true },
                                    modifier = Modifier.testTag("inspector_move_button")
                                ) {
                                    Icon(Icons.Outlined.DriveFileMove, contentDescription = null)
                                    Spacer(Modifier.width(6.dp))
                                    Text("Move")
                                }
                            }
                        }
                    }
                }

                item {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = MaterialTheme.shapes.large,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, ext.cardBorder)
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Text(
                                text = "Object Metadata Inspector",
                                style = MaterialTheme.typography.titleMedium
                            )
                            Spacer(Modifier.height(10.dp))
                            OutlinedTextField(
                                value = mimeInput,
                                onValueChange = { mimeInput = it },
                                label = { Text("Content-Type") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Spacer(Modifier.height(10.dp))
                            OutlinedTextField(
                                value = cacheControlInput,
                                onValueChange = { cacheControlInput = it },
                                label = { Text("Cache-Control") },
                                placeholder = { Text("private, max-age=86400") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Spacer(Modifier.height(12.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Custom Metadata", style = MaterialTheme.typography.labelLarge)
                                TextButton(
                                    onClick = { metadataPairs = metadataPairs + MetadataPair("", "") }
                                ) {
                                    Icon(Icons.Outlined.Add, contentDescription = null)
                                    Spacer(Modifier.width(4.dp))
                                    Text("Add Key")
                                }
                            }
                            metadataPairs.forEachIndexed { idx, pair ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(vertical = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    OutlinedTextField(
                                        value = pair.key,
                                        onValueChange = { k ->
                                            metadataPairs = metadataPairs.toMutableList().also {
                                                it[idx] = pair.copy(key = k)
                                            }
                                        },
                                        placeholder = { Text("Key") },
                                        singleLine = true,
                                        modifier = Modifier.weight(0.4f)
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    OutlinedTextField(
                                        value = pair.value,
                                        onValueChange = { v ->
                                            metadataPairs = metadataPairs.toMutableList().also {
                                                it[idx] = pair.copy(value = v)
                                            }
                                        },
                                        placeholder = { Text("Value") },
                                        singleLine = true,
                                        modifier = Modifier.weight(0.6f)
                                    )
                                    IconButton(
                                        onClick = {
                                            metadataPairs = metadataPairs.toMutableList().also { it.removeAt(idx) }
                                        }
                                    ) {
                                        Icon(Icons.Outlined.Close, contentDescription = "Remove metadata row")
                                    }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            Button(
                                onClick = {
                                    val clean = metadataPairs
                                        .filter { it.key.isNotBlank() }
                                        .associate { it.key.trim() to it.value.trim() }
                                    onSaveMetadata(file.id, mimeInput, cacheControlInput, clean)
                                    actionNotice = "Saved object metadata."
                                },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                                    .testTag("save_metadata_button")
                            ) {
                                Text("Save Metadata")
                            }
                        }
                    }
                }

                item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            enabled = !file.temporaryHold,
                            onClick = { confirmSoftDelete = true },
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .testTag("soft_delete_button")
                        ) {
                            Icon(Icons.Outlined.Delete, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text(if (file.temporaryHold) "Release Hold to Delete" else "Move Object to Trash")
                        }
                        OutlinedButton(
                            enabled = !file.temporaryHold,
                            onClick = { confirmPurge = true },
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .testTag("purge_file_button")
                        ) {
                            Text(
                                "Purge Permanently",
                                color = if (file.temporaryHold) ext.mutedText else MaterialTheme.colorScheme.error
                            )
                        }
                    }
                }
            }
        }
    }

    if (moveOpen) {
        FolderPickerDialog(
            title = "Move File to Folder",
            folders = folders,
            excludeFolderId = file.folderId,
            onSelect = { target ->
                moveOpen = false
                onMoveFile(file.id, target)
                actionNotice = "Moved to target folder."
            },
            onDismiss = { moveOpen = false }
        )
    }

    if (renameOpen) {
        RenameFileDialog(
            currentName = file.fileName,
            onConfirm = { newName ->
                renameOpen = false
                onRenameFile(file.id, newName)
            },
            onDismiss = { renameOpen = false }
        )
    }

    if (confirmSoftDelete) {
        DeleteFileConfirmationDialog(
            fileName = file.fileName,
            temporaryHold = file.temporaryHold,
            onConfirm = {
                confirmSoftDelete = false
                onSoftDelete(file.id, onBack)
            },
            onDismiss = { confirmSoftDelete = false }
        )
    }

    if (confirmPurge) {
        AlertDialog(
            onDismissRequest = { confirmPurge = false },
            title = { Text("Purge Object Permanently?") },
            text = { Text("This deletes the local copy and removes the Telegram message from your private channel.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmPurge = false
                        onPurge(file.id, onBack)
                    }
                ) {
                    Text("Purge Forever", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmPurge = false }) {
                    Text("Cancel")
                }
            }
        )
    }
}
