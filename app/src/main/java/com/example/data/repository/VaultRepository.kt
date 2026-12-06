package com.example.data.repository

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.util.Base64
import androidx.documentfile.provider.DocumentFile
import com.example.data.local.CategoryAggregate
import com.example.data.local.ChannelTombstoneEntity
import com.example.data.local.FolderFileCount
import com.example.data.local.PreferencesRepository
import com.example.data.local.SavedAuthConnectionSettings
import com.example.data.local.ScannedFileCursor
import com.example.data.local.ScannedPhoneFileEntity
import com.example.data.local.TransferCursor
import com.example.data.local.TransferJobEntity
import com.example.data.local.VaultDao
import com.example.data.local.VaultFileCursor
import com.example.data.local.VaultFileEntity
import com.example.data.local.VaultFolderEntity
import com.example.data.local.VaultQueryBuilder
import com.example.data.model.BackupItemStatus
import com.example.data.model.ChannelConnectionStatus
import com.example.data.model.DateGroupingSource
import com.example.data.model.FailedBackupItem
import com.example.data.model.FileCaptionPayload
import com.example.data.model.FilesViewMode
import com.example.data.model.FolderBackupConfig
import com.example.data.model.FolderBackupStats
import com.example.data.model.FolderBackupStatus
import com.example.data.model.FolderCaptionPayload
import com.example.data.model.FolderFilterSettings
import com.example.data.model.LiveBackupItem
import com.example.data.model.MediaCategory
import com.example.data.model.ObjectMetaCaptionPayload
import com.example.data.model.RestoreCaptionPayload
import com.example.data.model.SortOption
import com.example.data.model.TelegramChannelConfig
import com.example.data.model.ThemePreference
import com.example.data.model.TombstoneCaptionPayload
import com.example.data.model.TransferStatus
import com.example.data.model.UploadBatchItemState
import com.example.data.model.UploadBatchSummary
import com.example.data.model.VaultFormatters
import com.example.data.remote.BackendAuthClient
import com.example.data.remote.BackendHealthResult
import com.example.data.remote.BackendSendCodeResult
import com.example.data.remote.BackendVerifyCodeResult
import com.example.data.remote.ChannelDiscoveryResult
import com.example.data.remote.ChannelVerificationResult
import com.example.data.remote.DiscoveredChannel
import com.example.data.remote.MtprotoException
import com.example.data.remote.RemoteChannelMessage
import com.example.data.remote.SendCodeOutcome
import com.example.data.remote.SessionCredentials
import com.example.data.remote.TelegramMtprotoClient
import com.example.data.remote.TelegramUserInfo
import com.example.util.BackupNotificationHelper
import com.example.util.DeviceExportHelper
import com.example.util.FileClassifier
import com.example.util.MediaCaptureDateExtractor
import com.example.util.runCatchingNonCancel
import com.example.worker.BackupWorkScheduler
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

data class ChannelReadinessState(
    val ready: Boolean,
    val status: ChannelConnectionStatus,
    val message: String? = null
)

data class DeleteOperationResult(
    val deletedLocally: Boolean,
    val deletedFromTelegram: Boolean = false,
    val warningMessage: String? = null
)

data class CacheSummary(
    val fileCount: Int = 0,
    val totalBytes: Long = 0L
)

data class FolderBackupResult(
    val uploadedCount: Int = 0,
    val skippedCount: Int = 0,
    val failedCount: Int = 0,
    val completedFolders: Set<String> = emptySet(),
    val folderStats: List<FolderBackupStats> = emptyList(),
    val deferredReason: String? = null,
    val lastError: String? = null
)

sealed class PhoneSendCodeResult {
    data class CodeSent(val info: BackendSendCodeResult) : PhoneSendCodeResult()
    data class AlreadyAuthorized(
        val user: TelegramUserInfo,
        val discovery: ChannelDiscoveryResult
    ) : PhoneSendCodeResult()
}

sealed class PhoneLoginResult {
    data class RequiresTwoFactor(val authTxId: String, val isDirectMode: Boolean = false) : PhoneLoginResult()
    data class SignedIn(
        val user: TelegramUserInfo,
        val discovery: ChannelDiscoveryResult
    ) : PhoneLoginResult()
}

private data class QueuedManualUpload(
    val transferId: String,
    val fileId: String,
    val uri: Uri,
    val folderId: String,
    val fileName: String,
    val mimeType: String,
    val fileSize: Long,
    val batchId: String
)

class VaultRepository(
    private val context: Context,
    private val dao: VaultDao,
    private val prefs: PreferencesRepository,
    private val backendAuthClient: BackendAuthClient,
    private val mtprotoClient: TelegramMtprotoClient
) {
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }
    private val cacheDir: File
        get() = File(context.filesDir, "televault_cache").apply { if (!exists()) mkdirs() }
    private val thumbsDir: File
        get() = File(context.filesDir, "televault_thumbs").apply { if (!exists()) mkdirs() }

    private val _thumbnailPaths = MutableStateFlow(loadSavedThumbMap())
    val thumbnailPaths: StateFlow<Map<String, String>> = _thumbnailPaths.asStateFlow()

    private val inFlightDownloads = ConcurrentHashMap<String, Deferred<File>>()
    private val inFlightThumbIds = ConcurrentHashMap.newKeySet<String>()
    private val attemptedThumbIds = ConcurrentHashMap.newKeySet<String>()

    private val uploadCoordinator = UploadCoordinator(context)
    val uploadBatchSummaryFlow: StateFlow<UploadBatchSummary> = uploadCoordinator.uploadBatchSummaryFlow
    val liveBackupItemsFlow: StateFlow<List<LiveBackupItem>> = uploadCoordinator.liveBackupItemsFlow

    private val queuedManualUploads = ConcurrentHashMap<String, QueuedManualUpload>()
    private val failedManualUploads = ConcurrentHashMap<String, QueuedManualUpload>()
    private val manualCancelRequested = AtomicBoolean(false)

    private val folderBackupCoordinator = FolderBackupCoordinator(
        context = context,
        dao = dao,
        prefs = prefs,
        createCloudFolder = { name, parentId -> createFolder(name, parentId) },
        uploadFileToCloudFolder = { uri, folderId, fileIdHint ->
            importAndUploadUri(
                uri = uri,
                folderId = folderId,
                fileIdHint = fileIdHint,
                requireRemoteUpload = true
            )
        },
        cancelActiveMtprotoUpload = { fileId ->
            mtprotoClient.cancelUploadByFileId(fileId)
        },
        verifyChannelForBackup = { checkChannelReadinessForUpload() }
    )

    val backupStatusFlow: StateFlow<FolderBackupStatus> = folderBackupCoordinator.backupStatusFlow

    @OptIn(ExperimentalCoroutinesApi::class)
    private val activeChannelIdFlow: Flow<String> = prefs.channelConfig
        .map { if (it.isConnected) it.channelId else "" }
        .distinctUntilChanged()

    @OptIn(ExperimentalCoroutinesApi::class)
    val folders: Flow<List<VaultFolderEntity>> = activeChannelIdFlow.flatMapLatest { channelId ->
        dao.observeActiveFolders(channelId)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    val recentFiles: Flow<List<VaultFileEntity>> = activeChannelIdFlow.flatMapLatest { channelId ->
        dao.observeRecentActiveFiles(channelId, 6)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    val trashedFiles: Flow<List<VaultFileEntity>> = activeChannelIdFlow.flatMapLatest { channelId ->
        dao.observeTrashedFiles(channelId)
    }

    val activeTransfers: Flow<List<TransferJobEntity>> = dao.observeActiveTransfers()
    val finishedTransferCount: Flow<Int> = dao.observeFinishedTransferCount()
    val transferMutationToken: Flow<String> = dao.observeTransferMutationToken()

    @OptIn(ExperimentalCoroutinesApi::class)
    val categoryAggregates: Flow<List<CategoryAggregate>> = activeChannelIdFlow.flatMapLatest { channelId ->
        dao.observeCategoryAggregates(channelId)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    val folderFileCounts: Flow<List<FolderFileCount>> = activeChannelIdFlow.flatMapLatest { channelId ->
        dao.observeFolderFileCounts(channelId)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    val totalActiveFileCount: Flow<Int> = activeChannelIdFlow.flatMapLatest { channelId ->
        dao.observeTotalFileCount(channelId)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    val rootActiveFileCount: Flow<Int> = activeChannelIdFlow.flatMapLatest { channelId ->
        dao.observeRootFileCount(channelId)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    val trashedCount: Flow<Int> = activeChannelIdFlow.flatMapLatest { channelId ->
        dao.observeTrashedCount(channelId)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    val filesMutationToken: Flow<String> = activeChannelIdFlow.flatMapLatest { channelId ->
        dao.observeFilesMutationToken(channelId)
    }

    val filesViewMode: Flow<FilesViewMode> = prefs.filesViewMode
    val dateGroupingSource: Flow<DateGroupingSource> = prefs.dateGroupingSource
    val themePreference: Flow<ThemePreference> = prefs.themePreference
    val channelConfig: Flow<TelegramChannelConfig> = prefs.channelConfig
    val metadataLimit: Flow<Int> = prefs.metadataLimit
    val lastSyncAt: Flow<Long?> = prefs.lastSyncAt
    val backupConfig: Flow<FolderBackupConfig> = prefs.backupConfig
    val failedBackupItems: Flow<List<FailedBackupItem>> = prefs.failedBackupItems
    val authConnectionSettings: Flow<SavedAuthConnectionSettings> = prefs.authConnectionSettings

    init {
        mtprotoClient.setSessionProvider {
            val cfg = prefs.channelConfig.first()
            if (cfg.isSignedIn) SessionCredentials(cfg.encryptedSession, cfg.apiId) else null
        }
        mtprotoClient.setOnSessionRefreshed { refreshed ->
            prefs.updateChannelConfig { current ->
                if (current.isSignedIn && current.apiId == refreshed.apiId &&
                    current.encryptedSession != refreshed.encryptedSession
                ) {
                    current.copy(encryptedSession = refreshed.encryptedSession)
                } else {
                    current
                }
            }
        }
    }

    private fun loadSavedThumbMap(): Map<String, String> {
        val dir = File(context.filesDir, "televault_thumbs")
        if (!dir.exists()) return emptyMap()
        return dir.listFiles().orEmpty()
            .filter { it.isFile && it.name.endsWith(".jpg") && it.length() > 0L }
            .associate { it.name.removeSuffix(".jpg") to it.absolutePath }
    }

    fun isBackendConfigured(): Boolean = backendAuthClient.isBackendConfigured()

    fun observeFile(fileId: String): Flow<VaultFileEntity?> = dao.observeFileById(fileId)

    suspend fun ensureRootFolder() {
        val existing = dao.getFolderById("root")
        if (existing == null) {
            val now = System.currentTimeMillis()
            dao.upsertFolder(
                VaultFolderEntity(
                    id = "root",
                    name = "My Cloud",
                    parentId = null,
                    createdAt = now,
                    updatedAt = now
                )
            )
        }
    }

    suspend fun setThemePreference(mode: ThemePreference) = prefs.setThemePreference(mode)

    suspend fun setFilesViewMode(mode: FilesViewMode) = prefs.setFilesViewMode(mode)

    suspend fun setDateGroupingSource(source: DateGroupingSource) = prefs.setDateGroupingSource(source)

    suspend fun setMetadataLimit(limit: Int) = prefs.setMetadataLimit(limit)

    suspend fun saveAuthConnectionSettings(
        serverUrl: String,
        directEnabled: Boolean,
        directApiId: String,
        directApiHash: String
    ) {
        val normalizedUrl = if (serverUrl.isBlank()) "" else BackendAuthClient.normalizeServerUrl(serverUrl)
        prefs.saveAuthConnectionSettings(normalizedUrl, directEnabled, directApiId, directApiHash)
    }

    suspend fun checkBackendHealth(serverUrl: String = ""): BackendHealthResult {
        val savedUrl = prefs.authConnectionSettings.first().serverUrl
        val target = serverUrl.trim()
            .ifBlank { savedUrl }
            .ifBlank { BackendAuthClient.configuredBuildBackendUrl() }
        return backendAuthClient.checkHealth(target)
    }

    suspend fun hasValidSignedInSession(): Boolean {
        val cfg = prefs.channelConfig.first()
        if (!cfg.isSignedIn) return false
        if (mtprotoClient.decryptSecret(cfg.encryptedSession).isBlank()) {
            prefs.clearAccountAndChannel()
            return false
        }
        return true
    }

    suspend fun restoreSavedSessionIfPresent(): TelegramChannelConfig? {
        val cfg = prefs.channelConfig.first()
        if (!cfg.isSignedIn) return null
        if (mtprotoClient.decryptSecret(cfg.encryptedSession).isBlank()) {
            prefs.clearAccountAndChannel()
            return null
        }
        mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)
        return try {
            val restored = mtprotoClient.restoreSession(cfg.encryptedSession, cfg.apiId)
            if (restored == null) {
                prefs.clearAccountAndChannel()
                return null
            }
            prefs.updateChannelConfig { latest ->
                if (!latest.isSignedIn) latest
                else latest.copy(
                    userId = restored.user.userId.ifBlank { latest.userId },
                    phone = restored.user.phone.ifBlank { latest.phone },
                    displayName = restored.user.displayName.ifBlank { latest.displayName },
                    username = restored.user.username.ifBlank { latest.username },
                    isPremium = restored.user.isPremium || latest.isPremium,
                    encryptedSession = restored.encryptedSession.ifBlank { latest.encryptedSession }
                )
            }
        } catch (err: CancellationException) {
            throw err
        } catch (err: MtprotoException) {
            if (err.code == "SESSION_EXPIRED") {
                prefs.clearAccountAndChannel()
                null
            } else {
                // Keep saved session persisted on transient network timeout / offline startup
                cfg
            }
        } catch (_: Exception) {
            cfg
        }
    }

    suspend fun sendPhoneCode(
        phoneNumber: String,
        forceSms: Boolean = false
    ): PhoneSendCodeResult {
        val conn = prefs.authConnectionSettings.first()
        if (conn.directEnabled) {
            val apiId = conn.directApiId.trim().toIntOrNull()
                ?: throw IllegalArgumentException("Enter a valid numeric Telegram API ID for Direct Login.")
            val apiHash = conn.directApiHash.trim()
            require(apiHash.length >= 16) { "Enter a valid Telegram API Hash from my.telegram.org." }
            return when (val outcome = mtprotoClient.directSendCode(apiId, apiHash, phoneNumber, forceSms)) {
                is SendCodeOutcome.AlreadyAuthorized -> {
                    activateAuthorizedSession(
                        outcome.authorized.user,
                        outcome.authorized.sessionString,
                        outcome.authorized.apiId
                    )
                    val discovery = discoverStorageChannelsSafely("My Cloud Storage")
                    PhoneSendCodeResult.AlreadyAuthorized(outcome.authorized.user, discovery)
                }
                is SendCodeOutcome.CodeSent -> PhoneSendCodeResult.CodeSent(outcome.info)
            }
        }

        val info = backendAuthClient.sendPhoneCode(
            phoneNumber = phoneNumber,
            forceSms = forceSms,
            baseUrlOverride = conn.serverUrl
        )
        return PhoneSendCodeResult.CodeSent(info)
    }

    suspend fun resendPhoneCode(
        authTxId: String,
        phoneNumber: String,
        phoneCodeHash: String,
        isDirectMode: Boolean
    ): PhoneSendCodeResult {
        if (isDirectMode) {
            return when (val outcome = mtprotoClient.directResendCode(authTxId)) {
                is SendCodeOutcome.AlreadyAuthorized -> {
                    activateAuthorizedSession(
                        outcome.authorized.user,
                        outcome.authorized.sessionString,
                        outcome.authorized.apiId
                    )
                    val discovery = discoverStorageChannelsSafely("My Cloud Storage")
                    PhoneSendCodeResult.AlreadyAuthorized(outcome.authorized.user, discovery)
                }
                is SendCodeOutcome.CodeSent -> PhoneSendCodeResult.CodeSent(outcome.info)
            }
        }

        val conn = prefs.authConnectionSettings.first()
        val info = backendAuthClient.resendPhoneCode(
            authTxId = authTxId,
            phoneNumber = phoneNumber,
            phoneCodeHash = phoneCodeHash,
            baseUrlOverride = conn.serverUrl
        )
        return PhoneSendCodeResult.CodeSent(info)
    }

    suspend fun verifyCodeAndDiscover(
        authTxId: String,
        phoneNumber: String,
        phoneCodeHash: String,
        code: String,
        isDirectMode: Boolean = false
    ): PhoneLoginResult {
        val outcome = if (isDirectMode) {
            mtprotoClient.directVerifyCode(authTxId, code)
        } else {
            val conn = prefs.authConnectionSettings.first()
            backendAuthClient.verifyCode(
                authTxId = authTxId,
                phoneNumber = phoneNumber,
                phoneCodeHash = phoneCodeHash,
                code = code,
                baseUrlOverride = conn.serverUrl
            )
        }
        return when (outcome) {
            is BackendVerifyCodeResult.RequiresPassword ->
                PhoneLoginResult.RequiresTwoFactor(outcome.authTxId, isDirectMode = isDirectMode)
            is BackendVerifyCodeResult.Authorized -> {
                activateAuthorizedSession(outcome.user, outcome.sessionString, outcome.apiId)
                val discovery = discoverStorageChannelsSafely("My Cloud Storage")
                PhoneLoginResult.SignedIn(outcome.user, discovery)
            }
        }
    }

    suspend fun verifyTwoFactorAndDiscover(
        authTxId: String,
        password: String,
        isDirectMode: Boolean = false
    ): PhoneLoginResult.SignedIn {
        val authorized = if (isDirectMode) {
            mtprotoClient.directVerifyTwoFactor(authTxId, password)
        } else {
            val conn = prefs.authConnectionSettings.first()
            backendAuthClient.verifyTwoFactor(authTxId, password, baseUrlOverride = conn.serverUrl)
        }
        activateAuthorizedSession(authorized.user, authorized.sessionString, authorized.apiId)
        val discovery = discoverStorageChannelsSafely("My Cloud Storage")
        return PhoneLoginResult.SignedIn(authorized.user, discovery)
    }

    suspend fun discoverOwnedPrivateChannels(): ChannelDiscoveryResult {
        val cfg = prefs.channelConfig.first()
        if (!cfg.isSignedIn || mtprotoClient.decryptSecret(cfg.encryptedSession).isBlank()) {
            prefs.clearAccountAndChannel()
            throw MtprotoException(
                code = "SESSION_EXPIRED",
                message = "Telegram session expired. Please sign in again."
            )
        }
        mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)
        return try {
            mtprotoClient.discoverStorageChannels("My Cloud Storage")
        } catch (err: MtprotoException) {
            if (err.code == "SESSION_EXPIRED") {
                prefs.clearAccountAndChannel()
            }
            throw err
        }
    }

    private suspend fun discoverStorageChannelsSafely(
        preferredTitle: String = "My Cloud Storage"
    ): ChannelDiscoveryResult {
        return runCatchingNonCancel {
            mtprotoClient.discoverStorageChannels(preferredTitle)
        }.getOrElse {
            ChannelDiscoveryResult(matchedDefault = null, channels = emptyList())
        }
    }

    private suspend fun activateAuthorizedSession(
        user: TelegramUserInfo,
        rawSessionString: String,
        apiId: Int
    ) {
        val encrypted = mtprotoClient.encryptSession(rawSessionString)
        require(encrypted.isNotBlank()) { "Failed to encrypt Telegram session." }
        val wasDirectHydrated = mtprotoClient.isBridgeSessionActive(apiId)

        prefs.updateChannelConfig { existing ->
            existing.copy(
                userId = user.userId,
                phone = user.phone,
                displayName = user.displayName,
                username = user.username,
                isPremium = user.isPremium,
                apiId = apiId,
                encryptedSession = encrypted
            )
        }
        mtprotoClient.primeSessionCredentials(encrypted, apiId)

        if (wasDirectHydrated) return

        try {
            val restored = mtprotoClient.restoreSession(encrypted, apiId)
            if (restored == null) {
                prefs.clearAccountAndChannel()
                throw MtprotoException(
                    code = "SESSION_EXPIRED",
                    message = "Telegram rejected the login session. Please sign in again."
                )
            }
            val refreshedEncrypted = restored.encryptedSession.ifBlank { encrypted }
            mtprotoClient.primeSessionCredentials(refreshedEncrypted, apiId)
            prefs.updateChannelConfig { latest ->
                latest.copy(
                    userId = restored.user.userId.ifBlank { user.userId },
                    phone = restored.user.phone.ifBlank { user.phone },
                    displayName = restored.user.displayName.ifBlank { user.displayName },
                    username = restored.user.username.ifBlank { user.username },
                    isPremium = restored.user.isPremium || user.isPremium,
                    apiId = apiId,
                    encryptedSession = refreshedEncrypted
                )
            }
        } catch (err: MtprotoException) {
            if (err.code == "SESSION_EXPIRED") {
                prefs.clearAccountAndChannel()
                throw err
            }
            // Keep encrypted session persisted on transient timeout so channel setup can proceed/retry cleanly.
        } catch (err: CancellationException) {
            throw err
        } catch (_: Exception) {
            // Preserve persisted session for subsequent on-demand bridge hydration.
        }
    }

    suspend fun createAndBindPrivateChannel(channelTitle: String): TelegramChannelConfig {
        val cleanTitle = channelTitle.trim().ifBlank { "My Cloud Storage" }
        val existing = prefs.channelConfig.first()
        if (!existing.isSignedIn || mtprotoClient.decryptSecret(existing.encryptedSession).isBlank()) {
            prefs.clearAccountAndChannel()
            throw MtprotoException(
                code = "SESSION_EXPIRED",
                message = "Telegram session expired. Please sign in again."
            )
        }
        mtprotoClient.primeSessionCredentials(existing.encryptedSession, existing.apiId)

        val created = try {
            mtprotoClient.createPrivateStorageChannel(cleanTitle)
        } catch (err: MtprotoException) {
            if (err.code == "SESSION_EXPIRED") {
                prefs.clearAccountAndChannel()
            }
            throw err
        }
        val now = System.currentTimeMillis()
        if (existing.channelId.isNotBlank() && existing.channelId != created.channelId) {
            purgeChannelCachesOnly(existing.channelId)
        }
        attemptedThumbIds.clear()
        val updated = prefs.updateChannelConfig { latest ->
            latest.copy(
                channelId = created.channelId,
                accessHash = created.accessHash,
                channelTitle = created.title,
                lastPts = 0,
                oldestSyncedMessageId = 0L,
                channelHistoryExhausted = false,
                connectionStatus = ChannelConnectionStatus.CONNECTED,
                lastVerifiedAt = now,
                statusMessage = null
            )
        }
        dao.promoteWaitingChannelQueueToPending(now)
        folderBackupCoordinator.refreshFolderCountsPublic()
        prefs.setLastSyncAt(now)
        return updated
    }

    suspend fun bindExistingPrivateChannel(channel: DiscoveredChannel): TelegramChannelConfig {
        val existing = prefs.channelConfig.first()
        if (!existing.isSignedIn || mtprotoClient.decryptSecret(existing.encryptedSession).isBlank()) {
            prefs.clearAccountAndChannel()
            throw MtprotoException(
                code = "SESSION_EXPIRED",
                message = "Telegram session expired. Please sign in again."
            )
        }
        mtprotoClient.primeSessionCredentials(existing.encryptedSession, existing.apiId)
        val previousChannelId = existing.channelId
        val previousAccessHash = existing.accessHash
        val previousChannelTitle = existing.channelTitle
        val previousPts = existing.lastPts
        val previousOldest = existing.oldestSyncedMessageId
        val previousExhausted = existing.channelHistoryExhausted
        val previousStatus = existing.connectionStatus
        val previousVerifiedAt = existing.lastVerifiedAt
        val previousStatusMessage = existing.statusMessage

        val now = System.currentTimeMillis()
        prefs.updateChannelConfig { latest ->
            latest.copy(
                channelId = channel.channelId,
                accessHash = channel.accessHash,
                channelTitle = channel.title,
                lastPts = 0,
                oldestSyncedMessageId = 0L,
                channelHistoryExhausted = false,
                connectionStatus = ChannelConnectionStatus.CONNECTED,
                lastVerifiedAt = now,
                statusMessage = null
            )
        }
        try {
            syncChannelHistory(loadOlder = false)
            if (previousChannelId.isNotBlank() && previousChannelId != channel.channelId) {
                purgeChannelCachesOnly(previousChannelId)
            }
            dao.promoteWaitingChannelQueueToPending(System.currentTimeMillis())
            folderBackupCoordinator.refreshFolderCountsPublic()
        } catch (err: Exception) {
            if (err !is CancellationException) {
                prefs.updateChannelConfig { latest ->
                    if (!latest.isSignedIn) latest
                    else latest.copy(
                        channelId = previousChannelId,
                        accessHash = previousAccessHash,
                        channelTitle = previousChannelTitle,
                        lastPts = previousPts,
                        oldestSyncedMessageId = previousOldest,
                        channelHistoryExhausted = previousExhausted,
                        connectionStatus = previousStatus,
                        lastVerifiedAt = previousVerifiedAt,
                        statusMessage = previousStatusMessage
                    )
                }
            }
            throw err
        }
        return prefs.channelConfig.first()
    }

    suspend fun logoutAndDisconnect() {
        val cfg = prefs.channelConfig.first()
        if (cfg.channelId.isNotBlank()) {
            purgeChannelCachesOnly(cfg.channelId)
        }
        mtprotoClient.logout()
        prefs.clearAccountAndChannel()
    }

    suspend fun verifyConnectedChannel(forceRefresh: Boolean = false): ChannelVerificationResult = withContext(Dispatchers.IO) {
        val cfg = prefs.channelConfig.first()
        if (!cfg.isSignedIn || mtprotoClient.decryptSecret(cfg.encryptedSession).isBlank()) {
            if (cfg.isSignedIn) {
                prefs.clearAccountAndChannel()
            }
            return@withContext ChannelVerificationResult(
                accessible = false,
                canPost = false,
                canDelete = false,
                reasonCode = "SESSION_EXPIRED",
                message = "Telegram session expired. Please sign in again."
            )
        }
        if (!cfg.hasBoundChannelId) {
            return@withContext ChannelVerificationResult(
                accessible = false,
                canPost = false,
                canDelete = false,
                reasonCode = "CHANNEL_UNAVAILABLE",
                message = cfg.statusMessage ?: "No Telegram channel connected."
            )
        }

        val now = System.currentTimeMillis()
        if (!forceRefresh &&
            cfg.connectionStatus == ChannelConnectionStatus.CONNECTED &&
            cfg.lastVerifiedAt > 0L &&
            (now - cfg.lastVerifiedAt) < 5_000L
        ) {
            return@withContext ChannelVerificationResult(
                accessible = true,
                canPost = true,
                canDelete = true,
                title = cfg.channelTitle,
                pts = cfg.lastPts
            )
        }

        mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)
        return@withContext try {
            val result = mtprotoClient.verifyChannelAccess(cfg.channelId, cfg.accessHash)
            when {
                !result.accessible -> {
                    val status = if (result.reasonCode == "CHANNEL_PERMISSION_DENIED") {
                        ChannelConnectionStatus.PERMISSION_DENIED
                    } else {
                        ChannelConnectionStatus.MISSING_OR_DELETED
                    }
                    val reason = result.message ?: "Connected Telegram channel is unavailable or was deleted."
                    handleChannelInvalidated(cfg.channelId, status, reason)
                    result
                }
                !result.canPost -> {
                    val reason = result.message ?: "Missing permission to post files in this Telegram channel."
                    handleChannelInvalidated(cfg.channelId, ChannelConnectionStatus.PERMISSION_DENIED, reason)
                    result
                }
                else -> {
                    prefs.updateChannelConfig { latest ->
                        if (!latest.isSignedIn || latest.channelId != cfg.channelId) latest
                        else latest.copy(
                            channelTitle = result.title.ifBlank { latest.channelTitle },
                            lastPts = if (result.pts > 0) result.pts else latest.lastPts,
                            connectionStatus = ChannelConnectionStatus.CONNECTED,
                            lastVerifiedAt = now,
                            statusMessage = null
                        )
                    }
                    dao.promoteWaitingChannelQueueToPending(now)
                    result
                }
            }
        } catch (err: MtprotoException) {
            when {
                err.code == "SESSION_EXPIRED" -> {
                    prefs.clearAccountAndChannel()
                    ChannelVerificationResult(
                        accessible = false,
                        canPost = false,
                        canDelete = false,
                        reasonCode = "SESSION_EXPIRED",
                        message = err.message
                    )
                }
                err.isChannelUnavailable || err.isChannelPermissionDenied -> {
                    val status = if (err.isChannelPermissionDenied) {
                        ChannelConnectionStatus.PERMISSION_DENIED
                    } else {
                        ChannelConnectionStatus.MISSING_OR_DELETED
                    }
                    handleChannelInvalidated(cfg.channelId, status, err.message)
                    ChannelVerificationResult(
                        accessible = false,
                        canPost = false,
                        canDelete = false,
                        reasonCode = err.code,
                        message = err.message
                    )
                }
                else -> {
                    prefs.updateChannelConfig { latest ->
                        if (!latest.hasBoundChannelId || latest.channelId != cfg.channelId) latest
                        else latest.copy(
                            connectionStatus = ChannelConnectionStatus.OFFLINE_UNVERIFIED,
                            statusMessage = "Offline — cached channel will verify when online."
                        )
                    }
                    ChannelVerificationResult(
                        accessible = true,
                        canPost = true,
                        canDelete = true,
                        title = cfg.channelTitle,
                        pts = cfg.lastPts,
                        reasonCode = err.code,
                        message = err.message
                    )
                }
            }
        } catch (err: CancellationException) {
            throw err
        } catch (err: Exception) {
            prefs.updateChannelConfig { latest ->
                if (!latest.hasBoundChannelId || latest.channelId != cfg.channelId) latest
                else latest.copy(
                    connectionStatus = ChannelConnectionStatus.OFFLINE_UNVERIFIED,
                    statusMessage = "Offline — cached channel will verify when online."
                )
            }
            ChannelVerificationResult(
                accessible = true,
                canPost = true,
                canDelete = true,
                title = cfg.channelTitle,
                pts = cfg.lastPts,
                reasonCode = "NETWORK_TIMEOUT",
                message = err.message
            )
        }
    }

    private suspend fun checkChannelReadinessForUpload(): ChannelReadinessState {
        val cfg = prefs.channelConfig.first()
        if (!cfg.isSignedIn || !cfg.hasBoundChannelId) {
            return ChannelReadinessState(
                ready = false,
                status = cfg.connectionStatus,
                message = cfg.statusMessage ?: "No Telegram channel connected."
            )
        }
        val verification = verifyConnectedChannel(forceRefresh = false)
        val latest = prefs.channelConfig.first()
        return when {
            latest.connectionStatus == ChannelConnectionStatus.MISSING_OR_DELETED ||
                latest.connectionStatus == ChannelConnectionStatus.PERMISSION_DENIED ||
                latest.connectionStatus == ChannelConnectionStatus.DISCONNECTED -> {
                ChannelReadinessState(
                    ready = false,
                    status = latest.connectionStatus,
                    message = verification.message ?: latest.statusMessage ?: "No Telegram channel connected."
                )
            }
            latest.connectionStatus == ChannelConnectionStatus.OFFLINE_UNVERIFIED -> {
                ChannelReadinessState(
                    ready = false,
                    status = ChannelConnectionStatus.OFFLINE_UNVERIFIED,
                    message = "Unable to reach Telegram — backup paused until online."
                )
            }
            !verification.accessible || !verification.canPost -> {
                ChannelReadinessState(
                    ready = false,
                    status = latest.connectionStatus,
                    message = verification.message ?: "Telegram channel access unavailable."
                )
            }
            else -> ChannelReadinessState(ready = true, status = ChannelConnectionStatus.CONNECTED)
        }
    }

    private suspend fun handleChannelInvalidated(
        channelId: String,
        status: ChannelConnectionStatus,
        reason: String
    ) {
        val now = System.currentTimeMillis()
        folderBackupCoordinator.requestCancelBackup()
        BackupWorkScheduler.cancelActiveBackup(context)
        BackupWorkScheduler.cancelManualUploads(context)
        runCatchingNonCancel { dao.moveActiveQueueToWaitingForChannel(reason, now) }
        if (channelId.isNotBlank()) {
            purgeChannelCachesOnly(channelId)
        }
        prefs.updateChannelConfig { latest ->
            if (!latest.isSignedIn) latest
            else latest.copy(
                channelId = "",
                accessHash = "",
                channelTitle = "",
                lastPts = 0,
                oldestSyncedMessageId = 0L,
                channelHistoryExhausted = false,
                connectionStatus = status,
                lastVerifiedAt = now,
                statusMessage = reason
            )
        }
        folderBackupCoordinator.refreshFolderCountsPublic()
    }

    private suspend fun purgeChannelCachesOnly(channelId: String) {
        if (channelId.isBlank()) return
        val files = dao.getFilesByChannel(channelId)
        val removedIds = mutableListOf<String>()
        for (file in files) {
            file.localCachePath?.let { path ->
                runCatchingNonCancel { File(path).delete() }
            }
            runCatchingNonCancel { File(thumbsDir, "${file.id}.jpg").delete() }
            removedIds += file.id
            attemptedThumbIds.remove(file.id)
        }
        if (removedIds.isNotEmpty()) {
            _thumbnailPaths.update { it - removedIds.toSet() }
        }
        dao.clearCachePathsForChannel(channelId, System.currentTimeMillis())
    }

    suspend fun syncChannelHistory(loadOlder: Boolean = false): String {
        val cfg = prefs.channelConfig.first()
        if (!cfg.isSignedIn) {
            throw IllegalStateException("Sign in with your phone number and connect a private channel first.")
        }
        if (mtprotoClient.decryptSecret(cfg.encryptedSession).isBlank()) {
            prefs.clearAccountAndChannel()
            throw MtprotoException(
                code = "SESSION_EXPIRED",
                message = "Telegram session expired. Please sign in again."
            )
        }
        if (!cfg.hasBoundChannelId) {
            throw IllegalStateException(cfg.statusMessage ?: "No Telegram channel connected. Connect or create a private channel first.")
        }

        val verification = verifyConnectedChannel(forceRefresh = !loadOlder)
        if (!verification.accessible || !verification.canPost) {
            throw IllegalStateException(
                verification.message ?: "Connected Telegram channel is unavailable. Please reconnect a valid channel."
            )
        }

        val activeCfg = prefs.channelConfig.first()
        if (!activeCfg.isConnected) {
            throw IllegalStateException(
                activeCfg.statusMessage ?: "Connected Telegram channel is unavailable."
            )
        }
        mtprotoClient.primeSessionCredentials(activeCfg.encryptedSession, activeCfg.apiId)

        var importedCount = 0
        var removedCount = 0
        val tombstones = dao.getTombstonesForChannel(activeCfg.channelId)
        val tombstonedFileIds = tombstones.filter { it.targetType == "file" }.map { it.targetId }.toHashSet()
        val tombstonedFolderIds = tombstones.filter { it.targetType == "folder" }.map { it.targetId }.toHashSet()
        val tombstonedMessageIds = tombstones.mapNotNull { it.telegramMessageId }.toHashSet()

        if (!loadOlder) {
            attemptedThumbIds.clear()
            val trackedFiles = dao.getActiveTrackedFilesForChannel(activeCfg.channelId)
            val trackedMessageIds = trackedFiles.mapNotNull { it.telegramMessageId }.distinct()
            val diff = try {
                mtprotoClient.fetchChannelStateAndDiff(
                    channelId = activeCfg.channelId,
                    accessHash = activeCfg.accessHash,
                    lastPts = activeCfg.lastPts,
                    trackedMessageIds = trackedMessageIds
                )
            } catch (err: MtprotoException) {
                when {
                    err.code == "SESSION_EXPIRED" -> prefs.clearAccountAndChannel()
                    err.isChannelUnavailable -> handleChannelInvalidated(
                        activeCfg.channelId,
                        ChannelConnectionStatus.MISSING_OR_DELETED,
                        err.message
                    )
                    err.isChannelPermissionDenied -> handleChannelInvalidated(
                        activeCfg.channelId,
                        ChannelConnectionStatus.PERMISSION_DENIED,
                        err.message
                    )
                }
                throw err
            }

            if (diff.deletedMessageIds.isNotEmpty()) {
                removedCount += removeLocalFilesByTelegramMessageIds(
                    channelId = activeCfg.channelId,
                    messageIds = diff.deletedMessageIds.toList()
                )
            }

            for (msg in diff.newMessages.sortedBy { it.messageId }) {
                if (applyRemoteChannelMessage(
                        channelId = activeCfg.channelId,
                        msg = msg,
                        tombstonedFileIds = tombstonedFileIds,
                        tombstonedFolderIds = tombstonedFolderIds,
                        tombstonedMessageIds = tombstonedMessageIds
                    )
                ) {
                    importedCount++
                }
            }

            if (diff.pts > 0) {
                prefs.updateChannelConfig { latest ->
                    if (latest.channelId != activeCfg.channelId) latest
                    else latest.copy(lastPts = diff.pts)
                }
            }
        }

        val offsetId = if (loadOlder) activeCfg.oldestSyncedMessageId else 0L
        val history = try {
            mtprotoClient.fetchChannelHistory(
                channelId = activeCfg.channelId,
                accessHash = activeCfg.accessHash,
                limit = 50,
                offsetId = offsetId
            )
        } catch (err: MtprotoException) {
            when {
                err.code == "SESSION_EXPIRED" -> prefs.clearAccountAndChannel()
                err.isChannelUnavailable -> handleChannelInvalidated(
                    activeCfg.channelId,
                    ChannelConnectionStatus.MISSING_OR_DELETED,
                    err.message
                )
                err.isChannelPermissionDenied -> handleChannelInvalidated(
                    activeCfg.channelId,
                    ChannelConnectionStatus.PERMISSION_DENIED,
                    err.message
                )
            }
            throw err
        }

        val sorted = history.messages.sortedBy { it.messageId }
        for (msg in sorted) {
            if (applyRemoteChannelMessage(
                    channelId = activeCfg.channelId,
                    msg = msg,
                    tombstonedFileIds = tombstonedFileIds,
                    tombstonedFolderIds = tombstonedFolderIds,
                    tombstonedMessageIds = tombstonedMessageIds
                )
            ) {
                importedCount++
            }
        }

        val resolvedTitle = history.title.ifBlank { activeCfg.channelTitle }
        val minMsgId = sorted.firstOrNull()?.messageId ?: history.oldestMessageId
        val nextOldest = when {
            minMsgId > 0L && activeCfg.oldestSyncedMessageId > 0L -> minOf(activeCfg.oldestSyncedMessageId, minMsgId)
            minMsgId > 0L -> minMsgId
            else -> activeCfg.oldestSyncedMessageId
        }
        val exhausted = if (loadOlder) {
            !history.hasMore || history.messages.isEmpty()
        } else {
            activeCfg.channelHistoryExhausted || !history.hasMore
        }

        val syncNow = System.currentTimeMillis()
        prefs.updateChannelConfig { latest ->
            if (!latest.isSignedIn || latest.channelId != activeCfg.channelId) latest
            else latest.copy(
                channelTitle = resolvedTitle,
                lastPts = if (history.pts > 0) history.pts else latest.lastPts,
                oldestSyncedMessageId = nextOldest,
                channelHistoryExhausted = exhausted,
                connectionStatus = ChannelConnectionStatus.CONNECTED,
                lastVerifiedAt = syncNow,
                statusMessage = null
            )
        }
        prefs.setLastSyncAt(syncNow)

        return when {
            loadOlder && importedCount > 0 -> "Loaded $importedCount older item(s) from $resolvedTitle"
            loadOlder -> "Reached oldest item in $resolvedTitle"
            removedCount > 0 && importedCount > 0 -> "Synced $importedCount new and removed $removedCount deleted item(s)"
            removedCount > 0 -> "Removed $removedCount item(s) deleted in Telegram"
            importedCount > 0 -> "Synced $importedCount new item(s) from $resolvedTitle"
            else -> "Verified sync with $resolvedTitle"
        }
    }

    private suspend fun removeLocalFilesByTelegramMessageIds(
        channelId: String,
        messageIds: List<Long>
    ): Int {
        if (messageIds.isEmpty()) return 0
        val matched = mutableListOf<VaultFileEntity>()
        messageIds.distinct().chunked(100).forEach { chunk ->
            matched += dao.getFilesByTelegramMessageIds(channelId, chunk)
        }
        val now = System.currentTimeMillis()
        val idsToDelete = mutableListOf<String>()
        for (file in matched) {
            file.localCachePath?.let { path ->
                runCatchingNonCancel { File(path).delete() }
            }
            runCatchingNonCancel { File(thumbsDir, "${file.id}.jpg").delete() }
            attemptedThumbIds.remove(file.id)
            idsToDelete += file.id
        }
        for (msgId in messageIds.distinct()) {
            val tomb = ChannelTombstoneEntity(
                tombstoneKey = "${channelId}:msg:$msgId",
                channelId = channelId,
                targetType = "message",
                targetId = msgId.toString(),
                telegramMessageId = msgId,
                deletedAt = now
            )
            dao.upsertTombstone(tomb)
        }
        if (idsToDelete.isNotEmpty()) {
            _thumbnailPaths.update { it - idsToDelete.toSet() }
            idsToDelete.chunked(200).forEach { chunk ->
                dao.hardDeleteFilesByIds(chunk)
            }
        }
        return idsToDelete.size
    }

    private suspend fun applyRemoteChannelMessage(
        channelId: String,
        msg: RemoteChannelMessage,
        tombstonedFileIds: MutableSet<String>,
        tombstonedFolderIds: MutableSet<String>,
        tombstonedMessageIds: MutableSet<Long>
    ): Boolean {
        if (msg.messageId in tombstonedMessageIds) return false
        var imported = false
        val trimmed = msg.caption.trim()
        if (trimmed.startsWith("{")) {
            val type = runCatchingNonCancel {
                json.parseToJsonElement(trimmed).jsonObject["type"]?.jsonPrimitive?.content
            }.getOrNull()

            when (type) {
                "folder" -> {
                    val payload = runCatchingNonCancel { json.decodeFromString<FolderCaptionPayload>(trimmed) }.getOrNull()
                    if (payload != null && payload.folderId != "root" && payload.folderId !in tombstonedFolderIds) {
                        val existing = dao.getFolderById(payload.folderId)
                        val updatedAt = parseEpochMillis(payload.updatedAt, msg.dateEpochMillis)
                        if (existing == null || updatedAt >= existing.updatedAt) {
                            dao.upsertFolder(
                                VaultFolderEntity(
                                    id = payload.folderId,
                                    name = payload.name,
                                    parentId = payload.parentId ?: "root",
                                    telegramMessageId = msg.messageId,
                                    createdAt = parseEpochMillis(payload.createdAt, msg.dateEpochMillis),
                                    updatedAt = updatedAt,
                                    telegramChannelId = channelId
                                )
                            )
                        }
                    }
                }
                "file" -> {
                    val payload = runCatchingNonCancel { json.decodeFromString<FileCaptionPayload>(trimmed) }.getOrNull()
                    if (payload != null && payload.fileId !in tombstonedFileIds) {
                        val normalizedMime = FileClassifier.effectiveMimeType(payload.mimeType, payload.fileName)
                        val resolvedCategory = FileClassifier.classify(normalizedMime, payload.fileName).name
                        val parsedCaptured = payload.capturedAt?.let { parseEpochMillis(it, 0L) } ?: 0L
                        val existing = dao.getFileById(payload.fileId)
                        if (existing == null) {
                            imported = true
                            dao.upsertFile(
                                VaultFileEntity(
                                    id = payload.fileId,
                                    folderId = payload.folderId.ifBlank { "root" },
                                    fileName = payload.fileName,
                                    mimeType = normalizedMime,
                                    category = resolvedCategory,
                                    fileSize = payload.fileSize,
                                    telegramMessageId = msg.messageId,
                                    telegramFileId = msg.telegramFileId,
                                    telegramChannelId = channelId,
                                    checksum = payload.checksum,
                                    localCachePath = null,
                                    uploadedAt = parseEpochMillis(payload.uploadedAt, msg.dateEpochMillis),
                                    updatedAt = msg.dateEpochMillis,
                                    temporaryHold = payload.temporaryHold,
                                    cacheControl = payload.cacheControl,
                                    customMetadataJson = json.encodeToString(payload.customMetadata),
                                    capturedAt = parsedCaptured
                                )
                            )
                        } else if (existing.deletedAt == null) {
                            val updatedAt = parseEpochMillis(payload.uploadedAt, msg.dateEpochMillis)
                            val resolvedCaptured = if (existing.capturedAt > 0L) existing.capturedAt else parsedCaptured
                            if (existing.telegramMessageId == null ||
                                existing.fileName != payload.fileName ||
                                existing.folderId != payload.folderId.ifBlank { "root" } ||
                                existing.category != resolvedCategory ||
                                existing.capturedAt != resolvedCaptured
                            ) {
                                dao.upsertFile(
                                    existing.copy(
                                        folderId = payload.folderId.ifBlank { existing.folderId },
                                        fileName = payload.fileName,
                                        mimeType = normalizedMime,
                                        category = resolvedCategory,
                                        telegramMessageId = existing.telegramMessageId ?: msg.messageId,
                                        telegramChannelId = channelId,
                                        telegramFileId = msg.telegramFileId ?: existing.telegramFileId,
                                        updatedAt = maxOf(existing.updatedAt, updatedAt),
                                        capturedAt = resolvedCaptured
                                    )
                                )
                            }
                        }
                    }
                }
                "object_meta" -> {
                    val payload = runCatchingNonCancel { json.decodeFromString<ObjectMetaCaptionPayload>(trimmed) }.getOrNull()
                    if (payload != null && payload.fileId !in tombstonedFileIds) {
                        val existing = dao.getFileById(payload.fileId)
                        val updatedAt = parseEpochMillis(payload.updatedAt, msg.dateEpochMillis)
                        if (existing != null && updatedAt >= existing.updatedAt) {
                            val nextMime = payload.mimeType ?: existing.mimeType
                            dao.upsertFile(
                                existing.copy(
                                    mimeType = nextMime,
                                    category = FileClassifier.classify(nextMime, existing.fileName).name,
                                    cacheControl = payload.cacheControl ?: existing.cacheControl,
                                    temporaryHold = payload.temporaryHold ?: existing.temporaryHold,
                                    customMetadataJson = payload.customMetadata?.let { json.encodeToString(it) }
                                        ?: existing.customMetadataJson,
                                    updatedAt = updatedAt
                                )
                            )
                        }
                    }
                }
                "tombstone" -> {
                    val payload = runCatchingNonCancel { json.decodeFromString<TombstoneCaptionPayload>(trimmed) }.getOrNull()
                    if (payload != null) {
                        val deletedAt = parseEpochMillis(payload.deletedAt, msg.dateEpochMillis)
                        dao.upsertTombstone(
                            ChannelTombstoneEntity(
                                tombstoneKey = "${channelId}:${payload.targetType}:${payload.targetId}",
                                channelId = channelId,
                                targetType = payload.targetType,
                                targetId = payload.targetId,
                                deletedAt = deletedAt
                            )
                        )
                        if (payload.targetType == "folder") {
                            tombstonedFolderIds += payload.targetId
                            dao.softDeleteFolder(payload.targetId, deletedAt)
                        } else if (payload.targetType == "file") {
                            tombstonedFileIds += payload.targetId
                            dao.softDeleteFile(payload.targetId, deletedAt)
                        }
                    }
                }
                "restore" -> {
                    val payload = runCatchingNonCancel { json.decodeFromString<RestoreCaptionPayload>(trimmed) }.getOrNull()
                    if (payload != null && payload.targetType == "file") {
                        val existingTombstone = tombstonesForTarget(channelId, "file", payload.targetId)
                        val restoredAt = parseEpochMillis(payload.restoredAt, msg.dateEpochMillis)
                        if (existingTombstone == null || restoredAt >= existingTombstone.deletedAt) {
                            tombstonedFileIds.remove(payload.targetId)
                            dao.deleteTombstoneByTarget(channelId, "file", payload.targetId)
                            dao.restoreFile(payload.targetId, restoredAt)
                        }
                    }
                }
            }
        } else if (msg.hasDocument || msg.hasPhoto) {
            val deterministicId = "tg_${channelId}_${msg.messageId}"
            if (deterministicId !in tombstonedFileIds && dao.getFileById(deterministicId) == null) {
                val fileName = msg.documentFileName?.takeIf { it.isNotBlank() }
                    ?: if (msg.hasPhoto) "photo_${msg.messageId}.jpg" else "file_${msg.messageId}"
                val mime = FileClassifier.effectiveMimeType(msg.documentMimeType, fileName)
                    .let { if (it == "application/octet-stream" && msg.hasPhoto) "image/jpeg" else it }
                val category = FileClassifier.classify(mime, fileName).name
                imported = true
                dao.upsertFile(
                    VaultFileEntity(
                        id = deterministicId,
                        folderId = "root",
                        fileName = fileName,
                        mimeType = mime,
                        category = category,
                        fileSize = msg.documentSize,
                        telegramMessageId = msg.messageId,
                        telegramFileId = msg.telegramFileId,
                        telegramChannelId = channelId,
                        checksum = "tgmsg-${msg.messageId}",
                        localCachePath = null,
                        uploadedAt = msg.dateEpochMillis,
                        updatedAt = msg.dateEpochMillis,
                        capturedAt = 0L
                    )
                )
            }
        }
        return imported
    }

    private suspend fun tombstonesForTarget(
        channelId: String,
        targetType: String,
        targetId: String
    ): ChannelTombstoneEntity? {
        return dao.getTombstonesForChannel(channelId)
            .firstOrNull { it.targetType == targetType && it.targetId == targetId }
    }

    suspend fun loadFilesPage(
        folderIds: List<String>? = null,
        includeSubfolders: Boolean = false,
        category: MediaCategory = MediaCategory.ALL,
        searchQuery: String = "",
        sortOption: SortOption = SortOption.NEWEST,
        dateSource: DateGroupingSource? = null,
        cursor: VaultFileCursor? = null,
        pageSize: Int = VaultQueryBuilder.DEFAULT_PAGE_SIZE
    ): Pair<List<VaultFileEntity>, Boolean> = withContext(Dispatchers.IO) {
        val cfg = prefs.channelConfig.first()
        val activeChannelId = if (cfg.isConnected) cfg.channelId else ""
        if (activeChannelId.isBlank()) {
            return@withContext emptyList<VaultFileEntity>() to false
        }
        val resolvedDateSource = dateSource ?: prefs.dateGroupingSource.first()
        val allFolders by lazy(LazyThreadSafetyMode.NONE) {
            emptyList<VaultFolderEntity>()
        }
        val needsFolders = (folderIds != null && includeSubfolders) || searchQuery.isNotBlank()
        val activeFolders = if (needsFolders) dao.getAllActiveFolders(activeChannelId) else allFolders

        val expandedFolderIds = if (folderIds != null && includeSubfolders) {
            expandFolderSubtreeIds(folderIds, activeFolders)
        } else {
            folderIds
        }

        val matchingFolderIds = if (searchQuery.isNotBlank()) {
            val trimmed = searchQuery.trim()
            activeFolders
                .filter { it.id != "root" && it.name.contains(trimmed, ignoreCase = true) }
                .map { it.id }
        } else {
            emptyList()
        }
        val query = VaultQueryBuilder.buildPagedFilesQuery(
            activeChannelId = activeChannelId,
            folderIds = expandedFolderIds,
            category = category,
            searchQuery = searchQuery,
            matchingFolderIds = matchingFolderIds,
            sortOption = sortOption,
            dateSource = resolvedDateSource,
            cursor = cursor,
            limit = pageSize + 1
        )
        val rows = dao.getPagedFiles(query)
        val hasMore = rows.size > pageSize
        val page = if (hasMore) rows.take(pageSize) else rows
        page to hasMore
    }

    suspend fun loadGalleryImages(
        folderId: String? = null,
        folderIds: List<String>? = folderId?.let { listOf(it) },
        includeSubfolders: Boolean = false,
        searchQuery: String = "",
        sortOption: SortOption = SortOption.NEWEST,
        dateSource: DateGroupingSource? = null,
        limit: Int = 2000
    ): List<VaultFileEntity> {
        val (items, _) = loadFilesPage(
            folderIds = folderIds,
            includeSubfolders = includeSubfolders,
            category = MediaCategory.IMAGE,
            searchQuery = searchQuery,
            sortOption = sortOption,
            dateSource = dateSource,
            cursor = null,
            pageSize = limit
        )
        return items
    }

    private fun expandFolderSubtreeIds(
        rootIds: List<String>,
        allFolders: List<VaultFolderEntity>
    ): List<String> {
        if (rootIds.isEmpty()) return emptyList()
        val childrenByParent = allFolders.groupBy { it.parentId }
        val result = linkedSetOf<String>()
        val queue = ArrayDeque<String>()
        rootIds.forEach { id ->
            if (result.add(id)) queue.addLast(id)
        }
        while (queue.isNotEmpty()) {
            val current = queue.removeFirst()
            childrenByParent[current].orEmpty().forEach { child ->
                if (result.add(child.id)) {
                    queue.addLast(child.id)
                }
            }
        }
        return result.toList()
    }

    suspend fun loadTransfersPage(
        statusFilter: TransferStatus? = null,
        searchQuery: String = "",
        sortOption: SortOption = SortOption.NEWEST,
        cursor: TransferCursor? = null,
        pageSize: Int = VaultQueryBuilder.DEFAULT_PAGE_SIZE
    ): Pair<List<TransferJobEntity>, Boolean> = withContext(Dispatchers.IO) {
        val query = VaultQueryBuilder.buildPagedTransfersQuery(
            statusFilter = statusFilter,
            searchQuery = searchQuery,
            sortOption = sortOption,
            cursor = cursor,
            limit = pageSize + 1
        )
        val rows = dao.getPagedTransfers(query)
        val hasMore = rows.size > pageSize
        val page = if (hasMore) rows.take(pageSize) else rows
        page to hasMore
    }

    suspend fun loadScannedFilesPage(
        folderUriString: String,
        allowedCategories: Set<MediaCategory>?,
        categoryFilter: MediaCategory,
        searchQuery: String,
        sortOption: SortOption,
        cursor: ScannedFileCursor?,
        pageSize: Int = VaultQueryBuilder.DEFAULT_PAGE_SIZE
    ): Pair<List<ScannedPhoneFileEntity>, Boolean> = folderBackupCoordinator.loadScannedFilesPage(
        folderUriString = folderUriString,
        allowedCategories = allowedCategories,
        categoryFilter = categoryFilter,
        searchQuery = searchQuery,
        sortOption = sortOption,
        cursor = cursor,
        pageSize = pageSize
    )

    suspend fun createFolder(name: String, parentId: String = "root"): VaultFolderEntity {
        val clean = name.trim()
        require(clean.isNotEmpty()) { "Folder name cannot be empty." }

        val cfg = prefs.channelConfig.first()
        val activeChannelId = if (cfg.isConnected) cfg.channelId else ""
        val existing = dao.findChildFolderByName(parentId, clean, activeChannelId)
        if (existing != null) return existing

        val now = System.currentTimeMillis()
        val id = "fld_${UUID.randomUUID().toString().take(8)}"
        var msgId: Long? = null

        if (cfg.isConnected) {
            val payload = FolderCaptionPayload(
                folderId = id,
                name = clean,
                parentId = parentId,
                createdAt = Instant.ofEpochMilli(now).toString(),
                updatedAt = Instant.ofEpochMilli(now).toString()
            )
            msgId = runCatchingNonCancel {
                mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)
                mtprotoClient.publishMetadataMessage(cfg.channelId, cfg.accessHash, json.encodeToString(payload))
            }.getOrNull()
        }

        val entity = VaultFolderEntity(
            id = id,
            name = clean,
            parentId = parentId,
            telegramMessageId = msgId,
            createdAt = now,
            updatedAt = now,
            telegramChannelId = activeChannelId
        )
        dao.upsertFolder(entity)
        return entity
    }

    suspend fun renameFolder(folderId: String, newName: String) {
        val clean = newName.trim()
        if (clean.isEmpty() || folderId == "root") return
        val now = System.currentTimeMillis()
        dao.renameFolder(folderId, clean, now)
        val folder = dao.getFolderById(folderId) ?: return
        val cfg = prefs.channelConfig.first()
        if (cfg.isConnected) {
            val payload = FolderCaptionPayload(
                folderId = folder.id,
                name = clean,
                parentId = folder.parentId,
                createdAt = Instant.ofEpochMilli(folder.createdAt).toString(),
                updatedAt = Instant.ofEpochMilli(now).toString()
            )
            runCatchingNonCancel {
                mtprotoClient.publishMetadataMessage(cfg.channelId, cfg.accessHash, json.encodeToString(payload))
            }
        }
    }

    suspend fun deleteFolder(folderId: String) {
        if (folderId == "root") return
        val now = System.currentTimeMillis()
        dao.softDeleteFolder(folderId, now)
        val cfg = prefs.channelConfig.first()
        if (cfg.channelId.isNotBlank()) {
            dao.upsertTombstone(
                ChannelTombstoneEntity(
                    tombstoneKey = "${cfg.channelId}:folder:$folderId",
                    channelId = cfg.channelId,
                    targetType = "folder",
                    targetId = folderId,
                    deletedAt = now
                )
            )
        }
        if (cfg.isConnected) {
            val tombstone = TombstoneCaptionPayload(
                targetType = "folder",
                targetId = folderId,
                deletedAt = Instant.ofEpochMilli(now).toString()
            )
            runCatchingNonCancel {
                mtprotoClient.publishMetadataMessage(cfg.channelId, cfg.accessHash, json.encodeToString(tombstone))
            }
        }
    }

    suspend fun enqueueManualUploads(uris: List<Uri>, folderId: String = "root") = withContext(Dispatchers.IO) {
        if (uris.isEmpty()) return@withContext
        manualCancelRequested.set(false)
        val now = System.currentTimeMillis()
        val batchId = "batch_${UUID.randomUUID().toString().take(8)}"
        val resolver = context.contentResolver
        val batchStates = mutableListOf<UploadBatchItemState>()

        for (uri in uris) {
            val docFile = DocumentFile.fromSingleUri(context, uri)
            val fileName = resolveDisplayName(uri, docFile?.name)
            val rawMime = docFile?.type ?: resolver.getType(uri)
            val mimeType = FileClassifier.effectiveMimeType(rawMime, fileName)
            val estimatedSize = docFile?.length()?.coerceAtLeast(0L) ?: 0L
            val fileId = "fil_${UUID.randomUUID().toString().take(8)}"
            val transferId = "tx_${UUID.randomUUID().toString().take(8)}"

            val queued = QueuedManualUpload(
                transferId = transferId,
                fileId = fileId,
                uri = uri,
                folderId = folderId,
                fileName = fileName,
                mimeType = mimeType,
                fileSize = estimatedSize,
                batchId = batchId
            )
            queuedManualUploads[transferId] = queued
            dao.upsertTransfer(
                TransferJobEntity(
                    id = transferId,
                    fileId = fileId,
                    fileName = fileName,
                    mimeType = mimeType,
                    fileSize = estimatedSize,
                    folderId = folderId,
                    progress = 0f,
                    status = TransferStatus.QUEUED,
                    batchId = batchId,
                    createdAt = now,
                    updatedAt = now
                )
            )
            batchStates += UploadBatchItemState(
                itemId = transferId,
                fileName = fileName,
                mimeType = mimeType,
                fileSize = estimatedSize,
                progress = 0f,
                status = BackupItemStatus.PENDING
            )
        }

        val folderName = dao.getFolderById(folderId)?.name?.takeIf { folderId != "root" }
        uploadCoordinator.appendOrStartManualBatch(
            batchId = batchId,
            folderName = folderName,
            items = batchStates,
            notify = true
        )
        BackupWorkScheduler.enqueueManualUploads(context)
    }

    suspend fun hasPendingManualUploads(): Boolean = withContext(Dispatchers.IO) {
        if (queuedManualUploads.isNotEmpty()) return@withContext true
        dao.getAllTransfers().any {
            it.status == TransferStatus.QUEUED || it.status == TransferStatus.ACTIVE
        }
    }

    suspend fun processPendingManualUploads(
        onSummary: suspend (UploadBatchSummary) -> Unit = {}
    ) = withContext(Dispatchers.IO) {
        val pendingIds = queuedManualUploads.keys.toList()
        if (pendingIds.isEmpty()) {
            // Reconcile orphaned QUEUED/ACTIVE transfers if the process died before completion.
            val orphaned = dao.getAllTransfers().filter {
                it.status == TransferStatus.QUEUED || it.status == TransferStatus.ACTIVE
            }
            val now = System.currentTimeMillis()
            orphaned.forEach { tx ->
                dao.upsertTransfer(
                    tx.copy(
                        status = TransferStatus.FAILED,
                        errorMessage = "Upload interrupted before completion. Re-select file to retry.",
                        updatedAt = now
                    )
                )
            }
            return@withContext
        }

        for (transferId in pendingIds) {
            if (manualCancelRequested.get()) break
            val item = queuedManualUploads.remove(transferId) ?: continue
            uploadCoordinator.updateItemProgress(item.transferId, 0.05f, BackupItemStatus.UPLOADING)
            onSummary(uploadCoordinator.uploadBatchSummaryFlow.value)
            try {
                importAndUploadUri(
                    uri = item.uri,
                    folderId = item.folderId,
                    transferIdOverride = item.transferId,
                    fileIdHint = item.fileId,
                    requireRemoteUpload = false
                )
                failedManualUploads.remove(item.transferId)
                uploadCoordinator.markItemCompleted(item.transferId, isUpdate = false)
            } catch (err: Exception) {
                if (err is CancellationException || manualCancelRequested.get()) {
                    throw err
                }
                failedManualUploads[item.transferId] = item
                uploadCoordinator.markItemFailed(
                    itemId = item.transferId,
                    reason = err.message ?: "Upload failed"
                )
            }
            onSummary(uploadCoordinator.uploadBatchSummaryFlow.value)
        }

        val summary = uploadCoordinator.uploadBatchSummaryFlow.value
        val pauseNote = when {
            manualCancelRequested.get() -> "Cancelled by user"
            summary.failedCount > 0 && summary.completedCount == 0 -> summary.items.firstOrNull { it.errorReason != null }?.errorReason
            else -> null
        }
        uploadCoordinator.finishBatch(pausedReason = pauseNote, notify = true)
    }

    suspend fun retryAllFailedUploads() = withContext(Dispatchers.IO) {
        manualCancelRequested.set(false)
        val failedItems = failedManualUploads.values.toList()
        if (failedItems.isNotEmpty()) {
            val now = System.currentTimeMillis()
            val batchId = "retry_${UUID.randomUUID().toString().take(8)}"
            val states = mutableListOf<UploadBatchItemState>()
            for (item in failedItems) {
                failedManualUploads.remove(item.transferId)
                queuedManualUploads[item.transferId] = item.copy(batchId = batchId)
                dao.upsertTransfer(
                    TransferJobEntity(
                        id = item.transferId,
                        fileId = item.fileId,
                        fileName = item.fileName,
                        mimeType = item.mimeType,
                        fileSize = item.fileSize,
                        folderId = item.folderId,
                        progress = 0f,
                        status = TransferStatus.QUEUED,
                        batchId = batchId,
                        createdAt = now,
                        updatedAt = now
                    )
                )
                states += UploadBatchItemState(
                    itemId = item.transferId,
                    fileName = item.fileName,
                    mimeType = item.mimeType,
                    fileSize = item.fileSize,
                    progress = 0f,
                    status = BackupItemStatus.PENDING
                )
            }
            uploadCoordinator.appendOrStartManualBatch(
                batchId = batchId,
                folderName = null,
                items = states,
                notify = true
            )
            BackupWorkScheduler.enqueueManualUploads(context)
        } else {
            folderBackupCoordinator.retryFailedBackupItems()
        }
    }

    suspend fun cancelAllActiveManualUploads() = withContext(Dispatchers.IO) {
        manualCancelRequested.set(true)
        val activeQueued = queuedManualUploads.values.toList()
        queuedManualUploads.clear()
        val now = System.currentTimeMillis()
        activeQueued.forEach { item ->
            runCatchingNonCancel { mtprotoClient.cancelUploadByFileId(item.fileId) }
        }
        val dbTransfers = dao.getAllTransfers()
        dbTransfers.filter {
            it.status == TransferStatus.QUEUED || it.status == TransferStatus.ACTIVE
        }.forEach { tx ->
            runCatchingNonCancel { mtprotoClient.cancelUploadByFileId(tx.fileId) }
            dao.upsertTransfer(
                tx.copy(
                    status = TransferStatus.CANCELLED,
                    errorMessage = "Cancelled by user",
                    updatedAt = now
                )
            )
        }
        uploadCoordinator.clearBatch(notify = true)
    }

    suspend fun importAndUploadUri(
        uri: Uri,
        folderId: String = "root",
        transferIdOverride: String? = null,
        fileIdHint: String? = null,
        requireRemoteUpload: Boolean = false
    ): VaultFileEntity = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        val docFile = DocumentFile.fromSingleUri(context, uri)
        val fileName = resolveDisplayName(uri, docFile?.name)
        val rawMime = docFile?.type ?: resolver.getType(uri)
        val mimeType = FileClassifier.effectiveMimeType(rawMime, fileName)
        val category = FileClassifier.classify(mimeType, fileName)

        val now = System.currentTimeMillis()
        val fileId = fileIdHint?.takeIf { it.isNotBlank() } ?: "fil_${UUID.randomUUID().toString().take(8)}"
        val transferId = transferIdOverride?.takeIf { it.isNotBlank() } ?: "tx_${UUID.randomUUID().toString().take(8)}"
        val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val cachedFile = File(cacheDir, "${fileId}_$safeName")

        try {
            resolver.openInputStream(uri)?.use { input ->
                FileOutputStream(cachedFile).use { output ->
                    input.copyTo(output, bufferSize = 64 * 1024)
                }
            } ?: throw IllegalStateException("Selected file ($fileName) is no longer accessible.")
        } catch (err: Exception) {
            runCatchingNonCancel { cachedFile.delete() }
            if (err is CancellationException) throw err
            throw IllegalStateException(
                err.message ?: "Unable to read selected file ($fileName)."
            )
        }

        val fileSize = cachedFile.length()
        if (fileSize <= 0L) {
            runCatchingNonCancel { cachedFile.delete() }
            throw IllegalStateException("Empty or 0-byte files ($fileName) cannot be uploaded to Telegram.")
        }

        val sourceModifiedAt = MediaCaptureDateExtractor.resolveSourceLastModified(context, uri)
        val capturedAt = MediaCaptureDateExtractor.extractCaptureTimestamp(
            context = context,
            sourceFile = cachedFile,
            sourceUri = uri,
            mimeType = mimeType,
            fileName = fileName,
            fallbackModifiedAt = sourceModifiedAt
        )

        val cfg = prefs.channelConfig.first()
        if (!cfg.isConnected) {
            runCatchingNonCancel { cachedFile.delete() }
            if (requireRemoteUpload) {
                throw WaitingForChannelException(
                    cfg.statusMessage ?: "No Telegram channel connected. Connect or create a private channel first."
                )
            }
            throw IllegalStateException(
                cfg.statusMessage ?: "No Telegram channel connected. Connect or create a private channel first."
            )
        }

        dao.upsertTransfer(
            TransferJobEntity(
                id = transferId,
                fileId = fileId,
                fileName = fileName,
                mimeType = mimeType,
                fileSize = fileSize,
                folderId = folderId,
                progress = 0.05f,
                status = TransferStatus.ACTIVE,
                createdAt = now,
                updatedAt = now
            )
        )

        try {
            val checksum = VaultFormatters.sha256Hex(cachedFile)
            val (thumbBase64, mediaW, mediaH) = generateAndSaveUploadThumbnail(
                sourceFile = cachedFile,
                fileId = fileId,
                mimeType = mimeType,
                fileName = fileName
            )
            var msgId: Long? = null
            var tgFileId: String? = null

            if (cfg.isConnected) {
                if (mtprotoClient.decryptSecret(cfg.encryptedSession).isBlank()) {
                    prefs.clearAccountAndChannel()
                    throw MtprotoException(
                        code = "SESSION_EXPIRED",
                        message = "Telegram session expired. Please sign in again."
                    )
                }
                mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)

                val payload = FileCaptionPayload(
                    fileId = fileId,
                    fileName = fileName,
                    folderId = folderId,
                    mimeType = mimeType,
                    fileSize = fileSize,
                    checksum = checksum,
                    uploadedAt = Instant.ofEpochMilli(now).toString(),
                    capturedAt = capturedAt.takeIf { it > 0L }?.let { Instant.ofEpochMilli(it).toString() }
                )
                val uploadRes = try {
                    mtprotoClient.uploadFile(
                        channelId = cfg.channelId,
                        accessHash = cfg.accessHash,
                        file = cachedFile,
                        fileId = fileId,
                        fileName = fileName,
                        mimeType = mimeType,
                        caption = json.encodeToString(payload),
                        thumbBase64 = thumbBase64,
                        mediaWidth = mediaW,
                        mediaHeight = mediaH,
                        onProgress = { progress ->
                            if (transferIdOverride != null) {
                                uploadCoordinator.updateItemProgress(transferId, progress, BackupItemStatus.UPLOADING)
                            }
                            dao.upsertTransfer(
                                TransferJobEntity(
                                    id = transferId,
                                    fileId = fileId,
                                    fileName = fileName,
                                    mimeType = mimeType,
                                    fileSize = fileSize,
                                    folderId = folderId,
                                    progress = progress,
                                    status = TransferStatus.ACTIVE,
                                    createdAt = now,
                                    updatedAt = System.currentTimeMillis()
                                )
                            )
                        }
                    )
                } catch (err: MtprotoException) {
                    if (err.isChannelUnavailable) {
                        handleChannelInvalidated(
                            cfg.channelId,
                            ChannelConnectionStatus.MISSING_OR_DELETED,
                            err.message
                        )
                        if (requireRemoteUpload) {
                            throw WaitingForChannelException(err.message)
                        }
                    } else if (err.isChannelPermissionDenied) {
                        handleChannelInvalidated(
                            cfg.channelId,
                            ChannelConnectionStatus.PERMISSION_DENIED,
                            err.message
                        )
                        if (requireRemoteUpload) {
                            throw WaitingForChannelException(err.message)
                        }
                    }
                    throw err
                }
                if (uploadRes.messageId <= 0L) {
                    throw IllegalStateException("Telegram did not return a confirmed message ID for $fileName.")
                }
                msgId = uploadRes.messageId
                tgFileId = uploadRes.telegramFileId
            }

            val entity = VaultFileEntity(
                id = fileId,
                folderId = folderId,
                fileName = fileName,
                mimeType = mimeType,
                category = category.name,
                fileSize = fileSize,
                telegramMessageId = msgId,
                telegramFileId = tgFileId,
                telegramChannelId = cfg.channelId,
                checksum = checksum,
                localCachePath = cachedFile.absolutePath,
                uploadedAt = now,
                updatedAt = System.currentTimeMillis(),
                sourceModifiedAt = sourceModifiedAt,
                capturedAt = capturedAt
            )
            dao.upsertFile(entity)

            dao.upsertTransfer(
                TransferJobEntity(
                    id = transferId,
                    fileId = fileId,
                    fileName = fileName,
                    mimeType = mimeType,
                    fileSize = fileSize,
                    folderId = folderId,
                    progress = 1f,
                    status = TransferStatus.COMPLETED,
                    createdAt = now,
                    updatedAt = System.currentTimeMillis()
                )
            )
            entity
        } catch (err: Exception) {
            dao.upsertTransfer(
                TransferJobEntity(
                    id = transferId,
                    fileId = fileId,
                    fileName = fileName,
                    mimeType = mimeType,
                    fileSize = fileSize,
                    folderId = folderId,
                    progress = 0f,
                    status = if (err is CancellationException) TransferStatus.CANCELLED else TransferStatus.FAILED,
                    errorMessage = err.message ?: "Upload failed",
                    createdAt = now,
                    updatedAt = System.currentTimeMillis()
                )
            )
            throw err
        }
    }

    suspend fun ensureFileDownloadedLocally(fileId: String): File = withContext(Dispatchers.IO) {
        val file = dao.getFileById(fileId)
            ?: throw IllegalStateException("File record not found.")

        val existingPath = file.localCachePath
        if (!existingPath.isNullOrBlank()) {
            val local = File(existingPath)
            if (local.exists() && local.length() > 0) return@withContext local
        }

        inFlightDownloads[fileId]?.let { existingJob ->
            return@withContext existingJob.await()
        }

        coroutineScope {
            val job = async(Dispatchers.IO) {
                val cfg = prefs.channelConfig.first()
                val msgId = file.telegramMessageId
                if (!cfg.isConnected || msgId == null || msgId <= 0L) {
                    throw IllegalStateException("Sign in and bind your private Telegram channel to download remote files.")
                }

                if (mtprotoClient.decryptSecret(cfg.encryptedSession).isBlank()) {
                    prefs.clearAccountAndChannel()
                    throw MtprotoException(
                        code = "SESSION_EXPIRED",
                        message = "Telegram session expired. Please sign in again."
                    )
                }
                mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)

                val safeName = file.fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                val dest = File(cacheDir, "${file.id}_$safeName")
                mtprotoClient.downloadMessageToFile(
                    channelId = cfg.channelId,
                    accessHash = cfg.accessHash,
                    messageId = msgId,
                    destFile = dest
                )
                dao.updateLocalCachePath(file.id, dest.absolutePath, System.currentTimeMillis())
                generateAndSaveUploadThumbnail(dest, file.id, file.mimeType, file.fileName)
                dest
            }
            val winner = inFlightDownloads.putIfAbsent(fileId, job) ?: job
            if (winner !== job) {
                job.cancel()
            }
            try {
                winner.await()
            } finally {
                if (winner === job) {
                    inFlightDownloads.remove(fileId, job)
                }
            }
        }
    }

    suspend fun getLocalFileForAction(fileId: String): Pair<VaultFileEntity, File> = withContext(Dispatchers.IO) {
        val file = dao.getFileById(fileId)
            ?: throw IllegalStateException("File record not found.")
        val local = ensureFileDownloadedLocally(fileId)
        file to local
    }

    suspend fun saveFileToDownloads(fileId: String): String = withContext(Dispatchers.IO) {
        val file = dao.getFileById(fileId)
            ?: throw IllegalStateException("File record not found.")
        val source = ensureFileDownloadedLocally(fileId)
        val displayName = file.fileName.ifBlank { source.name }
        val mime = file.mimeType.ifBlank { "application/octet-stream" }
        val result = DeviceExportHelper.saveFileToDevice(
            context = context,
            sourceFile = source,
            displayName = displayName,
            mimeType = mime
        )
        "Saved $displayName to ${result.savedLocationLabel}"
    }

    suspend fun prefetchThumbnails(targetFiles: List<VaultFileEntity>? = null) = withContext(Dispatchers.IO) {
        val cfg = prefs.channelConfig.first()
        if (!cfg.isConnected) return@withContext

        val sourceList = targetFiles ?: loadFilesPage(pageSize = 50).first
        val existingMap = _thumbnailPaths.value
        val candidates = sourceList.filter { file ->
            val category = FileClassifier.classify(file.mimeType, file.fileName)
            val isPreviewEligible = category == MediaCategory.IMAGE ||
                category == MediaCategory.VIDEO ||
                category == MediaCategory.PDF ||
                category == MediaCategory.DOCUMENT
            val msgId = file.telegramMessageId
            if (!isPreviewEligible || msgId == null || msgId <= 0L) return@filter false

            val cachedThumbPath = existingMap[file.id]
            if (!cachedThumbPath.isNullOrBlank() && File(cachedThumbPath).exists()) return@filter false

            val localFull = file.localCachePath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0L }
            if (localFull != null && (category == MediaCategory.IMAGE || category == MediaCategory.VIDEO)) {
                generateAndSaveUploadThumbnail(localFull, file.id, file.mimeType, file.fileName)
                return@filter false
            }

            !inFlightThumbIds.contains(file.id) && !attemptedThumbIds.contains(file.id)
        }.take(50)

        if (candidates.isEmpty()) return@withContext

        candidates.forEach { inFlightThumbIds.add(it.id) }
        try {
            runCatchingNonCancel {
                mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)
                val byMsgId = candidates.mapNotNull { f -> f.telegramMessageId?.let { id -> id to f } }.toMap()
                val fetched = mtprotoClient.batchFetchThumbnails(
                    channelId = cfg.channelId,
                    accessHash = cfg.accessHash,
                    messageIds = byMsgId.keys.toList()
                )
                if (fetched.isNotEmpty()) {
                    val additions = mutableMapOf<String, String>()
                    for ((msgId, bytes) in fetched) {
                        val entity = byMsgId[msgId] ?: continue
                        val thumbFile = File(thumbsDir, "${entity.id}.jpg")
                        FileOutputStream(thumbFile).use { it.write(bytes) }
                        additions[entity.id] = thumbFile.absolutePath
                    }
                    if (additions.isNotEmpty()) {
                        _thumbnailPaths.update { it + additions }
                    }
                }
            }.onSuccess {
                candidates.forEach { attemptedThumbIds.add(it.id) }
            }
        } finally {
            candidates.forEach { inFlightThumbIds.remove(it.id) }
        }
    }

    private fun generateAndSaveUploadThumbnail(
        sourceFile: File,
        fileId: String,
        mimeType: String,
        fileName: String
    ): Triple<String?, Int, Int> {
        val category = FileClassifier.classify(mimeType, fileName)
        if (category != MediaCategory.IMAGE && category != MediaCategory.VIDEO) {
            return Triple(null, 0, 0)
        }
        return runCatchingNonCancel {
            var origWidth = 0
            var origHeight = 0
            val rawBitmap: Bitmap? = if (category == MediaCategory.IMAGE) {
                val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(sourceFile.absolutePath, boundsOpts)
                origWidth = boundsOpts.outWidth.coerceAtLeast(0)
                origHeight = boundsOpts.outHeight.coerceAtLeast(0)
                val maxDim = maxOf(origWidth, origHeight)
                var sample = 1
                while (maxDim / sample > 640) sample *= 2
                BitmapFactory.decodeFile(
                    sourceFile.absolutePath,
                    BitmapFactory.Options().apply { inSampleSize = sample }
                )
            } else {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(sourceFile.absolutePath)
                    origWidth = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                    origHeight = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                    retriever.getFrameAtTime(800_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                        ?: retriever.frameAtTime
                } finally {
                    runCatchingNonCancel { retriever.release() }
                }
            }

            if (rawBitmap == null) return@runCatchingNonCancel Triple(null, origWidth, origHeight)
            if (origWidth <= 0) origWidth = rawBitmap.width
            if (origHeight <= 0) origHeight = rawBitmap.height

            val scaled320 = scaleBitmapToMax(rawBitmap, 320)
            var bytes = compressJpeg(scaled320, 72)
            if (bytes.size > 20 * 1024) {
                val scaled256 = scaleBitmapToMax(scaled320, 256)
                bytes = compressJpeg(scaled256, 54)
                if (scaled256 !== scaled320) scaled256.recycle()
            }
            if (scaled320 !== rawBitmap) scaled320.recycle()
            rawBitmap.recycle()

            if (bytes.isEmpty()) return@runCatchingNonCancel Triple(null, origWidth, origHeight)
            val thumbFile = File(thumbsDir, "$fileId.jpg")
            FileOutputStream(thumbFile).use { it.write(bytes) }
            _thumbnailPaths.update { it + (fileId to thumbFile.absolutePath) }
            Triple(Base64.encodeToString(bytes, Base64.NO_WRAP), origWidth, origHeight)
        }.getOrDefault(Triple(null, 0, 0))
    }

    private fun scaleBitmapToMax(bitmap: Bitmap, maxEdge: Int): Bitmap {
        val w = bitmap.width.coerceAtLeast(1)
        val h = bitmap.height.coerceAtLeast(1)
        val longest = maxOf(w, h)
        if (longest <= maxEdge) return bitmap
        val ratio = maxEdge.toFloat() / longest.toFloat()
        val targetW = (w * ratio).toInt().coerceAtLeast(1)
        val targetH = (h * ratio).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(bitmap, targetW, targetH, true)
    }

    private fun compressJpeg(bitmap: Bitmap, quality: Int): ByteArray {
        val baos = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos)
        return baos.toByteArray()
    }

    suspend fun renameFile(fileId: String, newName: String) {
        val clean = newName.trim()
        require(clean.isNotEmpty()) { "File name cannot be empty." }
        val file = dao.getFileById(fileId) ?: return
        val effectiveMime = FileClassifier.effectiveMimeType(file.mimeType, clean)
        val newCategory = FileClassifier.classify(effectiveMime, clean)
        val now = System.currentTimeMillis()
        dao.renameFile(fileId, clean, newCategory.name, now)

        val cfg = prefs.channelConfig.first()
        if (cfg.isConnected) {
            val payload = FileCaptionPayload(
                fileId = file.id,
                fileName = clean,
                folderId = file.folderId,
                mimeType = effectiveMime,
                fileSize = file.fileSize,
                checksum = file.checksum,
                uploadedAt = Instant.ofEpochMilli(file.uploadedAt).toString(),
                temporaryHold = file.temporaryHold,
                cacheControl = file.cacheControl
            )
            runCatchingNonCancel {
                mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)
                mtprotoClient.publishMetadataMessage(cfg.channelId, cfg.accessHash, json.encodeToString(payload))
            }
        }
    }

    suspend fun moveFiles(fileIds: List<String>, targetFolderId: String) {
        if (fileIds.isEmpty()) return
        val now = System.currentTimeMillis()
        dao.moveFiles(fileIds, targetFolderId, now)
        val cfg = prefs.channelConfig.first()
        if (cfg.isConnected) {
            mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)
            for (fileId in fileIds) {
                val file = dao.getFileById(fileId) ?: continue
                val payload = FileCaptionPayload(
                    fileId = file.id,
                    fileName = file.fileName,
                    folderId = targetFolderId,
                    mimeType = file.mimeType,
                    fileSize = file.fileSize,
                    checksum = file.checksum,
                    uploadedAt = Instant.ofEpochMilli(file.uploadedAt).toString(),
                    temporaryHold = file.temporaryHold,
                    cacheControl = file.cacheControl
                )
                runCatchingNonCancel {
                    mtprotoClient.publishMetadataMessage(cfg.channelId, cfg.accessHash, json.encodeToString(payload))
                }
            }
        }
    }

    suspend fun setFilesHold(fileIds: List<String>, hold: Boolean) {
        if (fileIds.isEmpty()) return
        val now = System.currentTimeMillis()
        dao.setFilesHold(fileIds, hold, now)
        val cfg = prefs.channelConfig.first()
        if (cfg.isConnected) {
            fileIds.forEach { fileId ->
                val payload = ObjectMetaCaptionPayload(
                    fileId = fileId,
                    temporaryHold = hold,
                    updatedAt = Instant.ofEpochMilli(now).toString()
                )
                runCatchingNonCancel {
                    mtprotoClient.publishMetadataMessage(cfg.channelId, cfg.accessHash, json.encodeToString(payload))
                }
            }
        }
    }

    suspend fun softDeleteFile(fileId: String): Boolean {
        val file = dao.getFileById(fileId) ?: return false
        if (file.temporaryHold) return false
        val now = System.currentTimeMillis()
        dao.softDeleteFile(fileId, now)
        val cfg = prefs.channelConfig.first()
        val channelId = file.telegramChannelId.ifBlank { cfg.channelId }
        if (channelId.isNotBlank()) {
            dao.upsertTombstone(
                ChannelTombstoneEntity(
                    tombstoneKey = "$channelId:file:$fileId",
                    channelId = channelId,
                    targetType = "file",
                    targetId = fileId,
                    telegramMessageId = file.telegramMessageId,
                    deletedAt = now
                )
            )
        }
        if (cfg.isConnected) {
            val tombstone = TombstoneCaptionPayload(
                targetType = "file",
                targetId = fileId,
                deletedAt = Instant.ofEpochMilli(now).toString()
            )
            runCatchingNonCancel {
                mtprotoClient.publishMetadataMessage(cfg.channelId, cfg.accessHash, json.encodeToString(tombstone))
            }
        }
        return true
    }

    suspend fun restoreFile(fileId: String) {
        val now = System.currentTimeMillis()
        val file = dao.getFileById(fileId)
        dao.restoreFile(fileId, now)
        val cfg = prefs.channelConfig.first()
        val channelId = file?.telegramChannelId?.ifBlank { cfg.channelId } ?: cfg.channelId
        if (channelId.isNotBlank()) {
            dao.deleteTombstoneByTarget(channelId, "file", fileId)
        }
        if (cfg.isConnected) {
            val restore = RestoreCaptionPayload(
                targetType = "file",
                targetId = fileId,
                restoredAt = Instant.ofEpochMilli(now).toString()
            )
            runCatchingNonCancel {
                mtprotoClient.publishMetadataMessage(cfg.channelId, cfg.accessHash, json.encodeToString(restore))
            }
        }
    }

    suspend fun purgeFileWithStatus(fileId: String): DeleteOperationResult = withContext(Dispatchers.IO) {
        val file = dao.getFileById(fileId) ?: return@withContext DeleteOperationResult(deletedLocally = false)
        if (file.temporaryHold) {
            return@withContext DeleteOperationResult(
                deletedLocally = false,
                warningMessage = "${file.fileName} is under Temporary Hold."
            )
        }

        val cfg = prefs.channelConfig.first()
        val msgId = file.telegramMessageId
        val channelId = file.telegramChannelId.ifBlank { cfg.channelId }
        var deletedFromTelegram = false
        var warning: String? = null

        if (cfg.isConnected && msgId != null && msgId > 0L) {
            try {
                mtprotoClient.primeSessionCredentials(cfg.encryptedSession, cfg.apiId)
                mtprotoClient.deleteMessages(cfg.channelId, cfg.accessHash, listOf(msgId))
                deletedFromTelegram = true
            } catch (err: MtprotoException) {
                when {
                    err.isChannelUnavailable -> {
                        handleChannelInvalidated(
                            cfg.channelId,
                            ChannelConnectionStatus.MISSING_OR_DELETED,
                            err.message
                        )
                        warning = "Removed locally; Telegram channel is no longer available."
                    }
                    err.isChannelPermissionDenied -> {
                        warning = "Removed from vault, but Telegram denied deleting the channel message."
                    }
                    else -> {
                        warning = "Removed from vault; Telegram deletion will not sync (${err.message})."
                    }
                }
            } catch (err: Exception) {
                if (err is CancellationException) throw err
                warning = "Removed from vault (${err.message ?: "offline"})."
            }
        }

        val now = System.currentTimeMillis()
        if (channelId.isNotBlank()) {
            dao.upsertTombstone(
                ChannelTombstoneEntity(
                    tombstoneKey = "$channelId:file:$fileId",
                    channelId = channelId,
                    targetType = "file",
                    targetId = fileId,
                    telegramMessageId = msgId,
                    deletedAt = now
                )
            )
            if (msgId != null && msgId > 0L) {
                dao.upsertTombstone(
                    ChannelTombstoneEntity(
                        tombstoneKey = "$channelId:msg:$msgId",
                        channelId = channelId,
                        targetType = "message",
                        targetId = msgId.toString(),
                        telegramMessageId = msgId,
                        deletedAt = now
                    )
                )
            }
        }

        file.localCachePath?.let { path ->
            runCatchingNonCancel { File(path).delete() }
        }
        runCatchingNonCancel { File(thumbsDir, "$fileId.jpg").delete() }
        attemptedThumbIds.remove(fileId)
        _thumbnailPaths.update { it - fileId }
        dao.purgeFile(fileId)
        DeleteOperationResult(
            deletedLocally = true,
            deletedFromTelegram = deletedFromTelegram,
            warningMessage = warning
        )
    }

    suspend fun purgeFile(fileId: String): Boolean {
        return purgeFileWithStatus(fileId).deletedLocally
    }

    suspend fun updateFileMetadata(
        fileId: String,
        mimeType: String,
        cacheControl: String,
        customMetadata: Map<String, String>
    ) {
        val cleanMime = mimeType.trim().ifEmpty { "application/octet-stream" }
        val cleanCache = cacheControl.trim()
        val now = System.currentTimeMillis()
        dao.updateFileMetadata(
            fileId = fileId,
            mimeType = cleanMime,
            cacheControl = cleanCache,
            customMetadataJson = json.encodeToString(customMetadata),
            updatedAt = now
        )
        val cfg = prefs.channelConfig.first()
        if (cfg.isConnected) {
            val payload = ObjectMetaCaptionPayload(
                fileId = fileId,
                mimeType = cleanMime,
                cacheControl = cleanCache,
                customMetadata = customMetadata,
                updatedAt = Instant.ofEpochMilli(now).toString()
            )
            runCatchingNonCancel {
                mtprotoClient.publishMetadataMessage(cfg.channelId, cfg.accessHash, json.encodeToString(payload))
            }
        }
    }

    suspend fun dismissTransfer(transferId: String) = dao.deleteTransfer(transferId)

    suspend fun clearFinishedTransfers() = dao.clearFinishedTransfers()

    suspend fun getCacheSummary(): CacheSummary = withContext(Dispatchers.IO) {
        val children = cacheDir.listFiles().orEmpty().filter { it.isFile }
        CacheSummary(
            fileCount = children.size,
            totalBytes = children.sumOf { it.length() }
        )
    }

    suspend fun clearLocalCacheFiles() = withContext(Dispatchers.IO) {
        cacheDir.listFiles().orEmpty().forEach { it.delete() }
        thumbsDir.listFiles().orEmpty().forEach { it.delete() }
        attemptedThumbIds.clear()
        _thumbnailPaths.value = emptyMap()
        dao.clearAllLocalCachePaths(System.currentTimeMillis())
    }

    fun publishBackupStatus(status: FolderBackupStatus) =
        folderBackupCoordinator.publishBackupStatus(status)

    fun requestCancelBackup() = folderBackupCoordinator.requestCancelBackup()

    fun isBackupCancelRequested(): Boolean = folderBackupCoordinator.isCancelRequested()

    suspend fun getCurrentBackupConfig(): FolderBackupConfig =
        folderBackupCoordinator.getCurrentBackupConfig()

    suspend fun registerSafBackupFolder(
        treeUri: Uri,
        filters: FolderFilterSettings? = null,
        replaceFolderUri: String? = null
    ): FolderBackupConfig =
        folderBackupCoordinator.registerSafBackupFolder(treeUri, filters, replaceFolderUri)

    suspend fun createAndRegisterAppBackupFolder(): FolderBackupConfig =
        folderBackupCoordinator.createAndRegisterAppBackupFolder()

    suspend fun checkFolderPermissionsNow(): FolderBackupConfig =
        folderBackupCoordinator.checkFolderPermissionsNow()

    suspend fun registerPickedFilesBackupFolder(
        folderName: String,
        uris: List<Uri>,
        filters: FolderFilterSettings,
        replaceFolderUri: String? = null
    ): FolderBackupConfig =
        folderBackupCoordinator.registerPickedFilesBackupFolder(
            folderName = folderName,
            uris = uris,
            filters = filters,
            replaceFolderUri = replaceFolderUri
        )

    suspend fun removeBackupFolder(uriString: String): FolderBackupConfig =
        folderBackupCoordinator.removeBackupFolder(uriString)

    suspend fun toggleBackupFolderSelected(uriString: String): FolderBackupConfig =
        folderBackupCoordinator.toggleBackupFolderSelected(uriString)

    suspend fun updateFolderFilters(uriString: String, filters: FolderFilterSettings): FolderBackupConfig =
        folderBackupCoordinator.updateFolderFilters(uriString, filters)

    suspend fun toggleFolderFilterCategory(uriString: String, category: MediaCategory): FolderBackupConfig =
        folderBackupCoordinator.toggleFolderFilterCategory(uriString, category)

    suspend fun setAllFolderFilters(uriString: String, selectAll: Boolean): FolderBackupConfig =
        folderBackupCoordinator.setAllFolderFilters(uriString, selectAll)

    suspend fun updateBackupToggles(
        includePhotos: Boolean,
        includeVideos: Boolean,
        includePdfs: Boolean,
        includeDocuments: Boolean,
        includeAudio: Boolean,
        includeOther: Boolean,
        wifiOnly: Boolean
    ): FolderBackupConfig = folderBackupCoordinator.updateBackupToggles(
        includePhotos = includePhotos,
        includeVideos = includeVideos,
        includePdfs = includePdfs,
        includeDocuments = includeDocuments,
        includeAudio = includeAudio,
        includeOther = includeOther,
        wifiOnly = wifiOnly
    )

    suspend fun updateBackgroundPreferences(
        backgroundSyncEnabled: Boolean,
        syncIntervalHours: Int,
        pauseOnLowBattery: Boolean
    ): FolderBackupConfig = folderBackupCoordinator.updateBackgroundPreferences(
        backgroundSyncEnabled = backgroundSyncEnabled,
        syncIntervalHours = syncIntervalHours,
        pauseOnLowBattery = pauseOnLowBattery
    )

    suspend fun saveBackgroundTelemetry(outcome: String) =
        folderBackupCoordinator.saveBackgroundTelemetry(outcome)

    suspend fun clearFailedBackupItems(folderUriString: String? = null) =
        folderBackupCoordinator.clearFailedBackupItems(folderUriString)

    suspend fun scanBackupFolders(
        onProgress: suspend (FolderBackupStatus) -> Unit = {}
    ): FolderBackupConfig = folderBackupCoordinator.scanBackupFolders(onProgress)

    suspend fun runSelectedFoldersBackup(
        isBackgroundRun: Boolean = false,
        onProgress: suspend (FolderBackupStatus) -> Unit = {}
    ): FolderBackupResult = folderBackupCoordinator.runSelectedFoldersBackup(isBackgroundRun, onProgress)

    suspend fun retryFailedBackupItems(
        onProgress: suspend (FolderBackupStatus) -> Unit = {}
    ): FolderBackupResult = folderBackupCoordinator.retryFailedBackupItems(onProgress)

    private fun parseEpochMillis(iso: String, fallback: Long): Long {
        return runCatchingNonCancel { Instant.parse(iso).toEpochMilli() }.getOrDefault(fallback)
    }

    private fun resolveDisplayName(uri: Uri, fallback: String?): String {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) {
                        val name = cursor.getString(idx)
                        if (!name.isNullOrBlank()) return name
                    }
                }
            }
        return fallback?.takeIf { it.isNotBlank() } ?: "file_${System.currentTimeMillis()}"
    }
}
