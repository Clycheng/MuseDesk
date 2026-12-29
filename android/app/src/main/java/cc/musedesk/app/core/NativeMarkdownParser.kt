package cc.musedesk.app.core

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

sealed interface MarkdownBlock {
    data class Heading(val level: Int, val inlines: List<MarkdownInline>) : MarkdownBlock
    data class Paragraph(val inlines: List<MarkdownInline>) : MarkdownBlock
    data class BulletList(val items: List<List<MarkdownInline>>) : MarkdownBlock
    data class OrderedList(val items: List<Pair<String, List<MarkdownInline>>>) : MarkdownBlock
    data class BlockQuote(val lines: List<List<MarkdownInline>>) : MarkdownBlock
    data class CodeBlock(val language: String, val code: String) : MarkdownBlock
    data class Table(
        val headers: List<List<MarkdownInline>>,
        val rows: List<List<List<MarkdownInline>>>
    ) : MarkdownBlock
    data object HorizontalRule : MarkdownBlock
}

sealed interface MarkdownInline {
    data class Text(val text: String) : MarkdownInline
    data class Bold(val text: String) : MarkdownInline
    data class Italic(val text: String) : MarkdownInline
    data class InlineCode(val code: String) : MarkdownInline
    data class Link(val label: String, val url: String) : MarkdownInline
}

/**
 * Pure Kotlin zero-dependency Markdown parser (GFM tables, fenced code blocks, headings, lists,
 * blockquotes, and safe inline formatting). Only `http://` and `https://` links are permitted;
 * unsafe schemes (`javascript:`, `file:`, `content:`, `data:`, etc.) are downgraded to plain text.
 */
object NativeMarkdownParser {

    private val HEADING_RE = Regex("^ {0,3}(#{1,6})\\s+(.+?)\\s*#*\\s*$")
    private val HR_RE = Regex("^ {0,3}([-*_])(?:\\s*\\1){2,}\\s*$")
    private val BULLET_RE = Regex("^ {0,3}[-*+]\\s+(.+)$")
    private val ORDERED_RE = Regex("^ {0,3}(\\d+[.)])\\s+(.+)$")
    private val FENCE_OPEN_RE = Regex("^ {0,3}(`{3,}|~{3,})\\s*([^`~\\s]*)?.*$")
    private val TABLE_SEP_CELL_RE = Regex("^:?-{3,}:?$")
    private val CONTROL_OR_WS_RE = Regex("[\\u0000-\\u001F\\u007F\\s]")

    fun parse(raw: String): List<MarkdownBlock> {
        if (raw.isEmpty()) return emptyList()
        val lines = raw.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        val blocks = mutableListOf<MarkdownBlock>()
        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            val trimmed = line.trim()
            if (trimmed.isEmpty()) {
                i++
                continue
            }

            // 1. Fenced code block (``` or ~~~); unclosed fence safely flushes at EOF.
            val fenceMatch = FENCE_OPEN_RE.matchEntire(line)
            if (fenceMatch != null) {
                val fence = fenceMatch.groupValues[1]
                val fenceChar = fence[0]
                val fenceLen = fence.length
                val lang = fenceMatch.groupValues[2].trim()
                val codeLines = mutableListOf<String>()
                i++
                while (i < lines.size) {
                    val closeTrim = lines[i].trim()
                    if (closeTrim.length >= fenceLen && closeTrim.all { it == fenceChar }) {
                        i++
                        break
                    }
                    codeLines.add(lines[i])
                    i++
                }
                blocks.add(MarkdownBlock.CodeBlock(language = lang, code = codeLines.joinToString("\n")))
                continue
            }

            // 2. Heading
            val headingMatch = HEADING_RE.matchEntire(line)
            if (headingMatch != null) {
                val level = headingMatch.groupValues[1].length.coerceIn(1, 6)
                blocks.add(MarkdownBlock.Heading(level, parseInlines(headingMatch.groupValues[2].trim())))
                i++
                continue
            }

            // 3. Horizontal rule
            if (HR_RE.matches(line)) {
                blocks.add(MarkdownBlock.HorizontalRule)
                i++
                continue
            }

            // 4. GFM Table (header + separator + 0..N rows)
            if (i + 1 < lines.size && isTableHeaderAndSep(line, lines[i + 1])) {
                val rawHeaders = splitTableRow(line)
                val colCount = rawHeaders.size.coerceAtLeast(1)
                val headers = rawHeaders.map { parseInlines(it) }
                i += 2
                val bodyRows = mutableListOf<List<List<MarkdownInline>>>()
                while (i < lines.size && lines[i].trim().isNotEmpty() && lines[i].contains('|')) {
                    if (FENCE_OPEN_RE.matches(lines[i])) break
                    val cells = splitTableRow(lines[i])
                    val normalized = List(colCount) { idx -> parseInlines(cells.getOrElse(idx) { "" }) }
                    bodyRows.add(normalized)
                    i++
                }
                blocks.add(MarkdownBlock.Table(headers = headers, rows = bodyRows))
                continue
            }

            // 5. Blockquote
            if (trimmed.startsWith(">")) {
                val quoteLines = mutableListOf<List<MarkdownInline>>()
                while (i < lines.size && lines[i].trim().startsWith(">")) {
                    val content = lines[i].trim().removePrefix(">").removePrefix(" ")
                    quoteLines.add(parseInlines(content))
                    i++
                }
                blocks.add(MarkdownBlock.BlockQuote(quoteLines))
                continue
            }

            // 6. Bullet list
            if (BULLET_RE.matches(line)) {
                val items = mutableListOf<List<MarkdownInline>>()
                while (i < lines.size) {
                    val m = BULLET_RE.matchEntire(lines[i]) ?: break
                    items.add(parseInlines(m.groupValues[1].trim()))
                    i++
                }
                blocks.add(MarkdownBlock.BulletList(items))
                continue
            }

            // 7. Ordered list
            if (ORDERED_RE.matches(line)) {
                val items = mutableListOf<Pair<String, List<MarkdownInline>>>()
                while (i < lines.size) {
                    val m = ORDERED_RE.matchEntire(lines[i]) ?: break
                    items.add(m.groupValues[1] to parseInlines(m.groupValues[2].trim()))
                    i++
                }
                blocks.add(MarkdownBlock.OrderedList(items))
                continue
            }

            // 8. Paragraph (coalesce contiguous plain lines until next block marker)
            val paraLines = mutableListOf<String>()
            while (i < lines.size) {
                val cur = lines[i]
                val curTrim = cur.trim()
                if (curTrim.isEmpty()) break
                if (paraLines.isNotEmpty() && isBlockStart(lines, i)) break
                paraLines.add(cur)
                i++
            }
            blocks.add(MarkdownBlock.Paragraph(parseInlines(paraLines.joinToString("\n"))))
        }
        return blocks
    }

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
            // Escaped markdown punctuation
            if (ch == '\\' && i + 1 < n && text[i + 1] in "\\`*_{}[]()#+-.!|") {
                buf.append(text[i + 1])
                i += 2
                continue
            }
            // Inline code `...`
            if (ch == '`') {
                val end = text.indexOf('`', i + 1)
                if (end > i + 1) {
                    flush()
                    out.add(MarkdownInline.InlineCode(text.substring(i + 1, end)))
                    i = end + 1
                    continue
                }
            }
            // Markdown link [label](url) with balanced parentheses support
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
            // Bold **...** or __...__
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
            // Italic *...* or _..._ (avoid breaking snake_case identifiers)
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

    private fun isBlockStart(lines: List<String>, index: Int): Boolean {
        val line = lines[index]
        val trim = line.trim()
        return FENCE_OPEN_RE.matches(line) ||
            HEADING_RE.matches(line) ||
            HR_RE.matches(line) ||
            trim.startsWith(">") ||
            BULLET_RE.matches(line) ||
            ORDERED_RE.matches(line) ||
            (index + 1 < lines.size && isTableHeaderAndSep(line, lines[index + 1]))
    }

    private fun isTableHeaderAndSep(headerLine: String, sepLine: String): Boolean {
        if (!headerLine.contains('|') || !sepLine.contains('|')) return false
        val sepCells = splitTableRow(sepLine)
        return sepCells.isNotEmpty() && sepCells.all { TABLE_SEP_CELL_RE.matches(it) }
    }

    private fun splitTableRow(line: String): List<String> {
        var s = line.trim()
        if (s.startsWith('|')) s = s.substring(1)
        if (s.endsWith('|') && !s.endsWith("\\|")) s = s.substring(0, s.length - 1)
        val cells = mutableListOf<String>()
        val cur = StringBuilder()
        var i = 0
        while (i < s.length) {
            if (s[i] == '\\' && i + 1 < s.length && s[i + 1] == '|') {
                cur.append('|')
                i += 2
                continue
            }
            if (s[i] == '|') {
                cells.add(cur.toString().trim())
                cur.setLength(0)
            } else {
                cur.append(s[i])
            }
            i++
        }
        cells.add(cur.toString().trim())
        return cells
    }

    private fun findMatchingCloseBracket(text: String, openIdx: Int): Int {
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

    /**
     * Finds the matching `)` for a Markdown link URL starting at `openIdx` (`(`).
     * Supports balanced parentheses inside URLs (e.g. Wikipedia links) while stopping
     * immediately on whitespace or line breaks so malformed links fall back to plain text.
     */
    private fun findMatchingCloseParen(text: String, openIdx: Int): Int {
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
