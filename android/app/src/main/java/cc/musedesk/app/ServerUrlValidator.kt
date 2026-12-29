package cc.musedesk.app

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

/**
 * Pure Kotlin URL validator, origin matcher, and filename sanitizer.
 * Kept free of Android framework dependencies so it runs directly under JVM JUnit tests.
 */
object ServerUrlValidator {

    const val DEFAULT_SERVER_URL = "https://musedesk.cc"
    const val EXTRA_THREAD_ID = "extra_thread_id"

    private const val MAX_FILENAME_LENGTH = 120
    private val FORBIDDEN_SCHEMES = setOf(
        "javascript",
        "file",
        "content",
        "data",
        "blob",
        "about",
        "intent",
        "vbscript",
        "ftp",
        "mailto",
        "tel"
    )
    private val CONTROL_OR_WHITESPACE = Regex("[\\u0000-\\u001F\\u007F\\s]")
    private val SAFE_HOST_PATTERN = Regex("^[a-zA-Z0-9.-]+$")
    private val IPV4_PATTERN = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")
    private val ILLEGAL_FILENAME_CHARS = Regex("[\\\\/:*?\"<>|\\u0000-\\u001F\\u007F]")

    enum class ValidationError {
        EMPTY,
        UNSUPPORTED_SCHEME,
        MALFORMED_URL,
        MISSING_HOST,
        CREDENTIALS_NOT_ALLOWED,
        CLEARTEXT_PUBLIC_HOST_NOT_ALLOWED,
        INVALID_PORT
    }

    sealed class ValidationResult {
        data class Valid(val normalizedUrl: String) : ValidationResult()
        data class Invalid(val reason: ValidationError) : ValidationResult()
    }

    /**
     * Validates and normalizes a MuseDesk server URL.
     *
     * Rules:
     * - Allows any valid https:// URL without embedded credentials.
     * - Allows http:// ONLY for localhost, loopback, private LAN IPv4, or *.local hosts.
     * - Rejects javascript:, file:, content:, data:, blob:, credentials, and public http://.
     */
    fun validateAndNormalize(raw: String?): ValidationResult {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) {
            return ValidationResult.Invalid(ValidationError.EMPTY)
        }
        if (CONTROL_OR_WHITESPACE.containsMatchIn(trimmed)) {
            return ValidationResult.Invalid(ValidationError.MALFORMED_URL)
        }

        val schemeSeparator = trimmed.indexOf(':')
        if (schemeSeparator <= 0) {
            return ValidationResult.Invalid(ValidationError.UNSUPPORTED_SCHEME)
        }

        val rawScheme = trimmed.substring(0, schemeSeparator).lowercase(Locale.ROOT)
        if (rawScheme in FORBIDDEN_SCHEMES || (rawScheme != "https" && rawScheme != "http")) {
            return ValidationResult.Invalid(ValidationError.UNSUPPORTED_SCHEME)
        }

        if (!trimmed.substring(schemeSeparator).startsWith("://")) {
            return ValidationResult.Invalid(ValidationError.MALFORMED_URL)
        }

        val uri = try {
            URI(trimmed)
        } catch (_: URISyntaxException) {
            return ValidationResult.Invalid(ValidationError.MALFORMED_URL)
        }

        val rawAuthority = uri.rawAuthority
        if (rawAuthority.isNullOrBlank()) {
            return ValidationResult.Invalid(ValidationError.MISSING_HOST)
        }
        if (uri.rawUserInfo != null || rawAuthority.contains('@')) {
            return ValidationResult.Invalid(ValidationError.CREDENTIALS_NOT_ALLOWED)
        }

        val host = uri.host?.lowercase(Locale.ROOT)
        if (host.isNullOrBlank() || !isValidHostSyntax(host)) {
            return ValidationResult.Invalid(ValidationError.MISSING_HOST)
        }

        val port = uri.port
        if (port != -1 && port !in 1..65535) {
            return ValidationResult.Invalid(ValidationError.INVALID_PORT)
        }
        if (hasInvalidPortSuffix(rawAuthority)) {
            return ValidationResult.Invalid(ValidationError.INVALID_PORT)
        }

        if (rawScheme == "http" && !isPrivateOrLocalHost(host)) {
            return ValidationResult.Invalid(ValidationError.CLEARTEXT_PUBLIC_HOST_NOT_ALLOWED)
        }

        val normalizedPort = when {
            rawScheme == "https" && port == 443 -> -1
            rawScheme == "http" && port == 80 -> -1
            else -> port
        }

        val normalized = buildString {
            append(rawScheme)
            append("://")
            append(host)
            if (normalizedPort != -1) {
                append(':')
                append(normalizedPort)
            }
            if (!uri.rawPath.isNullOrEmpty()) {
                append(uri.rawPath)
            }
            if (!uri.rawQuery.isNullOrEmpty()) {
                append('?')
                append(uri.rawQuery)
            }
            if (!uri.rawFragment.isNullOrEmpty()) {
                append('#')
                append(uri.rawFragment)
            }
        }

        return ValidationResult.Valid(normalized)
    }

    /**
     * Returns true if [host] is a loopback, private RFC1918 LAN IPv4 address, or mDNS *.local host.
     */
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

    /**
     * Checks whether [originUrl] and [targetUrl] share the exact same HTTP(S) origin
     * (scheme + lowercase host + effective port) with no embedded credentials.
     */
    fun isSameOrigin(originUrl: String?, targetUrl: String?): Boolean {
        val origin = parseHttpOrigin(originUrl) ?: return false
        val target = parseHttpOrigin(targetUrl) ?: return false
        return origin == target
    }

    /**
     * Extracts canonical HTTP(S) origin rule (e.g. `https://musedesk.cc` or `http://192.168.1.10:8787`).
     * Returns null for unsafe or malformed URLs.
     */
    fun extractOrigin(url: String?): String? {
        val origin = parseHttpOrigin(url) ?: return null
        val isDefaultPort = (origin.scheme == "https" && origin.effectivePort == 443) ||
            (origin.scheme == "http" && origin.effectivePort == 80)
        return if (isDefaultPort) {
            "${origin.scheme}://${origin.host}"
        } else {
            "${origin.scheme}://${origin.host}:${origin.effectivePort}"
        }
    }

    /**
     * Normalizes a validated server URL down to its canonical API base origin (no trailing `/app`).
     */
    fun toApiBaseUrl(raw: String?): String? {
        val res = validateAndNormalize(raw)
        if (res !is ValidationResult.Valid) return null
        return extractOrigin(res.normalizedUrl)
    }

    /**
     * Builds the authenticated `/ws/client` WebSocket URL for a validated MuseDesk server.
     */
    fun toClientWsUrl(
        serverUrl: String?,
        hostId: String,
        token: String,
        membershipId: String? = null
    ): String? {
        val origin = toApiBaseUrl(serverUrl) ?: return null
        val cleanHost = hostId.trim()
        if (cleanHost.isEmpty()) return null
        val wsBase = when {
            origin.startsWith("https://") -> "wss://" + origin.removePrefix("https://")
            origin.startsWith("http://") -> "ws://" + origin.removePrefix("http://")
            else -> return null
        }
        val enc = { v: String -> java.net.URLEncoder.encode(v, Charsets.UTF_8.name()) }
        val params = mutableListOf("hostId=${enc(cleanHost)}")
        val cleanTok = token.trim()
        if (cleanTok.isNotEmpty()) {
            params.add("token=${enc(cleanTok)}")
        }
        val cleanMem = membershipId?.trim().orEmpty()
        if (cleanMem.isNotEmpty()) {
            params.add("membershipId=${enc(cleanMem)}")
        }
        return "$wsBase/ws/client?${params.joinToString("&")}"
    }

    /**
     * Returns true if [url] is an external HTTP(S) URL safe to open in Chrome Custom Tabs.
     */
    fun isCustomTabSafeUrl(url: String?): Boolean {
        val parsed = parseHttpOrigin(url) ?: return false
        return parsed.scheme == "https" || parsed.scheme == "http"
    }

    /**
     * Returns true if [url] is safe to download via DownloadManager (https:// or private http://).
     */
    fun isAllowedDownloadUrl(url: String?): Boolean {
        return validateAndNormalize(url) is ValidationResult.Valid
    }

    /**
     * Strips path separators, traversal tokens, control characters, and illegal symbols from a filename.
     */
    fun sanitizeFilename(raw: String?, fallback: String = "download"): String {
        val baseFallback = fallback.ifBlank { "download" }
        val input = raw?.trim().orEmpty()
        if (input.isEmpty()) return baseFallback

        // Drop any directory prefix if someone passed a path-like string
        val leaf = input.substringAfterLast('/').substringAfterLast('\\')

        var cleaned = ILLEGAL_FILENAME_CHARS.replace(leaf, "_").trim().trimStart('.')
        while (cleaned.contains("..")) {
            cleaned = cleaned.replace("..", "_")
        }
        cleaned = cleaned.trim().trimStart('.')

        if (cleaned.isEmpty() || cleaned.all { it == '_' || it == '.' }) {
            return baseFallback
        }

        if (cleaned.length <= MAX_FILENAME_LENGTH) {
            return cleaned
        }

        val dotIndex = cleaned.lastIndexOf('.')
        return if (dotIndex in 1 until cleaned.length - 1 && cleaned.length - dotIndex <= 12) {
            val ext = cleaned.substring(dotIndex)
            val stemMax = (MAX_FILENAME_LENGTH - ext.length).coerceAtLeast(1)
            cleaned.substring(0, stemMax) + ext
        } else {
            cleaned.substring(0, MAX_FILENAME_LENGTH)
        }
    }

    private data class HttpOrigin(val scheme: String, val host: String, val effectivePort: Int)

    private fun parseHttpOrigin(raw: String?): HttpOrigin? {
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

    private fun isValidHostSyntax(host: String): Boolean {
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

    private fun hasInvalidPortSuffix(rawAuthority: String): Boolean {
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

    private fun parseIpv4(host: String): List<Int>? {
        val match = IPV4_PATTERN.matchEntire(host) ?: return null
        val octets = match.groupValues.drop(1).map { part ->
            if (part.length > 1 && part.startsWith("0")) return null
            part.toIntOrNull() ?: return null
        }
        return if (octets.all { it in 0..255 }) octets else null
    }
}
