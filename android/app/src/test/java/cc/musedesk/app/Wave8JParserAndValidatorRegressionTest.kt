package cc.musedesk.app

import cc.musedesk.app.core.MarkdownBlock
import cc.musedesk.app.core.MarkdownInline
import cc.musedesk.app.core.NativeMarkdownInlineParser
import cc.musedesk.app.ui.components.computeMarkdownColumnWidths
import cc.musedesk.app.ui.components.markdownVisualUnits
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8JParserAndValidatorRegressionTest {

    @Test
    fun markdownInlineParserGuardsEscapesParenDepthUnsafeSchemesAndSnakeCase() {
        val escaped = NativeMarkdownInlineParser.parseInlines("""\*not_italic\* and foo_bar_baz""")
        assertEquals(listOf(MarkdownInline.Text("*not_italic* and foo_bar_baz")), escaped)

        // Balanced parentheses depth <= 4 succeeds; depth > 4 safely falls back to plain text
        val okUrl = "https://example.com/a(b(c(d(e))))"
        val okLink = NativeMarkdownInlineParser.parseInlines("[wiki]($okUrl)")
        assertEquals(listOf(MarkdownInline.Link("wiki", okUrl)), okLink)

        val deepUrl = "https://example.com/a(b(c(d(e(f)))))"
        val deepLink = NativeMarkdownInlineParser.parseInlines("[deep]($deepUrl)")
        assertTrue(deepLink.none { it is MarkdownInline.Link })

        // Unsafe scheme downgrades link to plain text label
        val xss = NativeMarkdownInlineParser.parseInlines("[click](javascript:alert(1))")
        assertEquals(listOf(MarkdownInline.Text("click")), xss)
        assertNull(NativeMarkdownInlineParser.sanitizeLinkUrl("https://user:pass@musedesk.cc"))
    }

    @Test
    fun markdownColumnWidthsWeightCjkAndClampBounds() {
        val asciiUnits = markdownVisualUnits(listOf(MarkdownInline.Text("ab")))
        val cjkUnits = markdownVisualUnits(listOf(MarkdownInline.Text("中文")))
        assertEquals(2f, asciiUnits, 0.001f)
        assertEquals(3.5f, cjkUnits, 0.001f)

        val table = MarkdownBlock.Table(
            headers = listOf(
                listOf(MarkdownInline.Text("A")),
                listOf(MarkdownInline.Text("很长很长很长很长很长很长很长很长很长很长的中文表头内容"))
            ),
            rows = emptyList()
        )
        val widths = computeMarkdownColumnWidths(table)
        assertEquals(2, widths.size)
        assertEquals(76f, widths[0].value, 0.001f)
        assertEquals(210f, widths[1].value, 0.001f)
    }

    @Test
    fun hostAndFilenameHelperBlocksOctalIpv4OutOfRangePortsAndTruncatesPreservingExtension() {
        // Reject leading-zero octal IPv4 SSRF bypass
        assertNull(ServerUrlHostAndFilenameHelper.parseIpv4("0177.0.0.1"))
        assertNull(ServerUrlHostAndFilenameHelper.parseIpv4("127.0.0.01"))
        assertFalse(ServerUrlHostAndFilenameHelper.isPrivateOrLocalHost("0177.0.0.1"))

        // Loopback & RFC1918 allowed
        assertTrue(ServerUrlHostAndFilenameHelper.isPrivateOrLocalHost("[::1]"))
        assertTrue(ServerUrlHostAndFilenameHelper.isPrivateOrLocalHost("172.16.5.2"))
        assertFalse(ServerUrlHostAndFilenameHelper.isPrivateOrLocalHost("172.32.0.1"))

        // Out-of-range port suffix rejected
        assertTrue(ServerUrlHostAndFilenameHelper.hasInvalidPortSuffix("localhost:70000"))
        assertTrue(ServerUrlHostAndFilenameHelper.hasInvalidPortSuffix("[::1]:0"))
        assertFalse(ServerUrlHostAndFilenameHelper.hasInvalidPortSuffix("[::1]:8787"))

        // Overlong filename truncated to <= 120 chars while preserving extension
        val longName = "../dir/" + "a".repeat(150) + ".tar.gz"
        val sanitized = ServerUrlHostAndFilenameHelper.sanitizeFilename(longName)
        assertEquals(120, sanitized.length)
        assertTrue(sanitized.endsWith(".gz"))
        assertFalse(sanitized.contains(".."))
    }
}
