package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BatterySaver
import androidx.compose.material.icons.outlined.CloudSync
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.FolderSpecial
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.data.model.DateGroupingSource
import com.example.data.model.ThemePreference
import com.example.data.model.VaultFormatters
import com.example.ui.components.BackgroundHealthCard
import com.example.ui.components.DateSourceTogglePill
import com.example.ui.theme.LocalTeleVaultColors
import com.example.ui.viewmodel.VaultUiState
import java.text.DateFormat
import java.util.Date
import java.util.Locale

@Composable
fun SettingsScreen(
    state: VaultUiState,
    onSelectTheme: (ThemePreference) -> Unit,
    onSetDateGroupingSource: (DateGroupingSource) -> Unit = {},
    onOpenChannelSetup: () -> Unit,
    onOpenBackupScanner: () -> Unit,
    onUpdateBackgroundPreferences: (Boolean, Int, Boolean) -> Unit,
    onCancelBackup: () -> Unit,
    onLogoutAccount: () -> Unit,
    onSaveMetadataLimit: (Int) -> Unit,
    onClearCache: () -> Unit,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current
    var limitInput by remember(state.metadataLimit) { mutableStateOf(state.metadataLimit.toString()) }

    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .widthIn(max = 760.dp)
                .imePadding(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            item {
                Text(
                    text = "Settings",
                    style = MaterialTheme.typography.headlineMedium,
                    color = MaterialTheme.colorScheme.onBackground
                )
            }

            item {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = MaterialTheme.shapes.large,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, ext.cardBorder)
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text("Appearance", style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.height(10.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            ThemePreference.entries.forEach { mode ->
                                val icon = when (mode) {
                                    ThemePreference.SYSTEM -> Icons.Outlined.PhoneAndroid
                                    ThemePreference.LIGHT -> Icons.Outlined.LightMode
                                    ThemePreference.DARK -> Icons.Outlined.DarkMode
                                }
                                FilterChip(
                                    selected = state.themePreference == mode,
                                    onClick = { onSelectTheme(mode) },
                                    leadingIcon = { Icon(icon, contentDescription = null) },
                                    label = { Text(mode.label) },
                                    modifier = Modifier
                                        .weight(1f)
                                        .testTag("theme_chip_${mode.name.lowercase(Locale.US)}")
                                )
                            }
                        }
                        Spacer(Modifier.height(14.dp))
                        Text("Group Files By", style = MaterialTheme.typography.titleSmall)
                        Spacer(Modifier.height(6.dp))
                        DateSourceTogglePill(
                            dateSource = state.dateGroupingSource,
                            onChange = onSetDateGroupingSource,
                            testTagPrefix = "settings",
                            modifier = Modifier.fillMaxWidth()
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
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                Icons.Outlined.CloudSync,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("Telegram Account & Private Channel", style = MaterialTheme.typography.titleMedium)
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = when {
                                state.channelConfig.isConnected ->
                                    "${state.channelConfig.displayName} (${state.channelConfig.phone}) · Channel \"${state.channelConfig.channelTitle}\""
                                state.channelConfig.isChannelBrokenOrMissing ->
                                    state.channelConfig.statusMessage?.takeIf { it.isNotBlank() }
                                        ?: "No Telegram channel connected. Your previous channel was deleted or became inaccessible."
                                state.channelConfig.isSignedIn ->
                                    "No Telegram channel connected · Signed in as ${state.channelConfig.phone}."
                                else ->
                                    "Sign in with your Telegram phone number to create or connect your default private storage channel."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = if (state.channelConfig.isChannelBrokenOrMissing) ext.roseText else ext.mutedText
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = if (state.hasBackendAuthUrl) {
                                "Cloud auth backend ready · Session sealed on-device with Android Keystore."
                            } else {
                                "Phone sign-in uses TeleVault Cloud Auth Server and Android Keystore."
                            },
                            style = MaterialTheme.typography.labelSmall,
                            color = ext.mutedText
                        )
                        Spacer(Modifier.height(12.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = onOpenChannelSetup,
                                modifier = Modifier
                                    .weight(1f)
                                    .heightIn(min = 48.dp)
                                    .testTag("settings_connect_channel_button")
                            ) {
                                Text(
                                    when {
                                        state.channelConfig.isConnected -> "Manage Channel"
                                        state.channelConfig.isSignedIn -> "Connect or Create Channel"
                                        else -> "Sign In with Phone"
                                    }
                                )
                            }
                            if (state.channelConfig.isSignedIn) {
                                OutlinedButton(
                                    onClick = onLogoutAccount,
                                    modifier = Modifier
                                        .heightIn(min = 48.dp)
                                        .testTag("settings_logout_button")
                                ) {
                                    Text("Sign Out")
                                }
                            }
                        }
                    }
                }
            }

            item {
                val selectedFolderCount = state.backupConfig.folders.count { it.selected }
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = MaterialTheme.shapes.large,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, ext.cardBorder)
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                Icons.Outlined.FolderSpecial,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("Phone Folder Backup", style = MaterialTheme.typography.titleMedium)
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = if (state.backupConfig.folders.isEmpty()) {
                                "Tap Scan & Back Up to pick phone folders (Photos, Videos, PDFs, Docs, Audio, Other) and continue uploading in the background."
                            } else {
                                "$selectedFolderCount/${state.backupConfig.folders.size} folder(s) selected · ${state.backupConfig.totalBackedUp} file(s) backed up"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )

                        if (state.backupStatus.running) {
                            Spacer(Modifier.height(10.dp))
                            val progress = if (state.backupStatus.total > 0) {
                                (state.backupStatus.completed.toFloat() / state.backupStatus.total.toFloat()).coerceIn(0f, 1f)
                            } else {
                                0f
                            }
                            if (state.backupStatus.total > 0) {
                                LinearProgressIndicator(
                                    progress = { progress },
                                    modifier = Modifier.fillMaxWidth()
                                )
                            } else {
                                LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                            }
                        }

                        if (!state.backupStatus.message.isNullOrBlank()) {
                            Spacer(Modifier.height(6.dp))
                            Text(
                                text = state.backupStatus.message,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                        if (!state.backupStatus.thermalNote.isNullOrBlank()) {
                            Spacer(Modifier.height(2.dp))
                            Text(
                                text = state.backupStatus.thermalNote,
                                style = MaterialTheme.typography.labelSmall,
                                color = ext.amberText
                            )
                        }

                        HorizontalDivider(
                            modifier = Modifier.padding(vertical = 10.dp),
                            color = ext.cardBorder
                        )

                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                Icons.Outlined.Schedule,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary
                            )
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    "Periodic Background Sync",
                                    style = MaterialTheme.typography.bodyMedium
                                )
                                Text(
                                    "Automatically upload new folder files even after closing the app",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = ext.mutedText
                                )
                            }
                            Switch(
                                checked = state.backupConfig.backgroundSyncEnabled,
                                onCheckedChange = { enabled ->
                                    onUpdateBackgroundPreferences(
                                        enabled,
                                        state.backupConfig.syncIntervalHours,
                                        state.backupConfig.pauseOnLowBattery
                                    )
                                },
                                modifier = Modifier.testTag("settings_periodic_sync_switch")
                            )
                        }

                        if (state.backupConfig.backgroundSyncEnabled) {
                            Spacer(Modifier.height(6.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                listOf(6, 12, 24).forEach { hours ->
                                    FilterChip(
                                        selected = state.backupConfig.syncIntervalHours == hours,
                                        onClick = {
                                            onUpdateBackgroundPreferences(
                                                true,
                                                hours,
                                                state.backupConfig.pauseOnLowBattery
                                            )
                                        },
                                        label = { Text("Every ${hours}h") },
                                        modifier = Modifier
                                            .weight(1f)
                                            .testTag("sync_interval_${hours}h")
                                    )
                                }
                            }
                        }

                        Spacer(Modifier.height(6.dp))
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                Icons.Outlined.BatterySaver,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary
                            )
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    "Protect Battery & Cooling",
                                    style = MaterialTheme.typography.bodyMedium
                                )
                                Text(
                                    "Pause on Battery Saver, low battery (<15%), or warm thermal state",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = ext.mutedText
                                )
                            }
                            Switch(
                                checked = state.backupConfig.pauseOnLowBattery,
                                onCheckedChange = { pause ->
                                    onUpdateBackgroundPreferences(
                                        state.backupConfig.backgroundSyncEnabled,
                                        state.backupConfig.syncIntervalHours,
                                        pause
                                    )
                                },
                                modifier = Modifier.testTag("settings_pause_low_battery_switch")
                            )
                        }

                        if (!state.backupConfig.lastBackgroundOutcome.isNullOrBlank()) {
                            Spacer(Modifier.height(6.dp))
                            val timeStr = state.backupConfig.lastBackgroundRunAt?.let { ts ->
                                DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)
                                    .format(Date(ts))
                            }
                            Text(
                                text = if (timeStr != null) {
                                    "Last background check ($timeStr): ${state.backupConfig.lastBackgroundOutcome}"
                                } else {
                                    "Last background check: ${state.backupConfig.lastBackgroundOutcome}"
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = ext.mutedText
                            )
                        }

                        Spacer(Modifier.height(12.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Button(
                                onClick = onOpenBackupScanner,
                                modifier = Modifier
                                    .weight(1f)
                                    .heightIn(min = 48.dp)
                                    .testTag("settings_open_backup_scanner_button")
                            ) {
                                Text(
                                    if (state.backupStatus.running) {
                                        "Backing Up (${state.backupStatus.completed}/${state.backupStatus.total})..."
                                    } else {
                                        "Scan & Back Up"
                                    }
                                )
                            }
                            if (state.backupStatus.running) {
                                OutlinedButton(
                                    onClick = onCancelBackup,
                                    modifier = Modifier
                                        .heightIn(min = 48.dp)
                                        .testTag("settings_cancel_backup_button")
                                ) {
                                    Text("Cancel")
                                }
                            }
                        }
                    }
                }
            }

            item {
                BackgroundHealthCard()
            }

            item {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = MaterialTheme.shapes.large,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, ext.cardBorder)
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text("Local Room Index Retention", style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = "${state.totalActiveFiles} active files indexed · limit ${state.metadataLimit}",
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.mutedText
                        )
                        Spacer(Modifier.height(10.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(
                                value = limitInput,
                                onValueChange = { limitInput = it.filter { ch -> ch.isDigit() } },
                                singleLine = true,
                                modifier = Modifier.weight(1f)
                            )
                            Spacer(Modifier.width(8.dp))
                            Button(
                                onClick = {
                                    limitInput.toIntOrNull()?.let(onSaveMetadataLimit)
                                },
                                modifier = Modifier.heightIn(min = 48.dp)
                            ) {
                                Text("Save")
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
                    Row(
                        modifier = Modifier.padding(16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Local Preview Cache", style = MaterialTheme.typography.titleMedium)
                            Text(
                                text = "${state.cacheSummary.fileCount} cached files · ${VaultFormatters.formatBytes(state.cacheSummary.totalBytes)}",
                                style = MaterialTheme.typography.bodySmall,
                                color = ext.mutedText
                            )
                        }
                        OutlinedButton(
                            onClick = onClearCache,
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .testTag("clear_cache_button")
                        ) {
                            Icon(Icons.Outlined.DeleteSweep, contentDescription = null)
                            Spacer(Modifier.width(4.dp))
                            Text("Clear")
                        }
                    }
                }
            }
        }
    }
}
