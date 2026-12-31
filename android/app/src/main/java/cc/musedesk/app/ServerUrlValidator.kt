package cc.musedesk.app

import java.net.URI
import java.net.URISyntaxException
import java.net.URLEncoder
import java.util.Locale

/**
 * Pure Kotlin URL validator, origin matcher, and filename sanitizer.
 * Kept free of Android framework dependencies so it runs directly under JVM JUnit tests.
 */
object ServerUrlValidator {

    const val DEFAULT_SERVER_URL = "https://musedesk.cc"
    const val EXTRA_THREAD_ID = "extra_thread_id"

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
        if (trimmed.isEmpty()) return ValidationResult.Invalid(ValidationError.EMPTY)
        if (ServerUrlHostAndFilenameHelper.hasControlOrWhitespace(trimmed)) {
            return ValidationResult.Invalid(ValidationError.MALFORMED_URL)
        }

        val schemeSeparator = trimmed.indexOf(':')
        if (schemeSeparator <= 0) return ValidationResult.Invalid(ValidationError.UNSUPPORTED_SCHEME)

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
        if (rawAuthority.isNullOrBlank()) return ValidationResult.Invalid(ValidationError.MISSING_HOST)
        if (uri.rawUserInfo != null || rawAuthority.contains('@')) {
            return ValidationResult.Invalid(ValidationError.CREDENTIALS_NOT_ALLOWED)
        }

        val host = uri.host?.lowercase(Locale.ROOT)
        if (host.isNullOrBlank() || !ServerUrlHostAndFilenameHelper.isValidHostSyntax(host)) {
            return ValidationResult.Invalid(ValidationError.MISSING_HOST)
        }

        val port = uri.port
        if ((port != -1 && port !in 1..65535) || ServerUrlHostAndFilenameHelper.hasInvalidPortSuffix(rawAuthority)) {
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
            append(rawScheme).append("://").append(host)
            if (normalizedPort != -1) append(':').append(normalizedPort)
            if (!uri.rawPath.isNullOrEmpty()) append(uri.rawPath)
            if (!uri.rawQuery.isNullOrEmpty()) append('?').append(uri.rawQuery)
            if (!uri.rawFragment.isNullOrEmpty()) append('#').append(uri.rawFragment)
        }
        return ValidationResult.Valid(normalized)
    }

    fun isPrivateOrLocalHost(host: String): Boolean = ServerUrlHostAndFilenameHelper.isPrivateOrLocalHost(host)

    fun isSameOrigin(originUrl: String?, targetUrl: String?): Boolean {
        val origin = ServerUrlHostAndFilenameHelper.parseHttpOrigin(originUrl) ?: return false
        val target = ServerUrlHostAndFilenameHelper.parseHttpOrigin(targetUrl) ?: return false
        return origin == target
    }

    fun extractOrigin(url: String?): String? {
        val origin = ServerUrlHostAndFilenameHelper.parseHttpOrigin(url) ?: return null
        val isDefaultPort = (origin.scheme == "https" && origin.effectivePort == 443) ||
            (origin.scheme == "http" && origin.effectivePort == 80)
        return if (isDefaultPort) "${origin.scheme}://${origin.host}" else "${origin.scheme}://${origin.host}:${origin.effectivePort}"
    }

    fun toApiBaseUrl(raw: String?): String? {
        val res = validateAndNormalize(raw)
        if (res !is ValidationResult.Valid) return null
        return extractOrigin(res.normalizedUrl)
    }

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
        val enc = { v: String -> URLEncoder.encode(v, Charsets.UTF_8.name()) }
        val params = mutableListOf("hostId=${enc(cleanHost)}")
        val cleanTok = token.trim()
        if (cleanTok.isNotEmpty()) params.add("token=${enc(cleanTok)}")
        val cleanMem = membershipId?.trim().orEmpty()
        if (cleanMem.isNotEmpty()) params.add("membershipId=${enc(cleanMem)}")
        return "$wsBase/ws/client?${params.joinToString("&")}"
    }

    fun isCustomTabSafeUrl(url: String?): Boolean {
        val parsed = ServerUrlHostAndFilenameHelper.parseHttpOrigin(url) ?: return false
        return parsed.scheme == "https" || parsed.scheme == "http"
    }

    fun isAllowedDownloadUrl(url: String?): Boolean = validateAndNormalize(url) is ValidationResult.Valid

    fun sanitizeFilename(raw: String?, fallback: String = "download"): String =
        ServerUrlHostAndFilenameHelper.sanitizeFilename(raw, fallback)
}
