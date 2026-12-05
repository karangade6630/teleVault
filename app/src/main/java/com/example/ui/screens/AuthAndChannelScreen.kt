package com.example.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.Pin
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.remote.BackendAuthClient
import com.example.data.remote.BackendHealthResult
import com.example.data.remote.CodeDeliveryChannel
import com.example.data.remote.DiscoveredChannel
import com.example.ui.theme.LocalTeleVaultColors
import com.example.ui.viewmodel.AuthConnectionConfig
import com.example.ui.viewmodel.OnboardingStep
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AuthAndChannelScreen(
    step: OnboardingStep,
    busy: Boolean,
    errorText: String?,
    hasBackendAuthUrl: Boolean,
    connectionConfig: AuthConnectionConfig = AuthConnectionConfig(),
    backendHealth: BackendHealthResult? = null,
    backendProbeBusy: Boolean = false,
    onPrepare: () -> Unit,
    onBack: () -> Unit,
    onSendPhoneCode: (String) -> Unit,
    onResendOtp: () -> Unit = {},
    onVerifyOtp: (String) -> Unit,
    onVerifyTwoFactor: (String) -> Unit,
    onResetToPhone: () -> Unit,
    onSaveConnectionSettings: (String, Boolean, String, String) -> Unit = { _, _, _, _ -> },
    onTestBackendConnection: (String) -> Unit = {},
    onCreatePrivateChannel: (String) -> Unit,
    onBindExistingChannel: (DiscoveredChannel) -> Unit,
    onRefreshChannels: () -> Unit,
    modifier: Modifier = Modifier
) {
    val ext = LocalTeleVaultColors.current

    LaunchedEffect(Unit) {
        onPrepare()
    }

    val isReadyToSignIn = if (connectionConfig.directEnabled) {
        (connectionConfig.directApiId.trim().toIntOrNull() ?: 0) > 0 &&
            connectionConfig.directApiHash.trim().length >= 16
    } else {
        connectionConfig.effectiveServerUrl.isNotBlank() || hasBackendAuthUrl
    }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                title = {
                    val title = when (step) {
                        is OnboardingStep.PhoneEntry -> "Sign In with Phone"
                        is OnboardingStep.CodeVerification -> "Enter Verification Code"
                        is OnboardingStep.TwoFactorPassword -> "Two-Step Verification"
                        is OnboardingStep.ChannelSetup -> "Private Storage Channel"
                    }
                    Text(title)
                },
                navigationIcon = {
                    IconButton(
                        onClick = onBack,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .testTag("auth_setup_back")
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
                .consumeWindowInsets(padding)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            contentAlignment = Alignment.TopCenter
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 560.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                if (step !is OnboardingStep.ChannelSetup) {
                    BackendConnectionCard(
                        connectionConfig = connectionConfig,
                        backendHealth = backendHealth,
                        probeBusy = backendProbeBusy,
                        onSaveSettings = onSaveConnectionSettings,
                        onTestConnection = onTestBackendConnection
                    )
                }

                if (!errorText.isNullOrBlank()) {
                    Surface(
                        shape = MaterialTheme.shapes.medium,
                        color = ext.roseBg,
                        border = BorderStroke(1.dp, ext.roseBorder)
                    ) {
                        Text(
                            text = errorText,
                            style = MaterialTheme.typography.bodySmall,
                            color = ext.roseText,
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }

                AnimatedContent(targetState = step, label = "onboarding_step") { activeStep ->
                    when (activeStep) {
                        is OnboardingStep.PhoneEntry -> {
                            PhoneEntryCard(
                                initialPhone = activeStep.phone,
                                busy = busy,
                                canSubmit = isReadyToSignIn,
                                isDirectMode = connectionConfig.directEnabled,
                                onSubmit = onSendPhoneCode
                            )
                        }
                        is OnboardingStep.CodeVerification -> {
                            OtpVerificationCard(
                                step = activeStep,
                                busy = busy,
                                onVerify = onVerifyOtp,
                                onResend = onResendOtp,
                                onChangePhone = onResetToPhone
                            )
                        }
                        is OnboardingStep.TwoFactorPassword -> {
                            TwoFactorCard(
                                phone = activeStep.phone,
                                busy = busy,
                                onUnlock = onVerifyTwoFactor,
                                onChangePhone = onResetToPhone
                            )
                        }
                        is OnboardingStep.ChannelSetup -> {
                            PrivateChannelSetupCard(
                                step = activeStep,
                                busy = busy,
                                onCreateChannel = onCreatePrivateChannel,
                                onSelectExisting = onBindExistingChannel,
                                onRefreshChannels = onRefreshChannels
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun BackendConnectionCard(
    connectionConfig: AuthConnectionConfig,
    backendHealth: BackendHealthResult?,
    probeBusy: Boolean,
    onSaveSettings: (String, Boolean, String, String) -> Unit,
    onTestConnection: (String) -> Unit
) {
    val ext = LocalTeleVaultColors.current
    var serverUrlInput by remember(connectionConfig.effectiveServerUrl) {
        mutableStateOf(connectionConfig.effectiveServerUrl)
    }
    var directEnabled by remember(connectionConfig.directEnabled) {
        mutableStateOf(connectionConfig.directEnabled)
    }
    var directApiId by remember(connectionConfig.directApiId) {
        mutableStateOf(connectionConfig.directApiId)
    }
    var directApiHash by remember(connectionConfig.directApiHash) {
        mutableStateOf(connectionConfig.directApiHash)
    }
    var settingsExpanded by remember(connectionConfig.directEnabled) {
        mutableStateOf(connectionConfig.directEnabled)
    }

    val connectedReady = !directEnabled &&
        backendHealth?.reachable == true &&
        backendHealth.telegramConfigured
    val connectedMissingEnv = !directEnabled &&
        backendHealth?.reachable == true &&
        !backendHealth.telegramConfigured

    val bannerBg = when {
        directEnabled || connectedReady -> ext.emeraldBg
        connectedMissingEnv || backendHealth?.reachable == false -> ext.amberBg
        else -> ext.skyBadgeBg
    }
    val bannerBorder = when {
        directEnabled || connectedReady -> ext.emeraldBorder
        connectedMissingEnv || backendHealth?.reachable == false -> ext.amberBorder
        else -> ext.skyBadgeBorder
    }
    val bannerAccent = when {
        directEnabled || connectedReady -> ext.emeraldText
        connectedMissingEnv || backendHealth?.reachable == false -> ext.amberText
        else -> ext.skyAccentText
    }

    Surface(
        shape = MaterialTheme.shapes.large,
        color = bannerBg,
        border = BorderStroke(1.dp, bannerBorder)
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { settingsExpanded = !settingsExpanded },
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = if (directEnabled) Icons.Outlined.Shield else Icons.Outlined.CloudDone,
                    contentDescription = null,
                    tint = bannerAccent
                )
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    val headerText = when {
                        directEnabled -> "Direct On-Device Login Active"
                        connectedReady -> "Cloud Auth Server Connected (${backendHealth!!.latencyMs}ms)"
                        connectedMissingEnv -> "Server Reached — Telegram Keys Missing"
                        probeBusy -> "Connecting to Cloud Auth Server..."
                        backendHealth?.reachable == false -> "Auth Server Waking Up or Offline"
                        else -> "Cloud Auth Server Ready"
                    }
                    Text(
                        text = headerText,
                        style = MaterialTheme.typography.titleSmall,
                        color = bannerAccent,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    val subtitleText = when {
                        directEnabled ->
                            "Logging in directly from your phone via Telegram MTProto."
                        connectedReady ->
                            "Hosted backend ${backendHealth!!.baseUrl}. Uploads and channel storage run directly from your device."
                        backendHealth?.errorMessage != null -> backendHealth.errorMessage
                        else ->
                            "Using ${connectionConfig.effectiveServerUrl}. After login, uploads run directly from your device."
                    }
                    Text(
                        text = subtitleText,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
                IconButton(
                    onClick = { settingsExpanded = !settingsExpanded },
                    modifier = Modifier.testTag("toggle_connection_settings")
                ) {
                    Icon(
                        imageVector = if (settingsExpanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                        contentDescription = if (settingsExpanded) "Hide advanced settings" else "Advanced settings"
                    )
                }
            }

            if (!directEnabled && backendHealth?.reachable == false) {
                OutlinedButton(
                    enabled = !probeBusy,
                    onClick = { onTestConnection(serverUrlInput) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .testTag("retry_backend_health_button")
                ) {
                    if (probeBusy) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            strokeWidth = 2.dp
                        )
                        Spacer(Modifier.width(8.dp))
                        Text("Checking Server...")
                    } else {
                        Icon(
                            imageVector = Icons.Outlined.Refresh,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(Modifier.width(6.dp))
                        Text("Wake & Test Auth Server")
                    }
                }
            }

            AnimatedVisibility(visible = settingsExpanded) {
                Surface(
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, ext.cardBorder)
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Direct On-Device Login",
                                    style = MaterialTheme.typography.labelLarge
                                )
                                Text(
                                    text = "Optional: sign in with your own my.telegram.org API ID & Hash directly from this phone.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = ext.mutedText
                                )
                            }
                            Switch(
                                checked = directEnabled,
                                onCheckedChange = { directEnabled = it },
                                modifier = Modifier.testTag("direct_login_switch")
                            )
                        }

                        if (!directEnabled) {
                            OutlinedTextField(
                                value = serverUrlInput,
                                onValueChange = { serverUrlInput = it },
                                label = { Text("Auth Server URL") },
                                placeholder = { Text(BackendAuthClient.DEFAULT_BACKEND_URL) },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .testTag("backend_url_input")
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedButton(
                                    enabled = !probeBusy,
                                    onClick = {
                                        serverUrlInput = BackendAuthClient.DEFAULT_BACKEND_URL
                                        onSaveSettings(
                                            BackendAuthClient.DEFAULT_BACKEND_URL,
                                            false,
                                            directApiId,
                                            directApiHash
                                        )
                                    },
                                    modifier = Modifier
                                        .heightIn(min = 48.dp)
                                        .testTag("reset_default_backend_button")
                                ) {
                                    Text("Use Default")
                                }
                                Button(
                                    enabled = !probeBusy && serverUrlInput.isNotBlank(),
                                    onClick = {
                                        onSaveSettings(
                                            serverUrlInput,
                                            false,
                                            directApiId,
                                            directApiHash
                                        )
                                    },
                                    modifier = Modifier
                                        .weight(1f)
                                        .heightIn(min = 48.dp)
                                        .testTag("save_and_test_backend_button")
                                ) {
                                    Text("Save & Test")
                                }
                            }
                        } else {
                            OutlinedTextField(
                                value = directApiId,
                                onValueChange = { directApiId = it.filter(Char::isDigit) },
                                label = { Text("Telegram API ID") },
                                placeholder = { Text("12345678") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .testTag("direct_api_id_input")
                            )
                            OutlinedTextField(
                                value = directApiHash,
                                onValueChange = { directApiHash = it },
                                label = { Text("Telegram API Hash") },
                                placeholder = { Text("32-character hex hash from my.telegram.org") },
                                singleLine = true,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .testTag("direct_api_hash_input")
                            )
                            Button(
                                enabled = (directApiId.trim().toIntOrNull() ?: 0) > 0 &&
                                    directApiHash.trim().length >= 16,
                                onClick = {
                                    onSaveSettings(
                                        serverUrlInput,
                                        true,
                                        directApiId,
                                        directApiHash
                                    )
                                },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                                    .testTag("save_direct_login_button")
                            ) {
                                Text("Save Direct Login Settings")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PhoneEntryCard(
    initialPhone: String,
    busy: Boolean,
    canSubmit: Boolean,
    isDirectMode: Boolean,
    onSubmit: (String) -> Unit
) {
    val ext = LocalTeleVaultColors.current
    var phone by remember(initialPhone) { mutableStateOf(initialPhone) }

    Surface(
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, ext.cardBorder)
    ) {
        Column(
            modifier = Modifier.padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.PhoneAndroid, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(8.dp))
                Text("Step 1 · Telegram Phone Login", style = MaterialTheme.typography.titleMedium)
            }
            Text(
                text = if (isDirectMode) {
                    "Enter your Telegram phone number with country code to receive a one-time code directly on this device."
                } else {
                    "Enter your Telegram phone number with country code. Telegram will send a one-time verification code to your app or SMS."
                },
                style = MaterialTheme.typography.bodySmall,
                color = ext.mutedText
            )
            OutlinedTextField(
                value = phone,
                onValueChange = { phone = it },
                label = { Text("Phone Number") },
                placeholder = { Text("+15550102345") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("phone_number_input")
            )
            Button(
                enabled = !busy && canSubmit && phone.isNotBlank(),
                onClick = { onSubmit(phone) },
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 50.dp)
                    .testTag("send_phone_code_button")
            ) {
                if (busy) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(20.dp),
                        color = MaterialTheme.colorScheme.onPrimary,
                        strokeWidth = 2.dp
                    )
                } else {
                    Text("Send Verification Code")
                }
            }
        }
    }
}

@Composable
private fun OtpVerificationCard(
    step: OnboardingStep.CodeVerification,
    busy: Boolean,
    onVerify: (String) -> Unit,
    onResend: () -> Unit,
    onChangePhone: () -> Unit
) {
    val ext = LocalTeleVaultColors.current
    var code by remember { mutableStateOf("") }
    var remainingSec by remember(step.authTxId, step.phoneCodeHash, step.timeoutSeconds) {
        mutableIntStateOf(step.timeoutSeconds.coerceIn(10, 300))
    }

    LaunchedEffect(step.authTxId, step.phoneCodeHash) {
        while (remainingSec > 0) {
            delay(1_000L)
            remainingSec = (remainingSec - 1).coerceAtLeast(0)
        }
    }

    val channelLabel = when (step.deliveryChannel) {
        CodeDeliveryChannel.TELEGRAM_APP -> "Check your Telegram app messages for the code"
        CodeDeliveryChannel.SMS -> "SMS verification code sent"
        CodeDeliveryChannel.CALL -> "Telegram phone call code initiated"
        CodeDeliveryChannel.EMAIL -> "Verification code sent to your Telegram login email"
        CodeDeliveryChannel.UNKNOWN -> "Code sent to ${step.phone} via Telegram"
    }

    Surface(
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, ext.cardBorder)
    ) {
        Column(
            modifier = Modifier.padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Pin, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(8.dp))
                Text("Step 2 · Verification Code", style = MaterialTheme.typography.titleMedium)
            }
            Text(
                text = step.deliveryHint ?: "$channelLabel (${step.phone}).",
                style = MaterialTheme.typography.bodySmall,
                color = ext.mutedText
            )
            OutlinedTextField(
                value = code,
                onValueChange = { code = it.filter { ch -> ch.isDigit() }.take(8) },
                label = { Text("5-Digit Login Code") },
                placeholder = { Text("12345") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("otp_code_input")
            )
            Button(
                enabled = !busy && code.length >= 4,
                onClick = { onVerify(code) },
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 50.dp)
                    .testTag("verify_otp_button")
            ) {
                if (busy) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(20.dp),
                        color = MaterialTheme.colorScheme.onPrimary,
                        strokeWidth = 2.dp
                    )
                } else {
                    Text("Verify & Continue")
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                TextButton(
                    enabled = !busy && remainingSec == 0,
                    onClick = onResend,
                    modifier = Modifier.testTag("resend_otp_button")
                ) {
                    Text(
                        if (remainingSec > 0) "Resend in ${remainingSec}s" else "Resend Code"
                    )
                }
                TextButton(
                    enabled = !busy,
                    onClick = onChangePhone,
                    modifier = Modifier.testTag("change_phone_button")
                ) {
                    Text("Change Phone")
                }
            }
        }
    }
}

@Composable
private fun TwoFactorCard(
    phone: String,
    busy: Boolean,
    onUnlock: (String) -> Unit,
    onChangePhone: () -> Unit
) {
    val ext = LocalTeleVaultColors.current
    var password by remember { mutableStateOf("") }
    var visible by remember { mutableStateOf(false) }

    Surface(
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, ext.cardBorder)
    ) {
        Column(
            modifier = Modifier.padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Lock, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(8.dp))
                Text("Two-Step Verification", style = MaterialTheme.typography.titleMedium)
            }
            Text(
                text = "Your account ($phone) has Two-Step Verification enabled. Enter your cloud password to continue.",
                style = MaterialTheme.typography.bodySmall,
                color = ext.mutedText
            )
            OutlinedTextField(
                value = password,
                onValueChange = { password = it },
                label = { Text("Telegram 2FA Password") },
                singleLine = true,
                visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
                trailingIcon = {
                    IconButton(onClick = { visible = !visible }) {
                        Icon(
                            if (visible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = if (visible) "Hide password" else "Show password"
                        )
                    }
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("two_factor_password_input")
            )
            Button(
                enabled = !busy && password.isNotBlank(),
                onClick = { onUnlock(password) },
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 50.dp)
                    .testTag("verify_two_factor_button")
            ) {
                if (busy) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(20.dp),
                        color = MaterialTheme.colorScheme.onPrimary,
                        strokeWidth = 2.dp
                    )
                } else {
                    Text("Unlock Telegram Account")
                }
            }
            TextButton(
                enabled = !busy,
                onClick = onChangePhone,
                modifier = Modifier.align(Alignment.End)
            ) {
                Text("Use Different Phone Number")
            }
        }
    }
}

@Composable
private fun PrivateChannelSetupCard(
    step: OnboardingStep.ChannelSetup,
    busy: Boolean,
    onCreateChannel: (String) -> Unit,
    onSelectExisting: (DiscoveredChannel) -> Unit,
    onRefreshChannels: () -> Unit
) {
    val ext = LocalTeleVaultColors.current
    var channelName by remember(step.suggestedTitle) { mutableStateOf(step.suggestedTitle) }

    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (step.matchedChannel != null) {
            Surface(
                shape = MaterialTheme.shapes.large,
                color = ext.emeraldBg,
                border = BorderStroke(1.dp, ext.emeraldBorder)
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = ext.emeraldText)
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = "Existing Private Vault Detected",
                            style = MaterialTheme.typography.titleMedium,
                            color = ext.emeraldText
                        )
                    }
                    Text(
                        text = "Found \"${step.matchedChannel.title}\" on your Telegram account. Reconnect it to sync your existing photos, videos, docs, audio, and folders.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Button(
                        enabled = !busy,
                        onClick = { onSelectExisting(step.matchedChannel) },
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .testTag("reconnect_detected_channel_button")
                    ) {
                        if (busy) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                color = MaterialTheme.colorScheme.onPrimary,
                                strokeWidth = 2.dp
                            )
                        } else {
                            Text("Reconnect \"${step.matchedChannel.title}\"")
                        }
                    }
                }
            }
        }

        Surface(
            shape = MaterialTheme.shapes.large,
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, ext.cardBorder)
        ) {
            Column(
                modifier = Modifier.padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.AddCircleOutline, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    Spacer(Modifier.width(8.dp))
                    Text("Create Default Private Channel", style = MaterialTheme.typography.titleMedium)
                }
                Text(
                    text = "Confirm or customize your private Telegram channel name below. Only you can access this private broadcast channel to store photos, videos, documents, audio, and folders.",
                    style = MaterialTheme.typography.bodySmall,
                    color = ext.mutedText
                )
                OutlinedTextField(
                    value = channelName,
                    onValueChange = { channelName = it },
                    label = { Text("Private Channel Name") },
                    placeholder = { Text("My Cloud Storage") },
                    singleLine = true,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("default_channel_name_input")
                )
                Button(
                    enabled = !busy && channelName.isNotBlank(),
                    onClick = { onCreateChannel(channelName) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 50.dp)
                        .testTag("create_private_channel_button")
                ) {
                    if (busy) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(20.dp),
                            color = MaterialTheme.colorScheme.onPrimary,
                            strokeWidth = 2.dp
                        )
                    } else {
                        Text("Create Private Channel")
                    }
                }
            }
        }

        OutlinedButton(
            enabled = !busy,
            onClick = onRefreshChannels,
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .testTag("refresh_channels_button")
        ) {
            Icon(
                imageVector = Icons.Outlined.Refresh,
                contentDescription = null,
                modifier = Modifier.size(18.dp)
            )
            Spacer(Modifier.width(8.dp))
            Text("Refresh Existing Channels")
        }

        val others = step.existingChannels.filter { it.channelId != step.matchedChannel?.channelId }
        if (others.isNotEmpty()) {
            Surface(
                shape = MaterialTheme.shapes.large,
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, ext.cardBorder)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text(
                        text = "Other Owned Private Channels",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold
                    )
                    Spacer(Modifier.height(8.dp))
                    others.forEachIndexed { idx, ch ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !busy) { onSelectExisting(ch) }
                                .padding(vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(ch.title, style = MaterialTheme.typography.bodyLarge)
                                Text(
                                    text = "Private Channel · ${ch.channelId}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = ext.mutedText
                                )
                            }
                            OutlinedButton(
                                enabled = !busy,
                                onClick = { onSelectExisting(ch) }
                            ) {
                                Text("Use")
                            }
                        }
                        if (idx < others.lastIndex) HorizontalDivider(color = ext.cardBorder)
                    }
                }
            }
        }
    }
}
