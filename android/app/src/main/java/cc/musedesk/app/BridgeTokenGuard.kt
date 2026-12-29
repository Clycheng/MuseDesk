package cc.musedesk.app

import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Generates and validates per-session high-entropy hex tokens injected exclusively into
 * the authorized MuseDesk document origin, preventing sandboxed srcDoc/cross-origin iframes
 * from invoking privileged @JavascriptInterface methods.
 */
class BridgeTokenGuard(
    private val secureRandom: SecureRandom = SecureRandom()
) {

    @Volatile
    private var activeToken: String = generateToken()

    fun currentToken(): String = activeToken

    fun rotate(): String {
        val next = generateToken()
        activeToken = next
        return next
    }

    fun isValid(candidate: String?): Boolean {
        if (candidate.isNullOrEmpty()) return false
        val expected = activeToken
        if (expected.isEmpty()) return false
        return MessageDigest.isEqual(
            expected.toByteArray(Charsets.UTF_8),
            candidate.toByteArray(Charsets.UTF_8)
        )
    }

    private fun generateToken(): String {
        val bytes = ByteArray(TOKEN_BYTE_LENGTH)
        secureRandom.nextBytes(bytes)
        val hex = CharArray(bytes.size * 2)
        for (i in bytes.indices) {
            val value = bytes[i].toInt() and 0xFF
            hex[i * 2] = HEX_CHARS[value ushr 4]
            hex[i * 2 + 1] = HEX_CHARS[value and 0x0F]
        }
        return String(hex)
    }

    companion object {
        private const val TOKEN_BYTE_LENGTH = 32
        private val HEX_CHARS = "0123456789abcdef".toCharArray()
    }
}
