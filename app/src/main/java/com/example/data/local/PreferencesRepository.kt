package com.example.data.local

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.example.data.model.ChannelConnectionStatus
import com.example.data.model.DateGroupingSource
import com.example.data.model.FailedBackupItem
import com.example.data.model.FilesViewMode
import com.example.data.model.FolderBackupConfig
import com.example.data.model.TelegramChannelConfig
import com.example.data.model.ThemePreference
import com.example.util.runCatchingNonCancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private val Context.vaultDataStore by preferencesDataStore(name = "televault_prefs")

class PreferencesRepository(private val context: Context) {
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }
    private val configMutex = Mutex()
    private val channelMutex = Mutex()

    private object Keys {
        val THEME_MODE = stringPreferencesKey("theme_mode")
        val USER_ID = stringPreferencesKey("tg_user_id")
        val USER_PHONE = stringPreferencesKey("tg_user_phone")
        val USER_DISPLAY_NAME = stringPreferencesKey("tg_user_display_name")
        val USER_USERNAME = stringPreferencesKey("tg_user_username")
        val USER_PREMIUM = booleanPreferencesKey("tg_user_premium")
        val API_ID = intPreferencesKey("tg_api_id")
        val ENCRYPTED_SESSION = stringPreferencesKey("tg_encrypted_session")
        val CHANNEL_ID = stringPreferencesKey("channel_id")
        val CHANNEL_ACCESS_HASH = stringPreferencesKey("channel_access_hash")
        val CHANNEL_TITLE = stringPreferencesKey("channel_title")
        val CHANNEL_LAST_PTS = intPreferencesKey("channel_last_pts")
        val CHANNEL_OLDEST_MSG_ID = longPreferencesKey("channel_oldest_msg_id")
        val CHANNEL_HISTORY_EXHAUSTED = booleanPreferencesKey("channel_history_exhausted")
        val CHANNEL_CONNECTION_STATUS = stringPreferencesKey("channel_connection_status")
        val CHANNEL_LAST_VERIFIED_AT = longPreferencesKey("channel_last_verified_at")
        val CHANNEL_STATUS_MESSAGE = stringPreferencesKey("channel_status_message")
        val METADATA_LIMIT = intPreferencesKey("metadata_limit")
        val LAST_SYNC_AT = longPreferencesKey("last_sync_at")
        val BACKUP_CONFIG_JSON = stringPreferencesKey("backup_config_json")
        val BACKED_UP_SIGNATURES = stringSetPreferencesKey("backed_up_signatures")
        val FAILED_BACKUP_ITEMS_JSON = stringPreferencesKey("failed_backup_items_json")
        val AUTH_SERVER_URL = stringPreferencesKey("auth_server_url")
        val AUTH_DIRECT_ENABLED = booleanPreferencesKey("auth_direct_enabled")
        val AUTH_DIRECT_API_ID = stringPreferencesKey("auth_direct_api_id")
        val AUTH_DIRECT_API_HASH = stringPreferencesKey("auth_direct_api_hash")
        val FILES_VIEW_MODE = stringPreferencesKey("files_view_mode")
        val DATE_GROUPING_SOURCE = stringPreferencesKey("date_grouping_source")
    }

    val themePreference: Flow<ThemePreference> = context.vaultDataStore.data.map { prefs ->
        val raw = prefs[Keys.THEME_MODE] ?: ThemePreference.SYSTEM.name
        runCatchingNonCancel { ThemePreference.valueOf(raw) }.getOrDefault(ThemePreference.SYSTEM)
    }

    val filesViewMode: Flow<FilesViewMode> = context.vaultDataStore.data.map { prefs ->
        val raw = prefs[Keys.FILES_VIEW_MODE] ?: FilesViewMode.LIST.name
        runCatchingNonCancel { FilesViewMode.valueOf(raw) }.getOrDefault(FilesViewMode.LIST)
    }

    val dateGroupingSource: Flow<DateGroupingSource> = context.vaultDataStore.data.map { prefs ->
        val raw = prefs[Keys.DATE_GROUPING_SOURCE] ?: DateGroupingSource.PHOTO_DATE.name
        runCatchingNonCancel { DateGroupingSource.valueOf(raw) }.getOrDefault(DateGroupingSource.PHOTO_DATE)
    }

    private fun readChannelConfig(prefs: androidx.datastore.preferences.core.Preferences): TelegramChannelConfig {
        val chId = prefs[Keys.CHANNEL_ID] ?: ""
        val hash = prefs[Keys.CHANNEL_ACCESS_HASH] ?: ""
        val defaultStatus = if (chId.isNotBlank() && hash.isNotBlank()) {
            ChannelConnectionStatus.CONNECTED
        } else {
            ChannelConnectionStatus.DISCONNECTED
        }
        val status = prefs[Keys.CHANNEL_CONNECTION_STATUS]?.let { raw ->
            runCatchingNonCancel { ChannelConnectionStatus.valueOf(raw) }.getOrDefault(defaultStatus)
        } ?: defaultStatus
        return TelegramChannelConfig(
            userId = prefs[Keys.USER_ID] ?: "",
            phone = prefs[Keys.USER_PHONE] ?: "",
            displayName = prefs[Keys.USER_DISPLAY_NAME] ?: "",
            username = prefs[Keys.USER_USERNAME] ?: "",
            isPremium = prefs[Keys.USER_PREMIUM] ?: false,
            apiId = prefs[Keys.API_ID] ?: 0,
            encryptedSession = prefs[Keys.ENCRYPTED_SESSION] ?: "",
            channelId = chId,
            accessHash = hash,
            channelTitle = prefs[Keys.CHANNEL_TITLE] ?: "",
            lastPts = prefs[Keys.CHANNEL_LAST_PTS] ?: 0,
            oldestSyncedMessageId = prefs[Keys.CHANNEL_OLDEST_MSG_ID] ?: 0L,
            channelHistoryExhausted = prefs[Keys.CHANNEL_HISTORY_EXHAUSTED] ?: false,
            connectionStatus = status,
            lastVerifiedAt = prefs[Keys.CHANNEL_LAST_VERIFIED_AT] ?: 0L,
            statusMessage = prefs[Keys.CHANNEL_STATUS_MESSAGE]
        )
    }

    val channelConfig: Flow<TelegramChannelConfig> = context.vaultDataStore.data.map { prefs ->
        readChannelConfig(prefs)
    }

    val metadataLimit: Flow<Int> = context.vaultDataStore.data.map { prefs ->
        (prefs[Keys.METADATA_LIMIT] ?: 200).coerceIn(20, 5000)
    }

    val lastSyncAt: Flow<Long?> = context.vaultDataStore.data.map { prefs ->
        prefs[Keys.LAST_SYNC_AT]
    }

    val backupConfig: Flow<FolderBackupConfig> = context.vaultDataStore.data.map { prefs ->
        decodeBackupConfig(prefs[Keys.BACKUP_CONFIG_JSON])
    }

    val backedUpSignatures: Flow<Set<String>> = context.vaultDataStore.data.map { prefs ->
        prefs[Keys.BACKED_UP_SIGNATURES] ?: emptySet()
    }

    val failedBackupItems: Flow<List<FailedBackupItem>> = context.vaultDataStore.data.map { prefs ->
        decodeFailedItems(prefs[Keys.FAILED_BACKUP_ITEMS_JSON])
    }

    val authConnectionSettings: Flow<SavedAuthConnectionSettings> = context.vaultDataStore.data.map { prefs ->
        val saved = prefs[Keys.AUTH_SERVER_URL].orEmpty()
        val sanitizedUrl = if (
            saved.contains("192.168.") ||
            saved.contains("10.0.2.2") ||
            saved.contains("YOUR_", ignoreCase = true)
        ) {
            ""
        } else {
            saved
        }
        SavedAuthConnectionSettings(
            serverUrl = sanitizedUrl,
            directEnabled = prefs[Keys.AUTH_DIRECT_ENABLED] ?: false,
            directApiId = prefs[Keys.AUTH_DIRECT_API_ID] ?: "",
            directApiHash = prefs[Keys.AUTH_DIRECT_API_HASH] ?: ""
        )
    }

    private fun decodeBackupConfig(raw: String?): FolderBackupConfig {
        if (raw.isNullOrBlank()) return FolderBackupConfig()
        return runCatchingNonCancel { json.decodeFromString<FolderBackupConfig>(raw) }
            .getOrDefault(FolderBackupConfig())
    }

    private fun decodeFailedItems(raw: String?): List<FailedBackupItem> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatchingNonCancel { json.decodeFromString<List<FailedBackupItem>>(raw) }
            .getOrDefault(emptyList())
    }

    suspend fun setThemePreference(mode: ThemePreference) {
        context.vaultDataStore.edit { it[Keys.THEME_MODE] = mode.name }
    }

    suspend fun setFilesViewMode(mode: FilesViewMode) {
        context.vaultDataStore.edit { it[Keys.FILES_VIEW_MODE] = mode.name }
    }

    suspend fun setDateGroupingSource(source: DateGroupingSource) {
        context.vaultDataStore.edit { it[Keys.DATE_GROUPING_SOURCE] = source.name }
    }

    suspend fun saveChannelConfig(config: TelegramChannelConfig) {
        channelMutex.withLock {
            context.vaultDataStore.edit { prefs ->
                writeChannelConfig(prefs, config)
            }
        }
    }

    suspend fun updateChannelConfig(
        transform: suspend (TelegramChannelConfig) -> TelegramChannelConfig
    ): TelegramChannelConfig = channelMutex.withLock {
        var result = TelegramChannelConfig()
        context.vaultDataStore.edit { prefs ->
            val current = readChannelConfig(prefs)
            val next = transform(current)
            result = next
            writeChannelConfig(prefs, next)
        }
        result
    }

    private fun writeChannelConfig(
        prefs: androidx.datastore.preferences.core.MutablePreferences,
        config: TelegramChannelConfig
    ) {
        prefs[Keys.USER_ID] = config.userId.trim()
        prefs[Keys.USER_PHONE] = config.phone.trim()
        prefs[Keys.USER_DISPLAY_NAME] = config.displayName.trim()
        prefs[Keys.USER_USERNAME] = config.username.trim()
        prefs[Keys.USER_PREMIUM] = config.isPremium
        prefs[Keys.API_ID] = config.apiId
        prefs[Keys.ENCRYPTED_SESSION] = config.encryptedSession
        prefs[Keys.CHANNEL_ID] = config.channelId.trim()
        prefs[Keys.CHANNEL_ACCESS_HASH] = config.accessHash.trim()
        prefs[Keys.CHANNEL_TITLE] = config.channelTitle.trim()
        prefs[Keys.CHANNEL_LAST_PTS] = config.lastPts
        prefs[Keys.CHANNEL_OLDEST_MSG_ID] = config.oldestSyncedMessageId
        prefs[Keys.CHANNEL_HISTORY_EXHAUSTED] = config.channelHistoryExhausted
        prefs[Keys.CHANNEL_CONNECTION_STATUS] = config.connectionStatus.name
        prefs[Keys.CHANNEL_LAST_VERIFIED_AT] = config.lastVerifiedAt
        val msg = config.statusMessage?.trim()
        if (msg.isNullOrBlank()) {
            prefs.remove(Keys.CHANNEL_STATUS_MESSAGE)
        } else {
            prefs[Keys.CHANNEL_STATUS_MESSAGE] = msg
        }
    }

    suspend fun clearAccountAndChannel() {
        channelMutex.withLock {
            context.vaultDataStore.edit { prefs ->
                prefs.remove(Keys.USER_ID)
                prefs.remove(Keys.USER_PHONE)
                prefs.remove(Keys.USER_DISPLAY_NAME)
                prefs.remove(Keys.USER_USERNAME)
                prefs.remove(Keys.USER_PREMIUM)
                prefs.remove(Keys.API_ID)
                prefs.remove(Keys.ENCRYPTED_SESSION)
                prefs.remove(Keys.CHANNEL_ID)
                prefs.remove(Keys.CHANNEL_ACCESS_HASH)
                prefs.remove(Keys.CHANNEL_TITLE)
                prefs.remove(Keys.CHANNEL_LAST_PTS)
                prefs.remove(Keys.CHANNEL_OLDEST_MSG_ID)
                prefs.remove(Keys.CHANNEL_HISTORY_EXHAUSTED)
                prefs.remove(Keys.CHANNEL_CONNECTION_STATUS)
                prefs.remove(Keys.CHANNEL_LAST_VERIFIED_AT)
                prefs.remove(Keys.CHANNEL_STATUS_MESSAGE)
                prefs.remove(Keys.LAST_SYNC_AT)
            }
        }
    }

    suspend fun saveAuthConnectionSettings(
        serverUrl: String,
        directEnabled: Boolean,
        directApiId: String,
        directApiHash: String
    ) {
        context.vaultDataStore.edit { prefs ->
            prefs[Keys.AUTH_SERVER_URL] = serverUrl.trim()
            prefs[Keys.AUTH_DIRECT_ENABLED] = directEnabled
            prefs[Keys.AUTH_DIRECT_API_ID] = directApiId.trim()
            prefs[Keys.AUTH_DIRECT_API_HASH] = directApiHash.trim()
        }
    }

    suspend fun setMetadataLimit(limit: Int) {
        context.vaultDataStore.edit { it[Keys.METADATA_LIMIT] = limit.coerceIn(20, 5000) }
    }

    suspend fun setLastSyncAt(timestamp: Long) {
        context.vaultDataStore.edit { it[Keys.LAST_SYNC_AT] = timestamp }
    }

    suspend fun saveBackupConfig(config: FolderBackupConfig) {
        configMutex.withLock {
            context.vaultDataStore.edit { prefs ->
                prefs[Keys.BACKUP_CONFIG_JSON] = json.encodeToString(config)
            }
        }
    }

    suspend fun updateBackupConfig(
        transform: suspend (FolderBackupConfig) -> FolderBackupConfig
    ): FolderBackupConfig = configMutex.withLock {
        var result = FolderBackupConfig()
        context.vaultDataStore.edit { prefs ->
            val current = decodeBackupConfig(prefs[Keys.BACKUP_CONFIG_JSON])
            val next = transform(current)
            result = next
            prefs[Keys.BACKUP_CONFIG_JSON] = json.encodeToString(next)
        }
        result
    }

    suspend fun addBackedUpSignature(signature: String) {
        context.vaultDataStore.edit { prefs ->
            val current = prefs[Keys.BACKED_UP_SIGNATURES] ?: emptySet()
            prefs[Keys.BACKED_UP_SIGNATURES] = current + signature
        }
    }

    suspend fun saveBackgroundTelemetry(timestamp: Long, outcome: String) {
        updateBackupConfig { current ->
            current.copy(
                lastBackgroundRunAt = timestamp,
                lastBackgroundOutcome = outcome
            )
        }
    }

    suspend fun saveFailedBackupItems(items: List<FailedBackupItem>) {
        context.vaultDataStore.edit { prefs ->
            prefs[Keys.FAILED_BACKUP_ITEMS_JSON] = json.encodeToString(items)
        }
    }

    suspend fun upsertFailedBackupItem(item: FailedBackupItem) {
        context.vaultDataStore.edit { prefs ->
            val current = decodeFailedItems(prefs[Keys.FAILED_BACKUP_ITEMS_JSON])
            val next = (listOf(item) + current.filterNot { it.signature == item.signature }).take(250)
            prefs[Keys.FAILED_BACKUP_ITEMS_JSON] = json.encodeToString(next)
        }
    }

    suspend fun removeFailedBackupItem(signature: String) {
        context.vaultDataStore.edit { prefs ->
            val current = decodeFailedItems(prefs[Keys.FAILED_BACKUP_ITEMS_JSON])
            val next = current.filterNot { it.signature == signature }
            prefs[Keys.FAILED_BACKUP_ITEMS_JSON] = json.encodeToString(next)
        }
    }

    suspend fun clearFailedBackupItems(folderUriString: String? = null) {
        context.vaultDataStore.edit { prefs ->
            if (folderUriString == null) {
                prefs[Keys.FAILED_BACKUP_ITEMS_JSON] = "[]"
            } else {
                val current = decodeFailedItems(prefs[Keys.FAILED_BACKUP_ITEMS_JSON])
                val next = current.filterNot { it.folderUriString == folderUriString }
                prefs[Keys.FAILED_BACKUP_ITEMS_JSON] = json.encodeToString(next)
            }
        }
    }
}

data class SavedAuthConnectionSettings(
    val serverUrl: String = "",
    val directEnabled: Boolean = false,
    val directApiId: String = "",
    val directApiHash: String = ""
)
