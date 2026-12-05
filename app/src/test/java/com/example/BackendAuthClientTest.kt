package com.example

import com.example.data.remote.BackendAuthClient
import com.example.data.remote.CodeDeliveryChannel
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetSocketAddress

class BackendAuthClientTest {

    @Test
    fun defaultUrlAndNormalizationUseHostedRenderBackendCleanly() {
        assertEquals("https://televlatapp.onrender.com", BackendAuthClient.DEFAULT_BACKEND_URL)
        assertEquals("https://televlatapp.onrender.com", BackendAuthClient.configuredBuildBackendUrl())
        assertEquals(
            "https://televlatapp.onrender.com",
            BackendAuthClient.normalizeServerUrl("https://televlatapp.onrender.com/")
        )
        assertEquals(
            "https://televlatapp.onrender.com",
            BackendAuthClient.normalizeServerUrl("televlatapp.onrender.com/")
        )
        assertEquals("", BackendAuthClient.normalizeServerUrl("YOUR_BACKEND_AUTH_URL"))
        assertEquals("+14155550101", BackendAuthClient.normalizePhoneNumber("+1 (415) 555-0101"))
    }

    @Test
    fun checkHealthVerifiesServiceIdentityAndResendFallsBackToSendCodeOn404() = runTest {
        val decoyServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        decoyServer.createContext("/health") { ex ->
            val body = """{"ok":true,"service":"other-service"}""".toByteArray(Charsets.UTF_8)
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        decoyServer.start()

        val authServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        var sendCodeCalls = 0
        authServer.createContext("/health") { ex ->
            val body = """{"ok":true,"service":"televault-auth-backend","telegramConfigured":true}"""
                .toByteArray(Charsets.UTF_8)
            ex.responseHeaders.add("Content-Type", "application/json")
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        authServer.createContext("/auth/send-code") { ex ->
            sendCodeCalls++
            val body = """
                {
                  "authTxId": "tx_hosted_1",
                  "phoneCodeHash": "hash_hosted_1",
                  "deliveryType": "app",
                  "isCodeViaApp": true,
                  "timeoutSeconds": 45
                }
            """.trimIndent().toByteArray(Charsets.UTF_8)
            ex.responseHeaders.add("Content-Type", "application/json")
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        authServer.createContext("/auth/resend-code") { ex ->
            val body = """{"code":"NOT_FOUND","message":"Route not found."}""".toByteArray(Charsets.UTF_8)
            ex.sendResponseHeaders(404, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        authServer.start()

        try {
            val client = BackendAuthClient()
            val decoyUrl = "http://127.0.0.1:${decoyServer.address.port}"
            val authUrl = "http://127.0.0.1:${authServer.address.port}"

            val decoyHealth = client.checkHealth(decoyUrl)
            assertFalse(decoyHealth.reachable)

            val hostedHealth = client.checkHealth(authUrl)
            assertTrue(hostedHealth.reachable)
            assertTrue(hostedHealth.telegramConfigured)

            val resend = client.resendPhoneCode(
                authTxId = "tx_hosted_1",
                phoneNumber = "+14155550101",
                phoneCodeHash = "hash_hosted_1",
                baseUrlOverride = authUrl
            )
            assertEquals("tx_hosted_1", resend.authTxId)
            assertEquals(CodeDeliveryChannel.TELEGRAM_APP, resend.deliveryChannel)
            assertEquals(1, sendCodeCalls)
        } finally {
            decoyServer.stop(0)
            authServer.stop(0)
        }
    }
}
