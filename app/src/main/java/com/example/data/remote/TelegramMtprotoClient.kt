package com.example.data.remote

import com.example.util.runCatchingNonCancel
import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import com.example.data.security.SessionCryptoManager
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class MtprotoException(
    val code: String,
    val waitSeconds: Int? = null,
    override val message: String
) : Exception(message) {
    val isChannelUnavailable: Boolean
        get() = code == "CHANNEL_UNAVAILABLE"

    val isChannelPermissionDenied: Boolean
        get() = code == "CHANNEL_PERMISSION_DENIED"

    val isTransientNetwork: Boolean
        get() = code == "NETWORK_TIMEOUT" || code == "BRIDGE_RESET" || code == "FLOOD_WAIT"
}

@Serializable
data class TelegramUserInfo(
    val userId: String,
    val phone: String,
    val displayName: String,
    val username: String,
    val isPremium: Boolean
)

@Serializable
data class DiscoveredChannel(
    val channelId: String,
    val accessHash: String,
    val title: String,
    val hasManifest: Boolean = false
)

data class RestoredSessionOutcome(
    val user: TelegramUserInfo,
    val encryptedSession: String
)

data class SessionCredentials(
    val encryptedSession: String,
    val apiId: Int
)

data class ChannelDiscoveryResult(
    val matchedDefault: DiscoveredChannel?,
    val channels: List<DiscoveredChannel>
)

data class UploadedMediaResult(
    val messageId: Long,
    val telegramFileId: String
)

data class RemoteChannelMessage(
    val messageId: Long,
    val channelId: String,
    val caption: String,
    val dateEpochMillis: Long,
    val hasDocument: Boolean,
    val hasPhoto: Boolean,
    val documentFileName: String?,
    val documentSize: Long,
    val documentMimeType: String?,
    val telegramFileId: String?
)

data class ChannelHistoryResult(
    val pts: Int,
    val title: String,
    val messages: List<RemoteChannelMessage>,
    val oldestMessageId: Long = 0L,
    val hasMore: Boolean = false
)

data class ChannelVerificationResult(
    val accessible: Boolean,
    val canPost: Boolean,
    val canDelete: Boolean,
    val title: String = "",
    val pts: Int = 0,
    val reasonCode: String? = null,
    val message: String? = null
) {
    val transientNetworkError: Boolean
        get() = reasonCode != null && accessible
}

data class ChannelDiffResult(
    val pts: Int,
    val title: String,
    val diffTooLong: Boolean,
    val newMessages: List<RemoteChannelMessage>,
    val deletedMessageIds: Set<Long>,
    val verifiedMessageIds: Set<Long>
)

class TelegramMtprotoClient(
    private val context: Context,
    private val cryptoManager: SessionCryptoManager,
    private val bridgeInvokerForTest: (suspend (String, JsonObject) -> JsonObject)? = null
) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val mainHandler = Handler(Looper.getMainLooper())
    private val initMutex = Mutex()
    private val sessionRestoreMutex = Mutex()
    private val pendingRpc = ConcurrentHashMap<String, CompletableDeferred<JsonObject>>()
    private val activeDownloads = ConcurrentHashMap<String, FileOutputStream>()

    @Volatile
    private var webView: WebView? = null

    @Volatile
    private var bridgeReady = CompletableDeferred<Unit>()

    @Volatile
    private var activeApiId: Int = 0

    @Volatile
    private var sessionHydratedInBridge: Boolean = false

    @Volatile
    private var inMemoryCredentials: SessionCredentials? = null

    @Volatile
    private var sessionProvider: (suspend () -> SessionCredentials?)? = null

    @Volatile
    private var onSessionRefreshed: (suspend (SessionCredentials) -> Unit)? = null

    fun setSessionProvider(provider: suspend () -> SessionCredentials?) {
        sessionProvider = provider
    }

    fun setOnSessionRefreshed(listener: suspend (SessionCredentials) -> Unit) {
        onSessionRefreshed = listener
    }

    fun isBridgeSessionActive(apiId: Int): Boolean {
        val bridgeAlive = bridgeInvokerForTest != null || (webView != null && bridgeReady.isCompleted)
        return apiId > 0 && activeApiId == apiId && sessionHydratedInBridge && bridgeAlive
    }

    fun primeSessionCredentials(encryptedSession: String, apiId: Int) {
        if (apiId > 0 && encryptedSession.isNotBlank()) {
            val previous = inMemoryCredentials
            inMemoryCredentials = SessionCredentials(
                encryptedSession = encryptedSession,
                apiId = apiId
            )
            if (activeApiId != apiId || (previous != null && previous.apiId != apiId)) {
                sessionHydratedInBridge = false
            }
        }
    }

    fun encryptSession(rawSession: String): String = cryptoManager.encrypt(rawSession)

    fun decryptSecret(encrypted: String): String {
        if (encrypted.isBlank()) return ""
        return runCatchingNonCancel { cryptoManager.decrypt(encrypted) }.getOrDefault("")
    }

    private fun failPendingOperations(reason: String) {
        val err = MtprotoException("BRIDGE_RESET", null, reason)
        val keys = pendingRpc.keys.toList()
        for (key in keys) {
            pendingRpc.remove(key)?.completeExceptionally(err)
        }
        val downloadKeys = activeDownloads.keys.toList()
        for (key in downloadKeys) {
            activeDownloads.remove(key)?.let { stream ->
                runCatchingNonCancel { stream.close() }
            }
        }
    }

    private suspend fun resetBridgeEngine(reason: String) {
        activeApiId = 0
        sessionHydratedInBridge = false
        failPendingOperations(reason)
        if (bridgeInvokerForTest == null) {
            withContext(Dispatchers.Main) {
                runCatchingNonCancel { webView?.destroy() }
                webView = null
            }
        }
        bridgeReady = CompletableDeferred()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private suspend fun ensureBridgeReady() {
        if (bridgeInvokerForTest != null) {
            if (!bridgeReady.isCompleted) bridgeReady.complete(Unit)
            return
        }
        if (webView != null && bridgeReady.isCompleted) return
        initMutex.withLock {
            if (webView != null && bridgeReady.isCompleted) return@withLock
            val readySignal = CompletableDeferred<Unit>()
            bridgeReady = readySignal
            withContext(Dispatchers.Main) {
                val engineView = WebView(context.applicationContext).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    addJavascriptInterface(JsBridgeReceiver(), "AndroidBridge")
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(
                            view: WebView?,
                            request: WebResourceRequest?
                        ): Boolean {
                            return request?.url?.host != "televault.local"
                        }

                        override fun shouldInterceptRequest(
                            view: WebView?,
                            request: WebResourceRequest?
                        ): WebResourceResponse? {
                            val uri: Uri = request?.url ?: return null
                            if (uri.host != "televault.local") return null
                            return when (uri.path) {
                                "/mtproto_bridge.html" -> WebResourceResponse(
                                    "text/html",
                                    "utf-8",
                                    context.assets.open("mtproto_bridge.html")
                                )
                                "/mtproto_bridge.js" -> WebResourceResponse(
                                    "application/javascript",
                                    "utf-8",
                                    context.assets.open("mtproto_bridge.js")
                                )
                                else -> null
                            }
                        }

                        override fun onRenderProcessGone(
                            view: WebView?,
                            detail: RenderProcessGoneDetail?
                        ): Boolean {
                            if (view === webView) {
                                webView = null
                                activeApiId = 0
                                sessionHydratedInBridge = false
                                failPendingOperations("Telegram MTProto WebView process restarted. Retrying...")
                                runCatchingNonCancel { view?.destroy() }
                            }
                            return true
                        }
                    }
                    loadUrl("https://televault.local/mtproto_bridge.html")
                }
                webView = engineView
            }
            try {
                withTimeout(15_000L) {
                    readySignal.await()
                }
            } catch (err: Exception) {
                resetBridgeEngine("MTProto WebView bridge failed to initialize cleanly.")
                throw err
            }
        }
    }

    private suspend fun <T> withMtprotoRecovery(
        retryOnce: Boolean = true,
        block: suspend () -> T
    ): T {
        var attempt = 0
        while (true) {
            try {
                return block()
            } catch (err: Exception) {
                if (err is MtprotoException && err.code == "SESSION_EXPIRED") {
                    inMemoryCredentials = null
                    activeApiId = 0
                    sessionHydratedInBridge = false
                    throw err
                }
                val canRecoverMissing = err is MtprotoException &&
                    err.code == "SESSION_MISSING" &&
                    (inMemoryCredentials != null ||
                        runCatchingNonCancel { sessionProvider?.invoke() }.getOrNull()?.let {
                            it.apiId > 0 && it.encryptedSession.isNotBlank()
                        } == true)
                val isRecoverable = err is MtprotoException &&
                    (err.code == "BRIDGE_RESET" || err.code == "NETWORK_TIMEOUT" || canRecoverMissing)
                if (isRecoverable) {
                    resetBridgeEngine(err.message)
                    if (retryOnce && attempt == 0) {
                        attempt++
                        continue
                    }
                }
                throw err
            }
        }
    }

    private suspend fun ensureConfigured(
        apiId: Int = activeApiId,
        requireSession: Boolean = true
    ) {
        if (!requireSession && apiId > 0) {
            ensureBridgeReady()
            if (activeApiId == apiId) return
            invokeBridge(
                "configure",
                buildJsonObject { put("apiId", apiId) },
                timeoutMs = 15_000L
            )
            activeApiId = apiId
            return
        }

        val bridgeReadyNow = bridgeInvokerForTest != null || (webView != null && bridgeReady.isCompleted)
        if (apiId > 0 && activeApiId == apiId && sessionHydratedInBridge && bridgeReadyNow) {
            return
        }

        sessionRestoreMutex.withLock {
            val bridgeReadyLocked = bridgeInvokerForTest != null || (webView != null && bridgeReady.isCompleted)
            if (activeApiId > 0 && (apiId <= 0 || activeApiId == apiId) && sessionHydratedInBridge && bridgeReadyLocked) {
                return@withLock
            }
            val creds = inMemoryCredentials ?: sessionProvider?.invoke()
            if (creds == null || creds.apiId <= 0 || creds.encryptedSession.isBlank()) {
                throw MtprotoException(
                    code = "SESSION_MISSING",
                    message = "No active Telegram session. Sign in with your phone number first."
                )
            }
            val targetApiId = if (apiId > 0) apiId else creds.apiId
            inMemoryCredentials = creds
            val decrypted = decryptSecret(creds.encryptedSession)
            if (decrypted.isBlank()) {
                inMemoryCredentials = null
                activeApiId = 0
                sessionHydratedInBridge = false
                throw MtprotoException(
                    code = "SESSION_EXPIRED",
                    message = "Saved Telegram session could not be unlocked. Please sign in again."
                )
            }
            ensureBridgeReady()
            invokeBridge(
                "configure",
                buildJsonObject { put("apiId", targetApiId) },
                timeoutMs = 15_000L
            )
            val restoreRes = invokeBridge(
                "restoreSession",
                buildJsonObject {
                    put("sessionString", decrypted)
                    put("apiId", targetApiId)
                },
                timeoutMs = 35_000L
            )
            val authorized = restoreRes["authorized"]?.jsonPrimitive?.booleanOrNull == true
            if (!authorized) {
                inMemoryCredentials = null
                activeApiId = 0
                sessionHydratedInBridge = false
                throw MtprotoException(
                    code = "SESSION_EXPIRED",
                    message = "Telegram session expired or revoked. Please sign in again."
                )
            }
            activeApiId = targetApiId
            sessionHydratedInBridge = true
            val savedSession = restoreRes["sessionString"]?.jsonPrimitive?.content ?: decrypted
            if (savedSession.isNotBlank() && savedSession != decrypted) {
                val refreshedEncrypted = runCatchingNonCancel { cryptoManager.encrypt(savedSession) }.getOrDefault("")
                if (refreshedEncrypted.isNotBlank()) {
                    val updatedCreds = SessionCredentials(refreshedEncrypted, targetApiId)
                    inMemoryCredentials = updatedCreds
                    runCatchingNonCancel { onSessionRefreshed?.invoke(updatedCreds) }
                }
            }
        }
    }

    private suspend fun invokeBridge(
        method: String,
        args: JsonObject,
        timeoutMs: Long = 60_000L
    ): JsonObject {
        bridgeInvokerForTest?.let { invoker ->
            return try {
                withTimeout(timeoutMs) { invoker(method, args) }
            } catch (err: Exception) {
                if (err is kotlinx.coroutines.TimeoutCancellationException) {
                    throw MtprotoException("NETWORK_TIMEOUT", null, "Telegram request timed out. Please check your connection and retry.")
                }
                throw err
            }
        }

        val requestId = UUID.randomUUID().toString()
        val deferred = CompletableDeferred<JsonObject>()
        pendingRpc[requestId] = deferred

        val methodLiteral = json.encodeToString(method)
        val argsLiteral = json.encodeToString(args.toString())
        val reqLiteral = json.encodeToString(requestId)
        val js = "window.TeleVaultBridge && window.TeleVaultBridge.call($reqLiteral, $methodLiteral, $argsLiteral);"

        withContext(Dispatchers.Main) {
            val view = webView
            if (view == null) {
                pendingRpc.remove(requestId)
                deferred.completeExceptionally(MtprotoException("BRIDGE_RESET", null, "MTProto engine not initialized."))
            } else {
                view.evaluateJavascript(js, null)
            }
        }

        return try {
            withTimeout(timeoutMs) { deferred.await() }
        } catch (err: Exception) {
            if (err is kotlinx.coroutines.TimeoutCancellationException) {
                throw MtprotoException("NETWORK_TIMEOUT", null, "Telegram request timed out. Please check your connection and retry.")
            }
            throw err
        } finally {
            pendingRpc.remove(requestId)
        }
    }

    suspend fun restoreSession(encryptedSession: String, apiId: Int): RestoredSessionOutcome? {
        if (apiId <= 0 || encryptedSession.isBlank()) return null
        val decrypted = decryptSecret(encryptedSession)
        if (decrypted.isBlank()) {
            inMemoryCredentials = null
            activeApiId = 0
            sessionHydratedInBridge = false
            return null
        }
        primeSessionCredentials(encryptedSession, apiId)
        return withMtprotoRecovery(retryOnce = true) {
            sessionRestoreMutex.withLock {
                ensureConfigured(apiId, requireSession = false)
                val res = invokeBridge(
                    "restoreSession",
                    buildJsonObject {
                        put("sessionString", decrypted)
                        put("apiId", apiId)
                    },
                    timeoutMs = 35_000L
                )
                val authorized = res["authorized"]?.jsonPrimitive?.booleanOrNull == true
                if (!authorized) {
                    inMemoryCredentials = null
                    activeApiId = 0
                    sessionHydratedInBridge = false
                    return@withLock null
                }
                val userObj = res["user"]?.jsonObject ?: return@withLock null
                val savedSession = res["sessionString"]?.jsonPrimitive?.content ?: decrypted
                val reEncrypted = if (savedSession == decrypted) {
                    encryptedSession
                } else {
                    runCatchingNonCancel { cryptoManager.encrypt(savedSession) }
                        .getOrDefault("")
                        .ifBlank { encryptedSession }
                }
                val updatedCreds = SessionCredentials(reEncrypted, apiId)
                inMemoryCredentials = updatedCreds
                activeApiId = apiId
                sessionHydratedInBridge = true
                if (savedSession != decrypted && reEncrypted != encryptedSession) {
                    runCatchingNonCancel { onSessionRefreshed?.invoke(updatedCreds) }
                }
                RestoredSessionOutcome(
                    user = parseUser(userObj),
                    encryptedSession = reEncrypted
                )
            }
        }
    }

    suspend fun discoverStorageChannels(preferredTitle: String = "My Cloud Storage"): ChannelDiscoveryResult {
        return withMtprotoRecovery(retryOnce = true) {
            ensureConfigured()
            val res = invokeBridge(
                "discoverStorageChannels",
                buildJsonObject { put("preferredTitle", preferredTitle) },
                timeoutMs = 45_000L
            )
            val matched = (res["matchedDefault"] as? JsonObject)?.let(::parseChannel)
            val list = (res["channels"] as? JsonArray)
                ?.mapNotNull { it as? JsonObject }
                ?.map(::parseChannel)
                ?: emptyList()
            ChannelDiscoveryResult(matchedDefault = matched, channels = list)
        }
    }

    suspend fun createPrivateStorageChannel(title: String): DiscoveredChannel {
        // Hydrate & verify session with retry before executing non-idempotent CreateChannel RPC.
        withMtprotoRecovery(retryOnce = true) {
            ensureConfigured()
        }
        return withMtprotoRecovery(retryOnce = false) {
            ensureConfigured()
            val res = invokeBridge(
                "createStorageChannel",
                buildJsonObject { put("title", title.trim()) },
                timeoutMs = 45_000L
            )
            parseChannel(res)
        }
    }

    suspend fun publishMetadataMessage(
        channelId: String,
        accessHash: String,
        caption: String
    ): Long {
        return withMtprotoRecovery(retryOnce = true) {
            ensureConfigured()
            val res = invokeBridge(
                "publishMetadataMessage",
                buildJsonObject {
                    put("channelId", channelId)
                    put("accessHash", accessHash)
                    put("caption", caption)
                },
                timeoutMs = 30_000L
            )
            res["messageId"]?.jsonPrimitive?.longOrNull ?: 0L
        }
    }

    suspend fun uploadFile(
        channelId: String,
        accessHash: String,
        file: File,
        fileId: String,
        fileName: String,
        mimeType: String,
        caption: String,
        thumbBase64: String? = null,
        mediaWidth: Int = 0,
        mediaHeight: Int = 0,
        onProgress: suspend (Float) -> Unit
    ): UploadedMediaResult = withContext(Dispatchers.IO) {
        require(file.exists() && file.length() > 0L) {
            "Empty or unreadable files cannot be uploaded to Telegram."
        }
        val uploadToken = UUID.randomUUID().toString()
        val fileSize = file.length()
        val initRes = withMtprotoRecovery(retryOnce = true) {
            ensureConfigured()
            invokeBridge(
                "uploadInit",
                buildJsonObject {
                    put("uploadToken", uploadToken)
                    put("fileId", fileId)
                    put("fileName", fileName)
                    put("mimeType", mimeType)
                    put("fileSize", fileSize)
                    put("caption", caption)
                },
                timeoutMs = 30_000L
            )
        }

        val totalParts = initRes["totalParts"]?.jsonPrimitive?.intOrNull ?: 1
        val partSizeBytes = initRes["partSizeBytes"]?.jsonPrimitive?.intOrNull ?: (512 * 1024)
        val buffer = ByteArray(partSizeBytes)

        try {
            BufferedInputStream(FileInputStream(file), partSizeBytes).use { input ->
                var partIndex = 0
                while (partIndex < totalParts) {
                    var offset = 0
                    while (offset < partSizeBytes) {
                        val read = input.read(buffer, offset, partSizeBytes - offset)
                        if (read <= 0) break
                        offset += read
                    }
                    if (offset == 0) break
                    val encoded = Base64.encodeToString(buffer, 0, offset, Base64.NO_WRAP)
                    invokeBridge(
                        "uploadPart",
                        buildJsonObject {
                            put("uploadToken", uploadToken)
                            put("partIndex", partIndex)
                            put("base64Data", encoded)
                        },
                        timeoutMs = 120_000L
                    )
                    partIndex++
                    val progress = 0.08f + (partIndex.toFloat() / totalParts.toFloat()) * 0.84f
                    onProgress(progress.coerceIn(0.08f, 0.92f))
                }
            }

            val finalRes = invokeBridge(
                "uploadFinalize",
                buildJsonObject {
                    put("uploadToken", uploadToken)
                    put("channelId", channelId)
                    put("accessHash", accessHash)
                    if (!thumbBase64.isNullOrBlank()) {
                        put("thumbBase64", thumbBase64)
                    }
                    if (mediaWidth > 0 && mediaHeight > 0) {
                        put("width", mediaWidth)
                        put("height", mediaHeight)
                    }
                },
                timeoutMs = 90_000L
            )
            onProgress(1f)
            UploadedMediaResult(
                messageId = finalRes["messageId"]?.jsonPrimitive?.longOrNull
                    ?: throw MtprotoException("TELEGRAM_ERROR", null, "Missing uploaded Telegram message ID."),
                telegramFileId = finalRes["telegramFileId"]?.jsonPrimitive?.content ?: ""
            )
        } catch (err: Exception) {
            runCatchingNonCancel {
                invokeBridge("cancelUpload", buildJsonObject { put("uploadToken", uploadToken) }, 5_000L)
            }
            throw err
        }
    }

    suspend fun downloadMessageToFile(
        channelId: String,
        accessHash: String,
        messageId: Long,
        destFile: File
    ) = withContext(Dispatchers.IO) {
        val tempFile = File(destFile.parentFile, "${destFile.name}.part")
        try {
            withMtprotoRecovery(retryOnce = true) {
                ensureConfigured()
                val downloadToken = UUID.randomUUID().toString()
                if (tempFile.exists()) tempFile.delete()
                FileOutputStream(tempFile).use { fos ->
                    activeDownloads[downloadToken] = fos
                    try {
                        invokeBridge(
                            "downloadMessage",
                            buildJsonObject {
                                put("channelId", channelId)
                                put("accessHash", accessHash)
                                put("messageId", messageId)
                                put("downloadToken", downloadToken)
                            },
                            timeoutMs = 180_000L
                        )
                        fos.flush()
                    } finally {
                        activeDownloads.remove(downloadToken)
                    }
                }
            }
            if (destFile.exists()) destFile.delete()
            if (!tempFile.renameTo(destFile)) {
                tempFile.copyTo(destFile, overwrite = true)
                tempFile.delete()
            }
        } catch (err: Exception) {
            runCatchingNonCancel { tempFile.delete() }
            throw err
        }
    }

    fun cancelUploadByFileId(fileId: String) {
        if (fileId.isBlank() || webView == null || !bridgeReady.isCompleted) return
        val requestId = UUID.randomUUID().toString()
        val argsJson = buildJsonObject { put("fileId", fileId) }.toString()
        mainHandler.post {
            val view = webView ?: return@post
            val js = "window.TeleVaultBridge && window.TeleVaultBridge.call(${json.encodeToString(requestId)}, ${json.encodeToString("cancelUploadByFileId")}, ${json.encodeToString(argsJson)});"
            view.evaluateJavascript(js, null)
        }
    }

    suspend fun verifyChannelAccess(
        channelId: String,
        accessHash: String
    ): ChannelVerificationResult {
        if (channelId.isBlank() || accessHash.isBlank()) {
            return ChannelVerificationResult(
                accessible = false,
                canPost = false,
                canDelete = false,
                reasonCode = "CHANNEL_UNAVAILABLE",
                message = "No Telegram channel configured."
            )
        }
        return withMtprotoRecovery(retryOnce = true) {
            ensureConfigured()
            val res = invokeBridge(
                "verifyChannelAccess",
                buildJsonObject {
                    put("channelId", channelId)
                    put("accessHash", accessHash)
                },
                timeoutMs = 30_000L
            )
            ChannelVerificationResult(
                accessible = res["accessible"]?.jsonPrimitive?.booleanOrNull == true,
                canPost = res["canPost"]?.jsonPrimitive?.booleanOrNull == true,
                canDelete = res["canDelete"]?.jsonPrimitive?.booleanOrNull == true,
                title = res["title"]?.jsonPrimitive?.content ?: "",
                pts = res["pts"]?.jsonPrimitive?.intOrNull ?: 0,
                reasonCode = res["reasonCode"]?.jsonPrimitive?.takeIf { it.isString }?.content,
                message = res["message"]?.jsonPrimitive?.takeIf { it.isString }?.content
            )
        }
    }

    suspend fun fetchChannelHistory(
        channelId: String,
        accessHash: String,
        limit: Int = 50,
        offsetId: Long = 0L
    ): ChannelHistoryResult = withMtprotoRecovery(retryOnce = true) {
        ensureConfigured()
        val res = invokeBridge(
            "fetchChannelHistory",
            buildJsonObject {
                put("channelId", channelId)
                put("accessHash", accessHash)
                put("limit", limit)
                if (offsetId > 0L) {
                    put("offsetId", offsetId)
                }
            },
            timeoutMs = 60_000L
        )
        val pts = res["pts"]?.jsonPrimitive?.intOrNull ?: 0
        val title = res["title"]?.jsonPrimitive?.content ?: ""
        val oldestMessageId = res["oldestMessageId"]?.jsonPrimitive?.longOrNull ?: offsetId
        val hasMore = res["hasMore"]?.jsonPrimitive?.booleanOrNull ?: false
        val msgs = parseRemoteMessages(res["messages"] as? JsonArray, channelId)
        ChannelHistoryResult(
            pts = pts,
            title = title,
            messages = msgs,
            oldestMessageId = oldestMessageId,
            hasMore = hasMore
        )
    }

    suspend fun fetchChannelStateAndDiff(
        channelId: String,
        accessHash: String,
        lastPts: Int,
        trackedMessageIds: List<Long>,
        diffLimit: Int = 100
    ): ChannelDiffResult = withMtprotoRecovery(retryOnce = true) {
        ensureConfigured()
        val cleanTracked = trackedMessageIds.filter { it > 0L }.distinct()
        val res = invokeBridge(
            "fetchChannelStateAndDiff",
            buildJsonObject {
                put("channelId", channelId)
                put("accessHash", accessHash)
                put("lastPts", lastPts)
                put("diffLimit", diffLimit)
                put("trackedMessageIds", JsonArray(cleanTracked.map { JsonPrimitive(it) }))
            },
            timeoutMs = 75_000L
        )
        val pts = res["pts"]?.jsonPrimitive?.intOrNull ?: lastPts
        val title = res["title"]?.jsonPrimitive?.content ?: ""
        val diffTooLong = res["diffTooLong"]?.jsonPrimitive?.booleanOrNull == true
        val newMessages = parseRemoteMessages(res["newMessages"] as? JsonArray, channelId)
        val deletedIds = (res["deletedMessageIds"] as? JsonArray)
            ?.mapNotNull { it.jsonPrimitive.longOrNull }
            ?.filter { it > 0L }
            ?.toSet()
            ?: emptySet()
        val verifiedIds = (res["verifiedMessageIds"] as? JsonArray)
            ?.mapNotNull { it.jsonPrimitive.longOrNull }
            ?.filter { it > 0L }
            ?.toSet()
            ?: emptySet()
        ChannelDiffResult(
            pts = pts,
            title = title,
            diffTooLong = diffTooLong,
            newMessages = newMessages,
            deletedMessageIds = deletedIds,
            verifiedMessageIds = verifiedIds
        )
    }

    private fun parseRemoteMessages(array: JsonArray?, fallbackChannelId: String): List<RemoteChannelMessage> {
        return array
            ?.mapNotNull { it as? JsonObject }
            ?.mapNotNull { obj ->
                val id = obj["messageId"]?.jsonPrimitive?.longOrNull ?: return@mapNotNull null
                RemoteChannelMessage(
                    messageId = id,
                    channelId = obj["channelId"]?.jsonPrimitive?.content ?: fallbackChannelId,
                    caption = obj["caption"]?.jsonPrimitive?.content ?: "",
                    dateEpochMillis = obj["dateEpochMillis"]?.jsonPrimitive?.longOrNull ?: 0L,
                    hasDocument = obj["hasDocument"]?.jsonPrimitive?.booleanOrNull == true,
                    hasPhoto = obj["hasPhoto"]?.jsonPrimitive?.booleanOrNull == true,
                    documentFileName = obj["documentFileName"]?.jsonPrimitive?.takeIf { it.isString }?.content,
                    documentSize = obj["documentSize"]?.jsonPrimitive?.longOrNull ?: 0L,
                    documentMimeType = obj["documentMimeType"]?.jsonPrimitive?.takeIf { it.isString }?.content,
                    telegramFileId = obj["telegramFileId"]?.jsonPrimitive?.takeIf { it.isString }?.content
                )
            }
            ?: emptyList()
    }

    suspend fun batchFetchThumbnails(
        channelId: String,
        accessHash: String,
        messageIds: List<Long>
    ): Map<Long, ByteArray> = withContext(Dispatchers.IO) {
        val cleanIds = messageIds.filter { it > 0L }.distinct().take(50)
        if (cleanIds.isEmpty()) return@withContext emptyMap()
        withMtprotoRecovery(retryOnce = true) {
            ensureConfigured()
            val res = invokeBridge(
                "batchDownloadThumbnails",
                buildJsonObject {
                    put("channelId", channelId)
                    put("accessHash", accessHash)
                    put("messageIds", JsonArray(cleanIds.map { JsonPrimitive(it) }))
                },
                timeoutMs = 45_000L
            )
            val out = LinkedHashMap<Long, ByteArray>()
            val items = res["thumbnails"] as? JsonArray ?: return@withMtprotoRecovery emptyMap()
            for (entry in items) {
                val obj = entry as? JsonObject ?: continue
                val msgId = obj["messageId"]?.jsonPrimitive?.longOrNull ?: continue
                val b64 = obj["base64"]?.jsonPrimitive?.content ?: continue
                if (b64.isNotBlank()) {
                    runCatchingNonCancel { Base64.decode(b64, Base64.DEFAULT) }
                        .getOrNull()
                        ?.takeIf { it.isNotEmpty() }
                        ?.let { out[msgId] = it }
                }
            }
            out
        }
    }

    suspend fun deleteMessages(
        channelId: String,
        accessHash: String,
        messageIds: List<Long>
    ) {
        if (messageIds.isEmpty()) return
        withMtprotoRecovery(retryOnce = true) {
            ensureConfigured()
            val args = buildJsonObject {
                put("channelId", channelId)
                put("accessHash", accessHash)
                put(
                    "messageIds",
                    JsonArray(messageIds.map { JsonPrimitive(it) })
                )
            }
            invokeBridge("deleteMessages", args, timeoutMs = 30_000L)
        }
    }

    suspend fun directSendCode(
        apiId: Int,
        apiHash: String,
        phoneNumber: String,
        forceSms: Boolean = false
    ): SendCodeOutcome {
        ensureBridgeReady()
        val obj = invokeBridge(
            "directSendCode",
            buildJsonObject {
                put("apiId", apiId)
                put("apiHash", apiHash.trim())
                put("phoneNumber", BackendAuthClient.normalizePhoneNumber(phoneNumber))
                put("forceSms", forceSms)
            },
            timeoutMs = 40_000L
        )
        return parseDirectSendCodeOutcome(obj, apiId)
    }

    suspend fun directResendCode(authTxId: String): SendCodeOutcome {
        ensureBridgeReady()
        val obj = invokeBridge(
            "directResendCode",
            buildJsonObject {
                put("authTxId", authTxId.trim())
            },
            timeoutMs = 35_000L
        )
        return parseDirectSendCodeOutcome(obj, activeApiId)
    }

    suspend fun directVerifyCode(
        authTxId: String,
        code: String
    ): BackendVerifyCodeResult {
        ensureBridgeReady()
        val obj = invokeBridge(
            "directVerifyCode",
            buildJsonObject {
                put("authTxId", authTxId.trim())
                put("code", code.trim())
            },
            timeoutMs = 35_000L
        )
        val requiresPassword = obj["requiresPassword"]?.jsonPrimitive?.booleanOrNull == true
        if (requiresPassword) {
            return BackendVerifyCodeResult.RequiresPassword(
                authTxId = obj["authTxId"]?.jsonPrimitive?.content ?: authTxId
            )
        }
        val sessionString = obj["sessionString"]?.jsonPrimitive?.content.orEmpty()
        val resolvedApiId = obj["apiId"]?.jsonPrimitive?.intOrNull ?: 0
        val userObj = obj["user"]?.jsonObject
            ?: throw MtprotoException("TELEGRAM_ERROR", null, "Incomplete Telegram user response.")
        val user = parseUser(userObj)
        if (sessionString.isBlank() || resolvedApiId <= 0) {
            throw MtprotoException("TELEGRAM_ERROR", null, "Missing Telegram session credentials.")
        }
        cacheDirectSession(sessionString, resolvedApiId)
        return BackendVerifyCodeResult.Authorized(
            sessionString = sessionString,
            apiId = resolvedApiId,
            user = user
        )
    }

    suspend fun directVerifyTwoFactor(
        authTxId: String,
        password: String
    ): BackendAuthorizedResult {
        ensureBridgeReady()
        val obj = invokeBridge(
            "directVerifyTwoFactor",
            buildJsonObject {
                put("authTxId", authTxId.trim())
                put("password", password)
            },
            timeoutMs = 35_000L
        )
        val sessionString = obj["sessionString"]?.jsonPrimitive?.content.orEmpty()
        val resolvedApiId = obj["apiId"]?.jsonPrimitive?.intOrNull ?: 0
        val userObj = obj["user"]?.jsonObject
            ?: throw MtprotoException("TELEGRAM_ERROR", null, "Incomplete Telegram user response.")
        val user = parseUser(userObj)
        if (sessionString.isBlank() || resolvedApiId <= 0) {
            throw MtprotoException("TELEGRAM_ERROR", null, "Missing Telegram session credentials.")
        }
        cacheDirectSession(sessionString, resolvedApiId)
        return BackendAuthorizedResult(
            sessionString = sessionString,
            apiId = resolvedApiId,
            user = user
        )
    }

    private fun cacheDirectSession(sessionString: String, resolvedApiId: Int) {
        if (resolvedApiId > 0 && sessionString.isNotBlank()) {
            val encrypted = runCatchingNonCancel { cryptoManager.encrypt(sessionString) }.getOrDefault("")
            if (encrypted.isNotBlank()) {
                inMemoryCredentials = SessionCredentials(encrypted, resolvedApiId)
            }
            activeApiId = resolvedApiId
            sessionHydratedInBridge = true
        }
    }

    private fun parseDirectSendCodeOutcome(obj: JsonObject, fallbackApiId: Int): SendCodeOutcome {
        val alreadyAuthorized = obj["alreadyAuthorized"]?.jsonPrimitive?.booleanOrNull == true
        if (alreadyAuthorized) {
            val sessionString = obj["sessionString"]?.jsonPrimitive?.content.orEmpty()
            val resolvedApiId = obj["apiId"]?.jsonPrimitive?.intOrNull ?: fallbackApiId
            val userObj = obj["user"]?.jsonObject
                ?: throw MtprotoException("TELEGRAM_ERROR", null, "Incomplete Telegram user response.")
            cacheDirectSession(sessionString, resolvedApiId)
            return SendCodeOutcome.AlreadyAuthorized(
                BackendAuthorizedResult(
                    sessionString = sessionString,
                    apiId = resolvedApiId,
                    user = parseUser(userObj)
                )
            )
        }
        val authTxId = obj["authTxId"]?.jsonPrimitive?.content.orEmpty()
        val phoneCodeHash = obj["phoneCodeHash"]?.jsonPrimitive?.content.orEmpty()
        if (authTxId.isBlank() || phoneCodeHash.isBlank()) {
            throw MtprotoException("TELEGRAM_ERROR", null, "Telegram did not return a login code hash.")
        }
        val rawType = obj["deliveryType"]?.jsonPrimitive?.content
        val isViaApp = obj["isCodeViaApp"]?.jsonPrimitive?.booleanOrNull
        val nextType = obj["nextType"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
        val timeout = obj["timeoutSeconds"]?.jsonPrimitive?.intOrNull ?: 60
        val emailPattern = obj["emailPattern"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
        return SendCodeOutcome.CodeSent(
            BackendSendCodeResult(
                authTxId = authTxId,
                phoneCodeHash = phoneCodeHash,
                deliveryChannel = BackendAuthClient.resolveDeliveryChannel(rawType, isViaApp),
                nextType = nextType,
                timeoutSeconds = timeout.coerceIn(10, 300),
                emailPattern?.let { "Code sent to email $it" },
                isDirectMode = true
            )
        )
    }

    suspend fun logout() {
        runCatchingNonCancel {
            if (bridgeInvokerForTest != null || (webView != null && bridgeReady.isCompleted)) {
                invokeBridge("logout", buildJsonObject {}, timeoutMs = 15_000L)
            }
        }
        inMemoryCredentials = null
        activeApiId = 0
        sessionHydratedInBridge = false
        if (bridgeInvokerForTest == null) {
            withContext(Dispatchers.Main) {
                webView?.clearCache(true)
                android.webkit.WebStorage.getInstance().deleteAllData()
            }
        }
    }

    private fun parseUser(obj: JsonObject): TelegramUserInfo {
        return TelegramUserInfo(
            userId = obj["userId"]?.jsonPrimitive?.content ?: "",
            phone = obj["phone"]?.jsonPrimitive?.content ?: "",
            displayName = obj["displayName"]?.jsonPrimitive?.content ?: "Telegram User",
            username = obj["username"]?.jsonPrimitive?.content ?: "",
            isPremium = obj["isPremium"]?.jsonPrimitive?.booleanOrNull == true
        )
    }

    private fun parseChannel(obj: JsonObject): DiscoveredChannel {
        return DiscoveredChannel(
            channelId = obj["channelId"]?.jsonPrimitive?.content ?: "",
            accessHash = obj["accessHash"]?.jsonPrimitive?.content ?: "",
            title = obj["title"]?.jsonPrimitive?.content ?: "My Cloud Storage",
            hasManifest = obj["hasManifest"]?.jsonPrimitive?.booleanOrNull == true
        )
    }

    private inner class JsBridgeReceiver {
        @JavascriptInterface
        fun postMessage(jsonPayload: String) {
            runCatchingNonCancel {
                val root = json.parseToJsonElement(jsonPayload).jsonObject
                when (root["type"]?.jsonPrimitive?.content) {
                    "bridge_ready" -> {
                        bridgeReady.complete(Unit)
                    }
                    "download_chunk" -> {
                        val token = root["downloadToken"]?.jsonPrimitive?.content ?: return
                        val dataB64 = root["base64Data"]?.jsonPrimitive?.content ?: return
                        val stream = activeDownloads[token] ?: return
                        val decoded = Base64.decode(dataB64, Base64.DEFAULT)
                        synchronized(stream) {
                            stream.write(decoded)
                        }
                    }
                    "rpc_response" -> {
                        val requestId = root["requestId"]?.jsonPrimitive?.content ?: return
                        val deferred = pendingRpc.remove(requestId) ?: return
                        val ok = root["ok"]?.jsonPrimitive?.booleanOrNull == true
                        if (ok) {
                            val resultObj = root["result"] as? JsonObject ?: buildJsonObject {}
                            deferred.complete(resultObj)
                        } else {
                            val code = root["errorCode"]?.jsonPrimitive?.content ?: "TELEGRAM_ERROR"
                            val waitSeconds = root["waitSeconds"]?.jsonPrimitive?.intOrNull
                            val message = root["errorMessage"]?.jsonPrimitive?.content ?: "Telegram error"
                            deferred.completeExceptionally(MtprotoException(code, waitSeconds, message))
                        }
                    }
                }
            }.onFailure { err ->
                if (!bridgeReady.isCompleted) {
                    bridgeReady.completeExceptionally(err)
                }
            }
        }
    }
}
