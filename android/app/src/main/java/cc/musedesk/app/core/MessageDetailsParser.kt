package cc.musedesk.app.core

/**
 * Splits MuseDesk summary-first messages around `<!--MUSEDESK_DETAILS-->`,
 * detects hidden risk keywords with `\b0`-safe benign-zero filtering,
 * and builds concise spoken summaries for native TTS playback.
 */
object MessageDetailsParser {

    const val DETAILS_MARKER = "<!--MUSEDESK_DETAILS-->"
    private const val SHORT_MESSAGE_THRESHOLD = 180
    private const val MAX_INLINE_DETAIL_LINES = 8
    private const val MAX_SPOKEN_CHARS = 220

    private val BENIGN_ZERO_ZH = Regex(
        """(?:共\s*)?(?:(?<![0-9A-Za-z])0(?![0-9])|零|无|没有)\s*(?:个|条|项|处)?\s*(?:P0|P1|阻断|阻塞|报错|错误|失败|漏洞|风险|告警|异常|回归)""",
        RegexOption.IGNORE_CASE
    )
    private val BENIGN_ZERO_EN = Regex(
        """(?<![0-9A-Za-z])(?:0|zero|no)\s+(?:p0|p1|blocker|blockers|error|errors|failure|failures|risk|risks|warning|warnings)(?![0-9A-Za-z])""",
        RegexOption.IGNORE_CASE
    )
    private val RISK_KEYWORDS = listOf(
        "P0", "阻断", "阻塞", "报错", "失败", "高危", "风险", "删除", "回滚", "超时",
        "BLOCKED", "ERROR", "FAILED", "CRITICAL"
    )
    private val CODE_FENCE_REGEX = Regex("```[\\s\\S]*?```")
    private val MARKDOWN_LINK_REGEX = Regex("\\[([^\\]]+)]\\([^)]+\\)")
    private val MARKDOWN_SYMBOLS_REGEX = Regex("[#*`_>~]+")

    data class SplitResult(
        val summary: String,
        val details: String,
        val hasDetails: Boolean,
        val shouldUseSheet: Boolean,
        val hiddenRiskFlags: List<String>
    )

    fun split(raw: String, streaming: Boolean = false): SplitResult {
        val cleaned = if (streaming) stripTrailingPartialMarker(raw) else raw
        val markerIdx = findMarkerOutsideFences(cleaned)
        if (markerIdx < 0) {
            return SplitResult(
                summary = cleaned.trim(),
                details = "",
                hasDetails = false,
                shouldUseSheet = false,
                hiddenRiskFlags = emptyList()
            )
        }
        val summary = cleaned.substring(0, markerIdx).trim()
        val details = cleaned.substring(markerIdx + DETAILS_MARKER.length).trim()
        val detailLines = details.lines().size
        val isShortSimple = summary.length + details.length <= SHORT_MESSAGE_THRESHOLD &&
            !details.contains("```") &&
            detailLines <= MAX_INLINE_DETAIL_LINES
        if (details.isEmpty() || isShortSimple) {
            val merged = listOf(summary, details).filter { it.isNotEmpty() }.joinToString("\n\n")
            return SplitResult(
                summary = merged,
                details = "",
                hasDetails = false,
                shouldUseSheet = false,
                hiddenRiskFlags = emptyList()
            )
        }
        val useSheet = detailLines > MAX_INLINE_DETAIL_LINES ||
            details.contains("```") ||
            details.contains("| ---") ||
            details.contains("|---")
        return SplitResult(
            summary = summary.ifEmpty { details.lines().take(3).joinToString("\n") },
            details = details,
            hasDetails = true,
            shouldUseSheet = useSheet,
            hiddenRiskFlags = detectHiddenRiskFlags(summary, details)
        )
    }

    fun detectHiddenRiskFlags(summary: String, details: String): List<String> {
        if (details.isBlank()) return emptyList()
        val scrubbed = BENIGN_ZERO_EN.replace(BENIGN_ZERO_ZH.replace(details, " "), " ")
        val summaryUpper = summary.uppercase()
        val scrubbedUpper = scrubbed.uppercase()
        val hits = mutableListOf<String>()
        for (kw in RISK_KEYWORDS) {
            val upperKw = kw.uppercase()
            if (scrubbedUpper.contains(upperKw) && !summaryUpper.contains(upperKw)) {
                hits.add(kw)
                if (hits.size >= 3) break
            }
        }
        return hits
    }

    fun extractSpokenSummary(raw: String): String {
        val split = split(raw, streaming = false)
        val noCode = CODE_FENCE_REGEX.replace(split.summary, " ")
        val noLinks = MARKDOWN_LINK_REGEX.replace(noCode, "$1")
        val plain = MARKDOWN_SYMBOLS_REGEX.replace(noLinks, "")
            .lines()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .take(3)
            .joinToString("。")
            .replace(Regex("\\s+"), " ")
            .trim()
        return if (plain.length <= MAX_SPOKEN_CHARS) plain else plain.substring(0, MAX_SPOKEN_CHARS)
    }

    private fun stripTrailingPartialMarker(raw: String): String {
        val maxPrefix = (DETAILS_MARKER.length - 1).coerceAtMost(raw.length)
        for (len in maxPrefix downTo 4) {
            val suffix = raw.substring(raw.length - len)
            if (DETAILS_MARKER.startsWith(suffix)) {
                return raw.substring(0, raw.length - len)
            }
        }
        return raw
    }

    private fun findMarkerOutsideFences(text: String): Int {
        var inFence = false
        var offset = 0
        for (line in text.lines()) {
            val trimmed = line.trimStart()
            if (trimmed.startsWith("```")) {
                inFence = !inFence
            } else if (!inFence) {
                val idx = line.indexOf(DETAILS_MARKER)
                if (idx >= 0) return offset + idx
            }
            offset += line.length + 1
        }
        return -1
    }
}
