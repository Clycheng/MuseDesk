package cc.musedesk.app.core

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

    fun parse(raw: String): List<MarkdownBlock> {
        if (raw.isEmpty()) return emptyList()
        val lines = raw.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        val blocks = mutableListOf<MarkdownBlock>()
        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            val trimmed = line.trim()
            if (trimmed.isEmpty()) { i++; continue }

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
                    if (closeTrim.length >= fenceLen && closeTrim.all { it == fenceChar }) { i++; break }
                    codeLines.add(lines[i])
                    i++
                }
                blocks.add(MarkdownBlock.CodeBlock(language = lang, code = codeLines.joinToString("\n")))
                continue
            }

            val headingMatch = HEADING_RE.matchEntire(line)
            if (headingMatch != null) {
                val level = headingMatch.groupValues[1].length.coerceIn(1, 6)
                blocks.add(MarkdownBlock.Heading(level, parseInlines(headingMatch.groupValues[2].trim())))
                i++
                continue
            }

            if (HR_RE.matches(line)) {
                blocks.add(MarkdownBlock.HorizontalRule)
                i++
                continue
            }

            if (i + 1 < lines.size && isTableHeaderAndSep(line, lines[i + 1])) {
                val rawHeaders = splitTableRow(line)
                val colCount = rawHeaders.size.coerceAtLeast(1)
                val headers = rawHeaders.map { parseInlines(it) }
                i += 2
                val bodyRows = mutableListOf<List<List<MarkdownInline>>>()
                while (i < lines.size && lines[i].trim().isNotEmpty() && lines[i].contains('|')) {
                    if (FENCE_OPEN_RE.matches(lines[i])) break
                    val cells = splitTableRow(lines[i])
                    bodyRows.add(List(colCount) { idx -> parseInlines(cells.getOrElse(idx) { "" }) })
                    i++
                }
                blocks.add(MarkdownBlock.Table(headers = headers, rows = bodyRows))
                continue
            }

            if (trimmed.startsWith(">")) {
                val quoteLines = mutableListOf<List<MarkdownInline>>()
                while (i < lines.size && lines[i].trim().startsWith(">")) {
                    quoteLines.add(parseInlines(lines[i].trim().removePrefix(">").removePrefix(" ")))
                    i++
                }
                blocks.add(MarkdownBlock.BlockQuote(quoteLines))
                continue
            }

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

            val paraLines = mutableListOf<String>()
            while (i < lines.size) {
                val cur = lines[i]
                if (cur.trim().isEmpty()) break
                if (paraLines.isNotEmpty() && isBlockStart(lines, i)) break
                paraLines.add(cur)
                i++
            }
            blocks.add(MarkdownBlock.Paragraph(parseInlines(paraLines.joinToString("\n"))))
        }
        return blocks
    }

    fun parseInlines(text: String): List<MarkdownInline> = NativeMarkdownInlineParser.parseInlines(text)

    fun sanitizeLinkUrl(raw: String?): String? = NativeMarkdownInlineParser.sanitizeLinkUrl(raw)

    private fun isBlockStart(lines: List<String>, index: Int): Boolean {
        val line = lines[index]
        return FENCE_OPEN_RE.matches(line) ||
            HEADING_RE.matches(line) ||
            HR_RE.matches(line) ||
            line.trim().startsWith(">") ||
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
                cur.append('|'); i += 2; continue
            }
            if (s[i] == '|') {
                cells.add(cur.toString().trim()); cur.setLength(0)
            } else {
                cur.append(s[i])
            }
            i++
        }
        cells.add(cur.toString().trim())
        return cells
    }
}
