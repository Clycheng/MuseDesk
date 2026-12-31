package cc.musedesk.app

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

internal data class HttpOrigin(val scheme: String, val host: String, val effectivePort: Int)

internal object ServerUrlHostAndFilenameHelper {

    private const val MAX_FILENAME_LENGTH = 120
    private val CONTROL_OR_WHITESPACE = Regex("[\\u0000-\\u001F\\u007F\\s]")
    private val SAFE_HOST_PATTERN = Regex("^[a-zA-Z0-9.-]+$")
    private val IPV4_PATTERN = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")
    private val ILLEGAL_FILENAME_CHARS = Regex("[\\\\/:*?\"<>|\\u0000-\\u001F\\u007F]")

    fun hasControlOrWhitespace(text: String): Boolean = CONTROL_OR_WHITESPACE.containsMatchIn(text)

    fun isPrivateOrLocalHost(host: String): Boolean {
        val normalized = host.trim().lowercase(Locale.ROOT).removePrefix("[").removeSuffix("]")
        if (normalized.isEmpty()) return false
        if (normalized == "localhost" || normalized == "::1") return true
        if (normalized.endsWith(".localhost") && normalized.length > ".localhost".length) return true
        if (normalized.endsWith(".local") && normalized.length > ".local".length) return true

        val ipv4 = parseIpv4(normalized) ?: return false
        val (a, b, _, _) = ipv4
        return when {
            a == 127 -> true
            a == 10 -> true
            a == 192 && b == 168 -> true
            a == 172 && b in 16..31 -> true
            else -> false
        }
    }

    fun parseHttpOrigin(raw: String?): HttpOrigin? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty() || CONTROL_OR_WHITESPACE.containsMatchIn(trimmed)) return null
        val uri = try {
            URI(trimmed)
        } catch (_: URISyntaxException) {
            return null
        }
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
        if (scheme != "https" && scheme != "http") return null
        if (uri.rawUserInfo != null || uri.rawAuthority?.contains('@') == true) return null
        val host = uri.host?.lowercase(Locale.ROOT) ?: return null
        if (!isValidHostSyntax(host)) return null
        val port = uri.port
        if (port != -1 && port !in 1..65535) return null
        val effectivePort = when {
            port != -1 -> port
            scheme == "https" -> 443
            else -> 80
        }
        return HttpOrigin(scheme, host, effectivePort)
    }

    fun isValidHostSyntax(host: String): Boolean {
        if (host.startsWith("[") && host.endsWith("]")) {
            val inner = host.substring(1, host.length - 1)
            return inner.isNotEmpty() && inner.all { it in "0123456789abcdefABCDEF:." }
        }
        if (host.startsWith(".") || host.endsWith(".") || host.contains("..")) return false
        if (!SAFE_HOST_PATTERN.matches(host)) return false
        val labels = host.split('.')
        return labels.all { label ->
            label.isNotEmpty() && !label.startsWith("-") && !label.endsWith("-")
        }
    }

    fun hasInvalidPortSuffix(rawAuthority: String): Boolean {
        val hostPort = if (rawAuthority.startsWith("[")) {
            val closeIdx = rawAuthority.indexOf(']')
            if (closeIdx == -1) return true
            rawAuthority.substring(closeIdx + 1)
        } else {
            val colonIdx = rawAuthority.indexOf(':')
            if (colonIdx == -1) return false
            rawAuthority.substring(colonIdx)
        }
        if (hostPort.isEmpty()) return false
        if (!hostPort.startsWith(":")) return true
        val digits = hostPort.substring(1)
        if (digits.isEmpty() || !digits.all { it.isDigit() }) return true
        val parsed = digits.toIntOrNull() ?: return true
        return parsed !in 1..65535
    }

    fun parseIpv4(host: String): List<Int>? {
        val match = IPV4_PATTERN.matchEntire(host) ?: return null
        val octets = match.groupValues.drop(1).map { part ->
            if (part.length > 1 && part.startsWith("0")) return null
            part.toIntOrNull() ?: return null
        }
        return if (octets.all { it in 0..255 }) octets else null
    }

    fun sanitizeFilename(raw: String?, fallback: String = "download"): String {
        val baseFallback = fallback.ifBlank { "download" }
        val input = raw?.trim().orEmpty()
        if (input.isEmpty()) return baseFallback

        val leaf = input.substringAfterLast('/').substringAfterLast('\\')
        var cleaned = ILLEGAL_FILENAME_CHARS.replace(leaf, "_").trim().trimStart('.')
        while (cleaned.contains("..")) {
            cleaned = cleaned.replace("..", "_")
        }
        cleaned = cleaned.trim().trimStart('.')

        if (cleaned.isEmpty() || cleaned.all { it == '_' || it == '.' }) return baseFallback
        if (cleaned.length <= MAX_FILENAME_LENGTH) return cleaned

        val dotIndex = cleaned.lastIndexOf('.')
        return if (dotIndex in 1 until cleaned.length - 1 && cleaned.length - dotIndex <= 12) {
            val ext = cleaned.substring(dotIndex)
            val stemMax = (MAX_FILENAME_LENGTH - ext.length).coerceAtLeast(1)
            cleaned.substring(0, stemMax) + ext
        } else {
            cleaned.substring(0, MAX_FILENAME_LENGTH)
        }
    }
}
