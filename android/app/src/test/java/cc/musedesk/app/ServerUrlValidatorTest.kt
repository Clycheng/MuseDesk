package cc.musedesk.app

import cc.musedesk.app.ServerUrlValidator.ValidationError
import cc.musedesk.app.ServerUrlValidator.ValidationResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerUrlValidatorTest {

    @Test
    fun `accepts default and valid HTTPS URLs with normalization`() {
        assertEquals(
            ValidationResult.Valid("https://musedesk.cc/app"),
            ServerUrlValidator.validateAndNormalize("https://musedesk.cc/app")
        )
        assertEquals(
            ValidationResult.Valid("https://musedesk.cc/app?tab=chat"),
            ServerUrlValidator.validateAndNormalize("  HTTPS://MuseDesk.CC:443/app?tab=chat  ")
        )
        assertEquals(
            ValidationResult.Valid("https://workspace.example.com:8443/app"),
            ServerUrlValidator.validateAndNormalize("https://workspace.example.com:8443/app")
        )
    }

    @Test
    fun `accepts private LAN and localhost HTTP URLs for self-hosted users`() {
        val allowed = listOf(
            "http://localhost:8787" to "http://localhost:8787",
            "http://LOCALHOST:80/app" to "http://localhost/app",
            "http://127.0.0.1:8787/app" to "http://127.0.0.1:8787/app",
            "http://10.0.0.5:3000" to "http://10.0.0.5:3000",
            "http://192.168.1.42:8787/app" to "http://192.168.1.42:8787/app",
            "http://172.16.0.1:8080" to "http://172.16.0.1:8080",
            "http://172.31.255.254:8080" to "http://172.31.255.254:8080",
            "http://macbook.local:8787" to "http://macbook.local:8787",
            "http://[::1]:8787" to "http://[::1]:8787"
        )
        for ((input, expected) in allowed) {
            assertEquals(
                "Expected valid for $input",
                ValidationResult.Valid(expected),
                ServerUrlValidator.validateAndNormalize(input)
            )
        }
    }

    @Test
    fun `rejects public plaintext HTTP URLs`() {
        val rejected = listOf(
            "http://musedesk.cc/app",
            "http://example.com",
            "http://8.8.8.8:8080",
            "http://172.15.255.254",
            "http://172.32.0.1",
            "http://192.169.1.1",
            "http://11.0.0.1",
            "http://local.example.com"
        )
        for (url in rejected) {
            assertEquals(
                "Expected CLEARTEXT_PUBLIC_HOST_NOT_ALLOWED for $url",
                ValidationResult.Invalid(ValidationError.CLEARTEXT_PUBLIC_HOST_NOT_ALLOWED),
                ServerUrlValidator.validateAndNormalize(url)
            )
        }
    }

    @Test
    fun `rejects dangerous and unsupported schemes`() {
        val dangerous = listOf(
            "javascript:alert(1)",
            "JAVASCRIPT:void(0)",
            "file:///etc/passwd",
            "content://media/external/images/1",
            "data:text/html,<script>alert(1)</script>",
            "blob:https://musedesk.cc/550e8400-e29b-41d4-a716-446655440000",
            "ftp://musedesk.cc/file",
            "intent://scan/#Intent;end",
            "musedesk.cc/app"
        )
        for (url in dangerous) {
            assertEquals(
                "Expected UNSUPPORTED_SCHEME for $url",
                ValidationResult.Invalid(ValidationError.UNSUPPORTED_SCHEME),
                ServerUrlValidator.validateAndNormalize(url)
            )
        }
    }

    @Test
    fun `rejects credentials, empty, malformed URLs, and invalid ports`() {
        assertEquals(
            ValidationResult.Invalid(ValidationError.EMPTY),
            ServerUrlValidator.validateAndNormalize("   ")
        )
        assertEquals(
            ValidationResult.Invalid(ValidationError.CREDENTIALS_NOT_ALLOWED),
            ServerUrlValidator.validateAndNormalize("https://user:pass@musedesk.cc/app")
        )
        assertEquals(
            ValidationResult.Invalid(ValidationError.CREDENTIALS_NOT_ALLOWED),
            ServerUrlValidator.validateAndNormalize("http://admin@192.168.1.10:8787")
        )
        assertEquals(
            ValidationResult.Invalid(ValidationError.MISSING_HOST),
            ServerUrlValidator.validateAndNormalize("https:///app")
        )
        assertEquals(
            ValidationResult.Invalid(ValidationError.MALFORMED_URL),
            ServerUrlValidator.validateAndNormalize("https://musedesk.cc/a b")
        )
        assertEquals(
            ValidationResult.Invalid(ValidationError.INVALID_PORT),
            ServerUrlValidator.validateAndNormalize("https://musedesk.cc:70000/app")
        )
        assertEquals(
            ValidationResult.Invalid(ValidationError.INVALID_PORT),
            ServerUrlValidator.validateAndNormalize("https://musedesk.cc:0/app")
        )
    }

    @Test
    fun `validates same-origin matching accurately`() {
        assertTrue(
            ServerUrlValidator.isSameOrigin(
                "https://musedesk.cc/app",
                "https://MUSEDESK.CC:443/chat/123?foo=bar"
            )
        )
        assertTrue(
            ServerUrlValidator.isSameOrigin(
                "http://192.168.1.50:8787/app",
                "http://192.168.1.50:8787/api/files/1"
            )
        )
        assertTrue(
            ServerUrlValidator.isSameOrigin(
                "http://localhost/app",
                "http://localhost:80/settings"
            )
        )

        assertFalse(
            ServerUrlValidator.isSameOrigin(
                "https://musedesk.cc/app",
                "http://musedesk.cc/app"
            )
        )
        assertFalse(
            ServerUrlValidator.isSameOrigin(
                "https://musedesk.cc/app",
                "https://evil.musedesk.cc/app"
            )
        )
        assertFalse(
            ServerUrlValidator.isSameOrigin(
                "https://musedesk.cc/app",
                "https://musedesk.cc:8443/app"
            )
        )
        assertFalse(
            ServerUrlValidator.isSameOrigin(
                "https://musedesk.cc/app",
                "javascript:alert(1)"
            )
        )
        assertFalse(
            ServerUrlValidator.isSameOrigin(
                "https://musedesk.cc/app",
                "https://user@musedesk.cc/app"
            )
        )
    }

    @Test
    fun `extracts canonical HTTP(S) origins and rejects unsafe URLs`() {
        assertEquals("https://musedesk.cc", ServerUrlValidator.extractOrigin("https://musedesk.cc/app?tab=chat"))
        assertEquals("https://musedesk.cc", ServerUrlValidator.extractOrigin("HTTPS://MUSEDESK.CC:443/app"))
        assertEquals(
            "https://workspace.example.com:8443",
            ServerUrlValidator.extractOrigin("https://workspace.example.com:8443/app")
        )
        assertEquals("http://localhost", ServerUrlValidator.extractOrigin("http://LOCALHOST:80/app"))
        assertEquals("http://192.168.1.42:8787", ServerUrlValidator.extractOrigin("http://192.168.1.42:8787/app"))
        assertEquals("http://[::1]:8787", ServerUrlValidator.extractOrigin("http://[::1]:8787/app"))

        val rejected = listOf(
            null,
            "",
            "   ",
            "about:srcdoc",
            "about:blank",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,<h1>hi</h1>",
            "https://user:pass@musedesk.cc/app"
        )
        for (url in rejected) {
            assertEquals("Expected null origin for $url", null, ServerUrlValidator.extractOrigin(url))
        }
    }

    @Test
    fun `sanitizes filenames against traversal and illegal characters`() {
        assertEquals("report.pdf", ServerUrlValidator.sanitizeFilename("../../etc/report.pdf"))
        assertEquals("secret.txt", ServerUrlValidator.sanitizeFilename("C:\\Users\\test\\secret.txt"))
        assertEquals("a_b_c.png", ServerUrlValidator.sanitizeFilename("a:b*c.png"))
        assertEquals("hidden", ServerUrlValidator.sanitizeFilename("...hidden"))
        assertEquals("foo_bar.pdf", ServerUrlValidator.sanitizeFilename("foo..bar.pdf"))
        assertEquals("fallback.bin", ServerUrlValidator.sanitizeFilename("..", "fallback.bin"))
        assertEquals("fallback.bin", ServerUrlValidator.sanitizeFilename(":::", "fallback.bin"))
        assertEquals("fallback.bin", ServerUrlValidator.sanitizeFilename("   ", "fallback.bin"))

        val longName = "a".repeat(150) + ".markdown"
        val sanitized = ServerUrlValidator.sanitizeFilename(longName)
        assertTrue(sanitized.length <= 120)
        assertTrue(sanitized.endsWith(".markdown"))
    }

    @Test
    fun `builds validated API base URL and authenticated WebSocket URL`() {
        assertEquals("https://musedesk.cc", ServerUrlValidator.toApiBaseUrl("https://musedesk.cc/app"))
        assertEquals("http://192.168.1.50:8787", ServerUrlValidator.toApiBaseUrl("http://192.168.1.50:8787/app"))
        assertEquals(null, ServerUrlValidator.toApiBaseUrl("http://musedesk.cc"))

        assertEquals(
            "wss://musedesk.cc/ws/client?hostId=host-1&token=jwt-abc&membershipId=mem-9",
            ServerUrlValidator.toClientWsUrl("https://musedesk.cc/app", "host-1", "jwt-abc", "mem-9")
        )
        assertEquals(
            "ws://192.168.1.50:8787/ws/client?hostId=host-2",
            ServerUrlValidator.toClientWsUrl("http://192.168.1.50:8787", "host-2", "", "")
        )
        assertEquals(null, ServerUrlValidator.toClientWsUrl("https://musedesk.cc", "  ", "tok"))
    }
}
