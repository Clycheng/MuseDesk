package cc.musedesk.app.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NativeMarkdownParserTest {

    @Test
    fun parsesFencedCodeBlocksWithLanguageAndUnclosedFenceFallback() {
        val md = """
            前言说明
            ```kotlin
            fun greet(name: String) = "Hi, ${'$'}name"
            ```
            ~~~bash
            echo "ok"
            ~~~
            ```python
            def unclosed():
                return 42
        """.trimIndent()

        val blocks = NativeMarkdownParser.parse(md)
        assertEquals(4, blocks.size)
        assertTrue(blocks[0] is MarkdownBlock.Paragraph)

        val kt = blocks[1] as MarkdownBlock.CodeBlock
        assertEquals("kotlin", kt.language)
        assertEquals("""fun greet(name: String) = "Hi, ${'$'}name"""", kt.code)

        val sh = blocks[2] as MarkdownBlock.CodeBlock
        assertEquals("bash", sh.language)
        assertEquals("""echo "ok"""", sh.code)

        val py = blocks[3] as MarkdownBlock.CodeBlock
        assertEquals("python", py.language)
        assertEquals("def unclosed():\n    return 42", py.code)
    }

    @Test
    fun parsesGfmTablesWithEscapedPipesAndNormalizesUnevenColumns() {
        val md = """
            | 方案 | 表达式 | 状态 |
            | :--- | :---: | ---: |
            | **方案 A** | `a \| b` | ✅ |
            | 缺列行 | 只有两列 |
            | 多列行 | c2 | c3 | extra_col |
        """.trimIndent()

        val blocks = NativeMarkdownParser.parse(md)
        assertEquals(1, blocks.size)
        val table = blocks[0] as MarkdownBlock.Table
        assertEquals(3, table.headers.size)
        assertEquals(3, table.rows.size)

        // Row 0: bold header cell + escaped pipe inside inline code
        assertEquals(listOf(MarkdownInline.Bold("方案 A")), table.rows[0][0])
        assertEquals(listOf(MarkdownInline.InlineCode("a | b")), table.rows[0][1])
        assertEquals(listOf(MarkdownInline.Text("✅")), table.rows[0][2])

        // Row 1: missing 3rd column safely padded to empty cell
        assertEquals(3, table.rows[1].size)
        assertTrue(table.rows[1][2].isEmpty())

        // Row 2: extra column safely clamped to header column count
        assertEquals(3, table.rows[2].size)
        assertEquals(listOf(MarkdownInline.Text("c3")), table.rows[2][2])
    }

    @Test
    fun parsesHeadingsListsQuotesInlineStylesAndCjkMixedText() {
        val md = """
            # 一级标题
            ### 三级 **加粗** 标题

            请核对**核心结论**、*重点说明*、变量 `last_read_msg_id` 与 snake_case_var 是否一致。

            - 第一项：含**中文加粗**
            - 第二项：含 `code`

            1. 步骤一
            2. 步骤二

            > 第一行引用
            > 第二行引用

            ---
        """.trimIndent()

        val blocks = NativeMarkdownParser.parse(md)
        assertEquals(7, blocks.size)

        val h1 = blocks[0] as MarkdownBlock.Heading
        assertEquals(1, h1.level)
        assertEquals(listOf(MarkdownInline.Text("一级标题")), h1.inlines)

        val h3 = blocks[1] as MarkdownBlock.Heading
        assertEquals(3, h3.level)
        assertTrue(h3.inlines.contains(MarkdownInline.Bold("加粗")))

        val para = blocks[2] as MarkdownBlock.Paragraph
        assertTrue(para.inlines.contains(MarkdownInline.Bold("核心结论")))
        assertTrue(para.inlines.contains(MarkdownInline.Italic("重点说明")))
        assertTrue(para.inlines.contains(MarkdownInline.InlineCode("last_read_msg_id")))
        // snake_case_var must remain plain text (underscores inside identifiers are not italics)
        assertTrue(
            para.inlines.filterIsInstance<MarkdownInline.Text>().any { it.text.contains("snake_case_var") }
        )

        val bullets = blocks[3] as MarkdownBlock.BulletList
        assertEquals(2, bullets.items.size)
        assertTrue(bullets.items[0].contains(MarkdownInline.Bold("中文加粗")))

        val ordered = blocks[4] as MarkdownBlock.OrderedList
        assertEquals(2, ordered.items.size)
        assertEquals("1.", ordered.items[0].first)
        assertEquals("2.", ordered.items[1].first)

        val quote = blocks[5] as MarkdownBlock.BlockQuote
        assertEquals(2, quote.lines.size)

        assertTrue(blocks[6] is MarkdownBlock.HorizontalRule)
    }

    @Test
    fun allowsOnlyHttpAndHttpsLinksAndDowngradesUnsafeSchemesToPlainText() {
        val md = """
            安全外链：[官网](https://musedesk.cc/docs?v=2#top) 和 [局域网](http://192.168.1.10:8787/health)
            危险链接：[XSS](javascript:alert(1))、[本地文件](file:///etc/passwd)、[内容提供者](content://media/external/1)、[数据协议](data:text/html,<script>1</script>)、[带密码](https://user:pass@example.com/a)
        """.trimIndent()

        val blocks = NativeMarkdownParser.parse(md)
        assertEquals(1, blocks.size)
        val inlines = (blocks[0] as MarkdownBlock.Paragraph).inlines

        val links = inlines.filterIsInstance<MarkdownInline.Link>()
        assertEquals(2, links.size)
        assertEquals("官网", links[0].label)
        assertEquals("https://musedesk.cc/docs?v=2#top", links[0].url)
        assertEquals("局域网", links[1].label)
        assertEquals("http://192.168.1.10:8787/health", links[1].url)

        val plainJoined = inlines.filterIsInstance<MarkdownInline.Text>().joinToString("") { it.text }
        assertTrue(plainJoined.contains("XSS"))
        assertTrue(plainJoined.contains("本地文件"))
        assertTrue(plainJoined.contains("内容提供者"))
        assertTrue(plainJoined.contains("数据协议"))
        assertTrue(plainJoined.contains("带密码"))
        assertTrue(!plainJoined.contains("javascript:"))
        assertTrue(!plainJoined.contains("file:///"))
        assertTrue(!plainJoined.contains("content://"))

        assertNull(NativeMarkdownParser.sanitizeLinkUrl("javascript:alert(1)"))
        assertNull(NativeMarkdownParser.sanitizeLinkUrl("JAVASCRIPT:void(0)"))
        assertNull(NativeMarkdownParser.sanitizeLinkUrl("file:///etc/passwd"))
        assertNull(NativeMarkdownParser.sanitizeLinkUrl("content://com.example/secret"))
        assertNull(NativeMarkdownParser.sanitizeLinkUrl("data:text/html,hi"))
        assertNull(NativeMarkdownParser.sanitizeLinkUrl("intent://scan/#Intent"))
        assertNull(NativeMarkdownParser.sanitizeLinkUrl("https://"))
        assertEquals("https://musedesk.cc", NativeMarkdownParser.sanitizeLinkUrl("https://musedesk.cc"))
    }

    @Test
    fun parsesBalancedParenthesesUrlsWithSafeUnclosedFallbackAndSchemeBlocking() {
        // 1. Valid URL containing balanced parentheses (e.g. Wikipedia)
        val wikiMd = "参考 [Kotlin](https://en.wikipedia.org/wiki/Kotlin_(programming_language)) 文档"
        val wikiInlines = (NativeMarkdownParser.parse(wikiMd).single() as MarkdownBlock.Paragraph).inlines
        val wikiLinks = wikiInlines.filterIsInstance<MarkdownInline.Link>()
        assertEquals(1, wikiLinks.size)
        assertEquals("Kotlin", wikiLinks[0].label)
        assertEquals("https://en.wikipedia.org/wiki/Kotlin_(programming_language)", wikiLinks[0].url)
        val wikiPlain = wikiInlines.filterIsInstance<MarkdownInline.Text>().joinToString("") { it.text }
        assertEquals("参考  文档", wikiPlain)

        // 2. Unclosed parenthesis or whitespace/newline inside URL safely falls back to plain text
        val unclosedMd = "未闭合 [Broken](https://example.com/a_(b) 以及 [Cross](https://example.com/a_(b)\nnext)"
        val unclosedBlocks = NativeMarkdownParser.parse(unclosedMd)
        val allLinks = unclosedBlocks
            .filterIsInstance<MarkdownBlock.Paragraph>()
            .flatMap { it.inlines }
            .filterIsInstance<MarkdownInline.Link>()
        assertTrue(allLinks.isEmpty())

        // 3. Dangerous javascript: scheme with nested parentheses remains strictly blocked
        val xssMd = "点这里 [危险](javascript:alert(1)) 和 [嵌套](javascript:fn(a(b)))"
        val xssInlines = (NativeMarkdownParser.parse(xssMd).single() as MarkdownBlock.Paragraph).inlines
        assertTrue(xssInlines.filterIsInstance<MarkdownInline.Link>().isEmpty())
        val xssPlain = xssInlines.filterIsInstance<MarkdownInline.Text>().joinToString("") { it.text }
        assertTrue(xssPlain.contains("危险"))
        assertTrue(xssPlain.contains("嵌套"))
        assertTrue(!xssPlain.contains("javascript:"))
        assertTrue(!xssPlain.contains("alert(1)"))
    }
}
