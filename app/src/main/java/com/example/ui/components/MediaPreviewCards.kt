package com.example.ui.components

import com.example.util.runCatchingNonCancel
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.media.MediaPlayer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.NavigateBefore
import androidx.compose.material.icons.automirrored.outlined.NavigateNext
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.example.data.model.VaultFormatters
import com.example.ui.theme.LocalTeleVaultColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File

@Composable
fun ZoomableImagePreview(
    file: File,
    contentDescription: String,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    val bitmap = remember(file.absolutePath) {
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, opts)
        val maxDim = maxOf(opts.outWidth, opts.outHeight)
        var sample = 1
        while (maxDim / sample > 2048) {
            sample *= 2
        }
        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
        runCatchingNonCancel { BitmapFactory.decodeFile(file.absolutePath, decodeOpts)?.asImageBitmap() }.getOrNull()
    }

    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }

    if (bitmap != null) {
        Box(
            modifier = modifier
                .fillMaxWidth()
                .height(290.dp)
                .clip(MaterialTheme.shapes.large)
                .background(ext.subtleSurface)
                .pointerInput(Unit) {
                    detectTapGestures(
                        onDoubleTap = {
                            scale = if (scale > 1.2f) 1f else 2.2f
                            if (scale == 1f) offset = Offset.Zero
                        }
                    )
                }
                .pointerInput(Unit) {
                    detectTransformGestures { _, pan, zoom, _ ->
                        val nextScale = (scale * zoom).coerceIn(1f, 4f)
                        scale = nextScale
                        offset = if (nextScale > 1f) offset + pan else Offset.Zero
                    }
                },
            contentAlignment = Alignment.Center
        ) {
            Image(
                bitmap = bitmap,
                contentDescription = contentDescription,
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
        }
    }
}

@Composable
fun VideoPlayerPreview(
    file: File,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(260.dp)
            .clip(MaterialTheme.shapes.large)
            .background(Color.Black),
        contentAlignment = Alignment.Center
    ) {
        AndroidView(
            factory = { ctx ->
                VideoView(ctx).apply {
                    val controller = MediaController(ctx)
                    controller.setAnchorView(this)
                    setMediaController(controller)
                    setVideoURI(Uri.fromFile(file))
                    setOnPreparedListener { mp ->
                        mp.isLooping = false
                        start()
                    }
                }
            },
            modifier = Modifier.fillMaxSize()
        )
    }
}

@Composable
fun AudioPlayerPreview(
    file: File,
    title: String,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    var player by remember(file.absolutePath) { mutableStateOf<MediaPlayer?>(null) }
    var isPlaying by remember { mutableStateOf(false) }
    var positionMs by remember { mutableIntStateOf(0) }
    var durationMs by remember { mutableIntStateOf(0) }

    DisposableEffect(file.absolutePath) {
        val mp = runCatchingNonCancel {
            MediaPlayer().apply {
                setDataSource(file.absolutePath)
                prepare()
                durationMs = duration.coerceAtLeast(0)
                setOnCompletionListener {
                    isPlaying = false
                    positionMs = 0
                }
            }
        }.getOrNull()
        player = mp
        onDispose {
            runCatchingNonCancel { mp?.stop() }
            runCatchingNonCancel { mp?.release() }
            player = null
        }
    }

    LaunchedEffect(isPlaying, player) {
        while (isPlaying && player != null) {
            positionMs = runCatchingNonCancel { player?.currentPosition ?: 0 }.getOrDefault(0)
            delay(250L)
        }
    }

    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = ext.subtleSurface,
        border = BorderStroke(1.dp, ext.cardBorder)
    ) {
        Column(modifier = Modifier.padding(18.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                FilledIconButton(
                    enabled = player != null,
                    onClick = {
                        val mp = player ?: return@FilledIconButton
                        if (mp.isPlaying) {
                            mp.pause()
                            isPlaying = false
                        } else {
                            mp.start()
                            isPlaying = true
                        }
                    },
                    modifier = Modifier.minimumInteractiveComponentSize()
                ) {
                    Icon(
                        imageVector = if (isPlaying) Icons.Outlined.Pause else Icons.Outlined.PlayArrow,
                        contentDescription = if (isPlaying) "Pause audio" else "Play audio"
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            Icons.Outlined.AudioFile,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.tertiary,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = title,
                            style = MaterialTheme.typography.titleSmall,
                            maxLines = 1
                        )
                    }
                    Text(
                        text = "${VaultFormatters.formatDurationMs(positionMs)} / ${VaultFormatters.formatDurationMs(durationMs)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = ext.mutedText
                    )
                }
            }
            if (durationMs > 0) {
                Spacer(Modifier.height(6.dp))
                Slider(
                    value = positionMs.toFloat().coerceIn(0f, durationMs.toFloat()),
                    onValueChange = { next ->
                        val target = next.toInt()
                        positionMs = target
                        runCatchingNonCancel { player?.seekTo(target) }
                    },
                    valueRange = 0f..durationMs.toFloat()
                )
            }
        }
    }
}

@Composable
fun PdfPagePreview(
    file: File,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    var pageIndex by remember(file.absolutePath) { mutableIntStateOf(0) }
    var pageCount by remember(file.absolutePath) { mutableIntStateOf(0) }
    var pageBitmap by remember(file.absolutePath) { mutableStateOf<Bitmap?>(null) }

    LaunchedEffect(file.absolutePath, pageIndex) {
        val rendered = withContext(Dispatchers.IO) {
            runCatchingNonCancel {
                ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                    PdfRenderer(pfd).use { renderer ->
                        val total = renderer.pageCount
                        val safeIdx = pageIndex.coerceIn(0, (total - 1).coerceAtLeast(0))
                        if (total <= 0) {
                            Pair(0, null)
                        } else {
                            renderer.openPage(safeIdx).use { page ->
                                val width = (page.width * 2).coerceIn(480, 1400)
                                val height = ((page.height.toFloat() / page.width.coerceAtLeast(1)) * width)
                                    .toInt()
                                    .coerceIn(480, 2000)
                                val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                                bmp.eraseColor(android.graphics.Color.WHITE)
                                page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                Pair(total, bmp)
                            }
                        }
                    }
                }
            }.getOrNull()
        }
        if (rendered != null) {
            pageCount = rendered.first
            pageBitmap = rendered.second
        }
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(12.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        pageBitmap?.let { bmp ->
            Image(
                bitmap = bmp.asImageBitmap(),
                contentDescription = "PDF page ${pageIndex + 1}",
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(340.dp)
                    .clip(MaterialTheme.shapes.medium)
                    .background(Color.White)
            )
        }
        if (pageCount > 1) {
            Spacer(Modifier.height(8.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                IconButton(
                    enabled = pageIndex > 0,
                    onClick = { pageIndex-- },
                    modifier = Modifier.minimumInteractiveComponentSize()
                ) {
                    Icon(Icons.AutoMirrored.Outlined.NavigateBefore, contentDescription = "Previous page")
                }
                Text(
                    text = "Page ${pageIndex + 1} / $pageCount",
                    style = MaterialTheme.typography.labelMedium,
                    color = ext.mutedText
                )
                IconButton(
                    enabled = pageIndex < pageCount - 1,
                    onClick = { pageIndex++ },
                    modifier = Modifier.minimumInteractiveComponentSize()
                ) {
                    Icon(Icons.AutoMirrored.Outlined.NavigateNext, contentDescription = "Next page")
                }
            }
        }
    }
}
