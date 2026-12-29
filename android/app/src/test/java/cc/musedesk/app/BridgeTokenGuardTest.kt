package cc.musedesk.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeTokenGuardTest {

    private val hex64Pattern = Regex("^[0-9a-f]{64}$")

    @Test
    fun `generates 32-byte lowercase hex token and validates exact match`() {
        val guard = BridgeTokenGuard()
        val token = guard.currentToken()

        assertEquals(64, token.length)
        assertTrue("Expected 64-char lowercase hex token", hex64Pattern.matches(token))
        assertTrue(guard.isValid(token))
    }

    @Test
    fun `rejects missing, empty, mutated, uppercase, or padded tokens`() {
        val guard = BridgeTokenGuard()
        val token = guard.currentToken()
        val flippedLastChar = if (token.last() == 'a') 'b' else 'a'
        val mutated = token.dropLast(1) + flippedLastChar

        assertFalse(guard.isValid(null))
        assertFalse(guard.isValid(""))
        assertFalse(guard.isValid("   "))
        assertFalse(guard.isValid(mutated))
        assertFalse(guard.isValid(token.uppercase()))
        assertFalse(guard.isValid(" $token "))
        assertFalse(guard.isValid(token.substring(0, 32)))
        assertFalse(guard.isValid(token + "0"))
    }

    @Test
    fun `rotates token cleanly and immediately invalidates previous session token`() {
        val guard = BridgeTokenGuard()
        val first = guard.currentToken()
        val second = guard.rotate()

        assertNotEquals(first, second)
        assertTrue(hex64Pattern.matches(second))
        assertFalse(guard.isValid(first))
        assertTrue(guard.isValid(second))
        assertEquals(second, guard.currentToken())
    }
}
