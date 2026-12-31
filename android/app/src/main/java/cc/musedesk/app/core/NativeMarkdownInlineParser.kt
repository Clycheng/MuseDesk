package cc.musedesk.app.core

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

internal object NativeMarkdownInlineParser {

    private val CONTROL_OR_WS_RE = Regex("[\\u0000-\\u001F\\u007F\\s]")

    fun parseInlines(text: String): List<MarkdownInline> {
        if (text.isEmpty()) return emptyList()
        val out = mutableListOf<MarkdownInline>()
        val buf = StringBuilder()
        fun flush() {
            if (buf.isNotEmpty()) {
                out.add(MarkdownInline.Text(buf.toString()))
                buf.setLength(0)
            }
        }
        var i = 0
        val n = text.length
        while (i < n) {
            val ch = text[i]
            if (ch == '\\' && i + 1 < n && text[i + 1] in "\\`*_{}[]()#+-.!|") {
                buf.append(text[i + 1])
                i += 2
                continue
            }
            if (ch == '`') {
                val end = text.indexOf('`', i + 1)
                if (end > i + 1) {
                    flush()
                    out.add(MarkdownInline.InlineCode(text.substring(i + 1, end)))
                    i = end + 1
                    continue
                }
            }
            if (ch == '[') {
                val closeBracket = findMatchingCloseBracket(text, i)
                if (closeBracket > i && closeBracket + 1 < n && text[closeBracket + 1] == '(') {
                    val closeParen = findMatchingCloseParen(text, closeBracket + 1)
                    if (closeParen > closeBracket + 2) {
                        val label = text.substring(i + 1, closeBracket)
                        val rawUrl = text.substring(closeBracket + 2, closeParen).trim()
                        val safeUrl = sanitizeLinkUrl(rawUrl)
                        flush()
                        if (safeUrl != null) {
                            out.add(MarkdownInline.Link(label.ifEmpty { safeUrl }, safeUrl))
                        } else {
                            out.add(MarkdownInline.Text(label))
                        }
                        i = closeParen + 1
                        continue
                    }
                }
            }
            if ((ch == '*' || ch == '_') && i + 1 < n && text[i + 1] == ch) {
                val delim = if (ch == '*') "**" else "__"
                val end = text.indexOf(delim, i + 2)
                if (end > i + 2) {
                    val inner = text.substring(i + 2, end)
                    if (inner.isNotBlank() && !inner.startsWith(' ') && !inner.endsWith(' ')) {
                        flush()
                        out.add(MarkdownInline.Bold(inner))
                        i = end + 2
                        continue
                    }
                }
            }
            if (ch == '*' || (ch == '_' && (i == 0 || !text[i - 1].isLetterOrDigit()))) {
                val end = text.indexOf(ch, i + 1)
                if (end > i + 1) {
                    val boundaryOk = ch == '*' || end + 1 >= n || !text[end + 1].isLetterOrDigit()
                    val inner = text.substring(i + 1, end)
                    if (boundaryOk && inner.isNotBlank() && !inner.startsWith(' ') && !inner.endsWith(' ') && !inner.contains('\n')) {
                        flush()
                        out.add(MarkdownInline.Italic(inner))
                        i = end + 1
                        continue
                    }
                }
            }
            buf.append(ch)
            i++
        }
        flush()
        return out
    }

    /**
     * Allows ONLY `http://` and `https://` URLs with a valid host and no embedded credentials.
     * Rejects `javascript:`, `file:`, `content:`, `data:`, `intent:`, `vbscript:`, etc.
     */
    fun sanitizeLinkUrl(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty() || CONTROL_OR_WS_RE.containsMatchIn(trimmed)) return null
        val colon = trimmed.indexOf(':')
        if (colon <= 0) return null
        val scheme = trimmed.substring(0, colon).lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return null
        if (!trimmed.substring(colon).startsWith("://")) return null
        val uri = try {
            URI(trimmed)
        } catch (_: URISyntaxException) {
            return null
        }
        if (uri.rawUserInfo != null || uri.rawAuthority?.contains('@') == true) return null
        if (uri.host.isNullOrBlank()) return null
        return trimmed
    }

    internal fun findMatchingCloseBracket(text: String, openIdx: Int): Int {
        var i = openIdx + 1
        while (i < text.length) {
            if (text[i] == '\\') {
                i += 2
                continue
            }
            if (text[i] == ']') return i
            if (text[i] == '\n') return -1
            i++
        }
        return -1
    }

    internal fun findMatchingCloseParen(text: String, openIdx: Int): Int {
        var i = openIdx + 1
        var depth = 0
        while (i < text.length) {
            val c = text[i]
            if (c.isWhitespace()) return -1
            if (c == '\\' && i + 1 < text.length) {
                i += 2
                continue
            }
            if (c == '(') {
                depth++
                if (depth > 4) return -1
            } else if (c == ')') {
                if (depth == 0) return i
                depth--
            }
            i++
        }
        return -1
    }
}
