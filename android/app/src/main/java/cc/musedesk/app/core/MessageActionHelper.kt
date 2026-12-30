package cc.musedesk.app.core

private val QUOTE_DETAILS_MARKER_RE = Regex("<!--\\s*MUSEDESK_DETAILS\\s*-->", RegexOption.IGNORE_CASE)
private val QUOTE_WHITESPACE_RE = Regex("\\s+")
private const val MAX_QUOTE_EXCERPT_CHARS = 120

/**
 * Pure Kotlin helpers for long-press message actions (copy full, copy summary, quote reply).
 * Strips `<!--MUSEDESK_DETAILS-->` markers cleanly and avoids stacking duplicate quote headers.
 */
object MessageActionHelper {

    fun extractCopyableFullText(msg: ChatMessageItem): String = msg.text.trim()

    fun extractCopyableSummary(msg: ChatMessageItem): String {
        val raw = msg.text.trim()
        if (raw.isEmpty()) return ""
        if (msg.from == "user") return raw
        val split = MessageDetailsParser.split(raw, streaming = false)
        return QUOTE_DETAILS_MARKER_RE.replace(split.summary, "").trim()
    }

    fun hasDistinctSummary(msg: ChatMessageItem): Boolean {
        if (msg.from == "user" || msg.streaming || msg.text.isBlank()) return false
        return MessageDetailsParser.split(msg.text, streaming = false).hasDetails
    }

    fun formatQuoteReply(senderLabel: String, msg: ChatMessageItem, existingDraft: String = ""): String {
        val summary = extractCopyableSummary(msg)
        val flat = QUOTE_WHITESPACE_RE.replace(summary, " ").trim()
        if (flat.isEmpty()) return existingDraft
        val excerpt = if (flat.length <= MAX_QUOTE_EXCERPT_CHARS) {
            flat
        } else {
            flat.take(MAX_QUOTE_EXCERPT_CHARS - 1) + "…"
        }
        val cleanSender = senderLabel.trim().ifBlank { if (msg.from == "user") "我" else "AI 员工" }
        val headerLine = "> $cleanSender：$excerpt"
        val prefix = "$headerLine\n\n"
        val trimmedDraft = existingDraft.trimStart()
        if (trimmedDraft.isEmpty()) return prefix
        if (trimmedDraft.startsWith(headerLine)) return existingDraft
        return prefix + trimmedDraft
    }

    fun resolveSenderLabel(msg: ChatMessageItem, currentUserId: String, agentName: String): String {
        val isUser = msg.from == "user"
        if (!isUser) return agentName.ifBlank { "AI 员工" }
        val isOtherMember = (msg.senderUserId.isNotBlank() && currentUserId.isNotBlank() && msg.senderUserId != currentUserId) ||
            (msg.senderRole == "member" && currentUserId.isNotBlank() && msg.senderUserId != currentUserId)
        return if (isOtherMember) msg.senderName.ifBlank { "协作成员" } else "我"
    }
}
