package com.example.data.remote

import com.example.BuildConfig
import com.example.util.runCatchingNonCancel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

enum class CodeDeliveryChannel {
    TELEGRAM_APP,
    SMS,
    CALL,
    EMAIL,
    UNKNOWN
}

data class BackendSendCodeResult(
    val authTxId: String,
    val phoneCodeHash: String,
    val deliveryChannel: CodeDeliveryChannel = CodeDeliveryChannel.UNKNOWN,
    val nextType: String? = null,
    val timeoutSeconds: Int = 60,
    val deliveryHint: String? = null,
    val isDirectMode: Boolean = false
)

data class BackendAuthorizedResult(
    val sessionString: String,
    val apiId: Int,
    val user: TelegramUserInfo
)

sealed class BackendVerifyCodeResult {
    data class RequiresPassword(val authTxId: String) : BackendVerifyCodeResult()
    data class Authorized(
        val sessionString: String,
        val apiId: Int,
        val user: TelegramUserInfo
    ) : BackendVerifyCodeResult()
}

sealed class SendCodeOutcome {
    data class CodeSent(val info: BackendSendCodeResult) : SendCodeOutcome()
    data class AlreadyAuthorized(val authorized: BackendAuthorizedResult) : SendCodeOutcome()
}

data class BackendHealthResult(
    val baseUrl: String,
    val reachable: Boolean,
    val telegramConfigured: Boolean = false,
    val errorMessage: String? = null,
    val latencyMs: Long = 0L
)

class BackendAuthClient {
    private val json = Json { ignoreUnknownKeys = true }

    companion object {
        const val DEFAULT_BACKEND_URL = "https://televlatapp.onrender.com"
        private const val EXPECTED_SERVICE_ID = "televault-auth-backend"

        fun configuredBuildBackendUrl(): String {
            val configured = try {
                BuildConfig.BACKEND_AUTH_URL
            } catch (_: Exception) {
                ""
            }
            if (configured.isNullOrBlank() || configured.contains("YOUR_", ignoreCase = true)) {
                return DEFAULT_BACKEND_URL
            }
            return normalizeServerUrl(configured).ifBlank { DEFAULT_BACKEND_URL }
        }

        fun normalizeServerUrl(rawUrl: String): String {
            val trimmed = rawUrl.trim()
            if (trimmed.isBlank() || trimmed.contains("YOUR_", ignoreCase = true)) {
                return ""
            }
            val withScheme = if (trimmed.startsWith("http://", ignoreCase = true) ||
                trimmed.startsWith("https://", ignoreCase = true)
            ) {
                trimmed
            } else {
                "https://$trimmed"
            }.trimEnd('/')

            return runCatchingNonCancel {
                val parsed = URL(withScheme)
                val host = parsed.host?.trim().orEmpty()
                if (host.isBlank()) return@runCatchingNonCancel ""
                val scheme = parsed.protocol.lowercase(Locale.US)
                val port = if (parsed.port > 0) ":${parsed.port}" else ""
                val basePath = parsed.path?.trimEnd('/').orEmpty()
                "$scheme://$host$port$basePath"
            }.getOrDefault(withScheme)
        }

        fun normalizePhoneNumber(rawPhone: String): String {
            val trimmed = rawPhone.trim()
            if (trimmed.isEmpty()) return ""
            val digits = trimmed.filter { it.isDigit() }
            if (digits.isEmpty()) return ""
            return "+$digits"
        }

        fun resolveDeliveryChannel(rawType: String?, isViaApp: Boolean?): CodeDeliveryChannel {
            if (isViaApp == true) return CodeDeliveryChannel.TELEGRAM_APP
            val t = rawType?.trim()?.lowercase(Locale.US).orEmpty()
            return when {
                t.contains("app") -> CodeDeliveryChannel.TELEGRAM_APP
                t.contains("sms") -> CodeDeliveryChannel.SMS
                t.contains("call") -> CodeDeliveryChannel.CALL
                t.contains("email") -> CodeDeliveryChannel.EMAIL
                else -> CodeDeliveryChannel.UNKNOWN
            }
        }
    }

    private fun resolvedBaseUrl(baseUrlOverride: String = ""): String {
        val overrideNormalized = normalizeServerUrl(baseUrlOverride)
        if (overrideNormalized.isNotBlank()) return overrideNormalized
        return configuredBuildBackendUrl()
    }

    fun isBackendConfigured(baseUrlOverride: String = ""): Boolean {
        return resolvedBaseUrl(baseUrlOverride).isNotBlank()
    }

    suspend fun checkHealth(
        baseUrl: String = DEFAULT_BACKEND_URL,
        connectTimeoutMs: Int = 25_000,
        readTimeoutMs: Int = 35_000
    ): BackendHealthResult = withContext(Dispatchers.IO) {
        val normalized = normalizeServerUrl(baseUrl).ifBlank { configuredBuildBackendUrl() }
        val startMs = System.currentTimeMillis()
        val endpoint = runCatchingNonCancel { URL("$normalized/health") }.getOrNull()
            ?: return@withContext BackendHealthResult(
                baseUrl = normalized,
                reachable = false,
                errorMessage = "Invalid server URL: $normalized"
            )

        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = connectTimeoutMs
            readTimeout = readTimeoutMs
            setRequestProperty("Accept", "application/json")
        }

        try {
            val status = conn.responseCode
            val rawBody = runCatchingNonCancel {
                val stream = if (status in 200..299) conn.inputStream else conn.errorStream
                stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            }.getOrDefault("")
            val latencyMs = (System.currentTimeMillis() - startMs).coerceAtLeast(1L)

            if (status !in 200..299) {
                return@withContext BackendHealthResult(
                    baseUrl = normalized,
                    reachable = false,
                    latencyMs = latencyMs,
                    errorMessage = "Auth server at $normalized responded HTTP $status."
                )
            }

            val obj = runCatchingNonCancel { json.parseToJsonElement(rawBody).jsonObject }.getOrNull()
            val ok = obj?.get("ok")?.jsonPrimitive?.booleanOrNull == true
            val service = obj?.get("service")?.jsonPrimitive?.content.orEmpty()
            if (!ok || service != EXPECTED_SERVICE_ID) {
                return@withContext BackendHealthResult(
                    baseUrl = normalized,
                    reachable = false,
                    latencyMs = latencyMs,
                    errorMessage = "Server responded, but it is not TeleVault Auth Backend ($service)."
                )
            }
            val telegramConfigured = obj["telegramConfigured"]?.jsonPrimitive?.booleanOrNull == true
            BackendHealthResult(
                baseUrl = normalized,
                reachable = true,
                telegramConfigured = telegramConfigured,
                latencyMs = latencyMs,
                errorMessage = if (!telegramConfigured) {
                    "Connected to auth server, but TELEGRAM_API_ID / TELEGRAM_API_HASH are missing on the server."
                } else {
                    null
                }
            )
        } catch (err: Exception) {
            if (err is CancellationException) throw err
            BackendHealthResult(
                baseUrl = normalized,
                reachable = false,
                errorMessage = "Could not reach auth server at $normalized (${err.message ?: "connection failed"})."
            )
        } finally {
            conn.disconnect()
        }
    }

    suspend fun sendPhoneCode(
        phoneNumber: String,
        forceSms: Boolean = false,
        baseUrlOverride: String = ""
    ): BackendSendCodeResult {
        val normalizedPhone = normalizePhoneNumber(phoneNumber).ifBlank { phoneNumber.trim() }
        val obj = postJson(
            path = "/auth/send-code",
            payload = buildJsonObject {
                put("phoneNumber", normalizedPhone)
                if (forceSms) put("forceSms", true)
            },
            baseUrlOverride = baseUrlOverride
        )
        return parseSendCodeResult(obj)
    }

    suspend fun resendPhoneCode(
        authTxId: String,
        phoneNumber: String,
        phoneCodeHash: String,
        baseUrlOverride: String = ""
    ): BackendSendCodeResult {
        val normalizedPhone = normalizePhoneNumber(phoneNumber).ifBlank { phoneNumber.trim() }
        return try {
            val obj = postJson(
                path = "/auth/resend-code",
                payload = buildJsonObject {
                    put("authTxId", authTxId.trim())
                    put("phoneNumber", normalizedPhone)
                    put("phoneCodeHash", phoneCodeHash.trim())
                },
                baseUrlOverride = baseUrlOverride
            )
            parseSendCodeResult(obj)
        } catch (err: MtprotoException) {
            if (err.code == "HTTP_404" || err.code == "NOT_FOUND") {
                sendPhoneCode(
                    phoneNumber = normalizedPhone,
                    forceSms = false,
                    baseUrlOverride = baseUrlOverride
                )
            } else {
                throw err
            }
        }
    }

    suspend fun verifyCode(
        authTxId: String,
        phoneNumber: String,
        phoneCodeHash: String,
        code: String,
        baseUrlOverride: String = ""
    ): BackendVerifyCodeResult {
        val normalizedPhone = normalizePhoneNumber(phoneNumber).ifBlank { phoneNumber.trim() }
        val obj = postJson(
            path = "/auth/verify-code",
            payload = buildJsonObject {
                put("authTxId", authTxId.trim())
                put("phoneNumber", normalizedPhone)
                put("phoneCodeHash", phoneCodeHash.trim())
                put("code", code.trim())
            },
            baseUrlOverride = baseUrlOverride
        )
        val requiresPassword = obj["requiresPassword"]?.jsonPrimitive?.booleanOrNull == true ||
            obj["status"]?.jsonPrimitive?.content.equals("REQUIRES_2FA", ignoreCase = true)
        if (requiresPassword) {
            val nextTxId = obj["authTxId"]?.jsonPrimitive?.content ?: authTxId
            return BackendVerifyCodeResult.RequiresPassword(authTxId = nextTxId)
        }
        val authorized = parseAuthorized(obj)
        return BackendVerifyCodeResult.Authorized(
            sessionString = authorized.sessionString,
            apiId = authorized.apiId,
            user = authorized.user
        )
    }

    suspend fun verifyTwoFactor(
        authTxId: String,
        password: String,
        baseUrlOverride: String = ""
    ): BackendAuthorizedResult {
        val obj = postJson(
            path = "/auth/verify-2fa",
            payload = buildJsonObject {
                put("authTxId", authTxId.trim())
                put("password", password)
            },
            baseUrlOverride = baseUrlOverride
        )
        return parseAuthorized(obj)
    }

    private fun parseSendCodeResult(obj: JsonObject): BackendSendCodeResult {
        val authTxId = obj["authTxId"]?.jsonPrimitive?.content.orEmpty()
        val phoneCodeHash = obj["phoneCodeHash"]?.jsonPrimitive?.content.orEmpty()
        if (authTxId.isBlank() || phoneCodeHash.isBlank()) {
            throw MtprotoException(
                code = "BACKEND_INVALID_RESPONSE",
                message = "Authentication server did not return a login transaction."
            )
        }
        val rawType = obj["deliveryType"]?.jsonPrimitive?.content
        val isViaApp = obj["isCodeViaApp"]?.jsonPrimitive?.booleanOrNull
        val nextType = obj["nextType"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
        val timeout = (obj["timeoutSeconds"]?.jsonPrimitive?.intOrNull ?: 60).coerceIn(10, 300)
        val deliveryHint = obj["deliveryHint"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
        return BackendSendCodeResult(
            authTxId = authTxId,
            phoneCodeHash = phoneCodeHash,
            deliveryChannel = resolveDeliveryChannel(rawType, isViaApp),
            nextType = nextType,
            timeoutSeconds = timeout,
            deliveryHint = deliveryHint,
            isDirectMode = false
        )
    }

    private fun parseAuthorized(obj: JsonObject): BackendAuthorizedResult {
        val sessionString = obj["sessionString"]?.jsonPrimitive?.content.orEmpty()
        val apiId = obj["apiId"]?.jsonPrimitive?.intOrNull ?: 0
        val userObj = obj["user"]?.jsonObject
        if (sessionString.isBlank() || apiId <= 0 || userObj == null) {
            throw MtprotoException(
                code = "BACKEND_INVALID_RESPONSE",
                message = "Authentication server returned an incomplete Telegram session."
            )
        }
        val uId = userObj["userId"]?.jsonPrimitive?.content ?: userObj["id"]?.jsonPrimitive?.content ?: ""
        val phoneNum = userObj["phone"]?.jsonPrimitive?.content ?: ""
        return BackendAuthorizedResult(
            sessionString = sessionString,
            apiId = apiId,
            user = TelegramUserInfo(
                userId = uId.ifBlank { phoneNum.ifBlank { "1" } },
                phone = phoneNum,
                displayName = userObj["displayName"]?.jsonPrimitive?.content ?: "Telegram User",
                username = userObj["username"]?.jsonPrimitive?.content ?: "",
                isPremium = userObj["isPremium"]?.jsonPrimitive?.booleanOrNull == true
            )
        )
    }

    private suspend fun postJson(
        path: String,
        payload: JsonObject,
        baseUrlOverride: String = ""
    ): JsonObject = withContext(Dispatchers.IO) {
        val baseUrl = resolvedBaseUrl(baseUrlOverride)
        val targetUrl = "$baseUrl$path"
        val endpoint = URL(targetUrl)
        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 30_000
            readTimeout = 45_000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            setRequestProperty("Accept", "application/json")
        }

        try {
            conn.outputStream.use { out ->
                out.write(payload.toString().toByteArray(Charsets.UTF_8))
            }
            val status = conn.responseCode
            val rawBody = runCatchingNonCancel {
                val stream = if (status in 200..299) conn.inputStream else conn.errorStream
                stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            }.getOrDefault("")

            if (status in 200..299) {
                return@withContext runCatchingNonCancel {
                    json.parseToJsonElement(rawBody).jsonObject
                }.getOrElse {
                    throw MtprotoException(
                        code = "BACKEND_INVALID_RESPONSE",
                        message = "Invalid JSON response from authentication server."
                    )
                }
            }

            val errorObj = runCatchingNonCancel {
                json.parseToJsonElement(rawBody).jsonObject
            }.getOrNull()

            val code = errorObj?.get("code")?.jsonPrimitive?.content ?: "HTTP_$status"
            val waitSeconds = errorObj?.get("waitSeconds")?.jsonPrimitive?.intOrNull
                ?: errorObj?.get("retryAfterSeconds")?.jsonPrimitive?.intOrNull
            val message = errorObj?.get("message")?.jsonPrimitive?.content
                ?: if (status == 429) {
                    "Too many login attempts. Please wait before trying again."
                } else {
                    "Authentication server returned HTTP $status."
                }
            throw MtprotoException(code = code, waitSeconds = waitSeconds, message = message)
        } catch (err: MtprotoException) {
            throw err
        } catch (err: IOException) {
            throw MtprotoException(
                code = "BACKEND_UNREACHABLE",
                message = "Could not reach authentication server at $baseUrl (${err.message ?: "network error"}). Please check your internet connection and retry."
            )
        } finally {
            conn.disconnect()
        }
    }
}
