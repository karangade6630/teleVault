package com.example

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.data.local.PreferencesRepository
import com.example.data.local.VaultDatabase
import com.example.data.remote.BackendAuthClient
import com.example.data.remote.DiscoveredChannel
import com.example.data.remote.MtprotoException
import com.example.data.remote.TelegramMtprotoClient
import com.example.data.repository.PhoneLoginResult
import com.example.data.repository.VaultRepository
import com.example.data.security.SessionCryptoManager
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.net.InetSocketAddress
import java.util.Base64

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SessionAndChannelSetupTest {

    private var dbToClose: VaultDatabase? = null

    @After
    fun tearDown() {
        dbToClose?.close()
    }

    private class TestCryptoManager(
        var failDecrypt: Boolean = false
    ) : SessionCryptoManager() {
        override fun encrypt(plainText: String): String {
            if (plainText.isBlank()) return ""
            return "enc:" + Base64.getEncoder().encodeToString(plainText.toByteArray(Charsets.UTF_8))
        }

        override fun decrypt(encryptedPayload: String): String {
            if (failDecrypt || encryptedPayload.isBlank()) return ""
            val raw = encryptedPayload.removePrefix("enc:")
            return runCatching {
                String(Base64.getDecoder().decode(raw), Charsets.UTF_8)
            }.getOrDefault("")
        }
    }

    private fun buildRepo(
        context: Context,
        crypto: SessionCryptoManager = TestCryptoManager(),
        bridgeHandler: suspend (String, JsonObject) -> JsonObject
    ): Triple<VaultRepository, PreferencesRepository, TelegramMtprotoClient> {
        val db = Room.inMemoryDatabaseBuilder(context, VaultDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        dbToClose = db
        val prefs = PreferencesRepository(context)
        val mtproto = TelegramMtprotoClient(context, crypto, bridgeHandler)
        val repo = VaultRepository(
            context = context,
            dao = db.vaultDao(),
            prefs = prefs,
            backendAuthClient = BackendAuthClient(),
            mtprotoClient = mtproto
        )
        return Triple(repo, prefs, mtproto)
    }

    @Test
    fun backendOtpLoginPersistsRefreshedSessionAcrossRestartAndCreatesPrivateChannelWithoutRedundantRestore() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val prefsBaseline = PreferencesRepository(context)
        prefsBaseline.clearAccountAndChannel()

        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/auth/verify-code") { exchange ->
            val body = """
                {
                  "status": "AUTHORIZED",
                  "sessionString": "1TCP_RAW_SESSION",
                  "apiId": 2040,
                  "user": {
                    "userId": "777001",
                    "phone": "+14155550101",
                    "displayName": "Test User",
                    "username": "testuser",
                    "isPremium": false
                  }
                }
            """.trimIndent().toByteArray(Charsets.UTF_8)
            exchange.responseHeaders.add("Content-Type", "application/json")
            exchange.sendResponseHeaders(200, body.size.toLong())
            exchange.responseBody.use { it.write(body) }
        }
        server.start()

        try {
            val baseUrl = "http://127.0.0.1:${server.address.port}"
            val calls = mutableListOf<String>()
            val crypto = TestCryptoManager()
            val (repo1, prefs1, _) = buildRepo(context, crypto) { method, args ->
                calls += method
                when (method) {
                    "configure" -> buildJsonObject { put("ok", true) }
                    "restoreSession" -> {
                        val incoming = args["sessionString"]?.jsonPrimitive?.content.orEmpty()
                        assertEquals("1TCP_RAW_SESSION", incoming)
                        buildJsonObject {
                            put("authorized", true)
                            put("sessionString", "1WSS_NORMALIZED_SESSION")
                            put("user", buildJsonObject {
                                put("userId", "777001")
                                put("phone", "+14155550101")
                                put("displayName", "Test User")
                                put("username", "testuser")
                                put("isPremium", false)
                            })
                        }
                    }
                    "discoverStorageChannels" -> buildJsonObject {
                        put("channels", JsonArray(emptyList()))
                    }
                    "createStorageChannel" -> buildJsonObject {
                        put("channelId", "99112233")
                        put("accessHash", "4455667788")
                        put("title", args["title"]?.jsonPrimitive?.content ?: "My Cloud Storage")
                    }
                    else -> buildJsonObject {}
                }
            }

            repo1.saveAuthConnectionSettings(baseUrl, false, "", "")
            val loginRes = repo1.verifyCodeAndDiscover(
                authTxId = "tx_1",
                phoneNumber = "+14155550101",
                phoneCodeHash = "hash_1",
                code = "12345",
                isDirectMode = false
            )
            assertTrue(loginRes is PhoneLoginResult.SignedIn)

            val afterLoginCfg = prefs1.channelConfig.first()
            assertTrue(afterLoginCfg.isSignedIn)
            assertEquals("1WSS_NORMALIZED_SESSION", crypto.decrypt(afterLoginCfg.encryptedSession))
            assertEquals(2040, afterLoginCfg.apiId)

            // Now create a private channel on the already-hydrated bridge: should not run another restoreSession
            calls.clear()
            val createdCfg = repo1.createAndBindPrivateChannel("My Cloud Storage")
            assertEquals("99112233", createdCfg.channelId)
            assertEquals("4455667788", createdCfg.accessHash)
            assertEquals(listOf("createStorageChannel"), calls)

            // Simulate full cold app restart with a fresh VaultRepository + TelegramMtprotoClient
            val restartCalls = mutableListOf<String>()
            val (repo2, prefs2, _) = buildRepo(context, crypto) { method, args ->
                restartCalls += method
                when (method) {
                    "configure" -> buildJsonObject { put("ok", true) }
                    "restoreSession" -> {
                        assertEquals("1WSS_NORMALIZED_SESSION", args["sessionString"]?.jsonPrimitive?.content)
                        buildJsonObject {
                            put("authorized", true)
                            put("sessionString", "1WSS_NORMALIZED_SESSION")
                            put("user", buildJsonObject {
                                put("userId", "777001")
                                put("phone", "+14155550101")
                                put("displayName", "Test User Updated")
                                put("username", "testuser")
                                put("isPremium", true)
                            })
                        }
                    }
                    else -> buildJsonObject {}
                }
            }

            val restored = repo2.restoreSavedSessionIfPresent()
            assertNotNull(restored)
            assertTrue(restored!!.isConnected)
            assertEquals("99112233", restored.channelId)
            assertEquals("Test User Updated", prefs2.channelConfig.first().displayName)
            assertTrue(restartCalls.contains("restoreSession"))
        } finally {
            server.stop(0)
            prefsBaseline.clearAccountAndChannel()
        }
    }

    @Test
    fun transientTimeoutPreservesSavedSessionWhileSessionExpiredAndUnreadableCiphertextClearIt() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val crypto = TestCryptoManager()
        val (repo, prefs, mtproto) = buildRepo(context, crypto) { method, _ ->
            when (method) {
                "configure" -> buildJsonObject { put("ok", true) }
                "restoreSession" -> throw MtprotoException("NETWORK_TIMEOUT", null, "Timed out")
                else -> buildJsonObject {}
            }
        }
        prefs.clearAccountAndChannel()

        prefs.updateChannelConfig {
            it.copy(
                userId = "u1",
                phone = "+15550001111",
                apiId = 2040,
                encryptedSession = crypto.encrypt("1VALID_SESSION")
            )
        }

        // 1. Transient timeout must NOT log the user out
        val offlineRestore = repo.restoreSavedSessionIfPresent()
        assertNotNull(offlineRestore)
        assertTrue(prefs.channelConfig.first().isSignedIn)

        // 2. Explicit SESSION_EXPIRED must clear persisted session
        val (repoExpired, prefsExpired, _) = buildRepo(context, crypto) { method, _ ->
            when (method) {
                "configure" -> buildJsonObject { put("ok", true) }
                "restoreSession" -> buildJsonObject { put("authorized", false) }
                else -> buildJsonObject {}
            }
        }
        val expiredRestore = repoExpired.restoreSavedSessionIfPresent()
        assertNull(expiredRestore)
        assertFalse(prefsExpired.channelConfig.first().isSignedIn)
        assertFalse(mtproto.isBridgeSessionActive(2040))

        // 3. Undecryptable ciphertext returns hasValidSignedInSession() == false and clears stale config
        prefsExpired.updateChannelConfig {
            it.copy(
                userId = "u1",
                phone = "+15550001111",
                apiId = 2040,
                encryptedSession = "enc:corrupt"
            )
        }
        crypto.failDecrypt = true
        assertFalse(repoExpired.hasValidSignedInSession())
        assertFalse(prefsExpired.channelConfig.first().isSignedIn)
    }

    @Test
    fun createChannelRecoversFromColdTimeoutAndBindRollsBackHalfBoundChannelOnSyncFailure() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val crypto = TestCryptoManager()
        var restoreAttempts = 0
        val (repo, prefs, _) = buildRepo(context, crypto) { method, args ->
            when (method) {
                "configure" -> buildJsonObject { put("ok", true) }
                "restoreSession" -> {
                    restoreAttempts++
                    if (restoreAttempts == 1) {
                        throw MtprotoException("NETWORK_TIMEOUT", null, "First connect timed out")
                    }
                    buildJsonObject {
                        put("authorized", true)
                        put("sessionString", "1WSS_RECOVERED")
                        put("user", buildJsonObject { put("userId", "u2") })
                    }
                }
                "createStorageChannel" -> buildJsonObject {
                    put("channelId", "55501")
                    put("accessHash", "66602")
                    put("title", args["title"]?.jsonPrimitive?.content ?: "Vault")
                }
                "fetchChannelHistory" -> throw MtprotoException("NETWORK_TIMEOUT", null, "History fetch timed out")
                else -> buildJsonObject {}
            }
        }
        prefs.clearAccountAndChannel()
        prefs.updateChannelConfig {
            it.copy(
                userId = "u2",
                phone = "+15550002222",
                apiId = 2040,
                encryptedSession = crypto.encrypt("1TCP_COLD")
            )
        }

        // First attempt at ensureConfigured inside createPrivateStorageChannel times out,
        // recovery resets bridge, second attempt hydrates and creates channel cleanly once!
        val created = repo.createAndBindPrivateChannel("Vault")
        assertEquals("55501", created.channelId)
        assertEquals(2, restoreAttempts)
        assertEquals("1WSS_RECOVERED", crypto.decrypt(prefs.channelConfig.first().encryptedSession))

        // Now reset channel fields and test bindExistingPrivateChannel rollback on sync failure
        prefs.updateChannelConfig {
            it.copy(channelId = "", accessHash = "", channelTitle = "")
        }
        var bindError: Exception? = null
        try {
            repo.bindExistingPrivateChannel(
                DiscoveredChannel(
                    channelId = "8888",
                    accessHash = "9999",
                    title = "Old Vault"
                )
            )
        } catch (err: Exception) {
            bindError = err
        }
        assertNotNull(bindError)
        val afterFailedBind = prefs.channelConfig.first()
        assertTrue(afterFailedBind.isSignedIn)
        assertFalse(afterFailedBind.isConnected)
        assertEquals("", afterFailedBind.channelId)

        prefs.clearAccountAndChannel()
    }
}
