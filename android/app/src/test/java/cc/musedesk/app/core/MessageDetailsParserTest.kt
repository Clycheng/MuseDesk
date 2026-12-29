package cc.musedesk.app.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MessageDetailsParserTest {

    @Test
    fun splitsSummaryAndDetailsOutsideCodeFences() {
        val raw = """
            结论：已完成 API 改造并全部通过回归。
            - 耗时 42s，零回归
            <!--MUSEDESK_DETAILS-->
            详细过程：
            1. 更新了路由层
            2. 新增了 12 条单测
            3. 覆盖了并发竞态
            4. 核验了边界条件
            5. 补齐了监控指标
            6. 更新了部署文档
            7. 清理了临时文件
            8. 检查了内存占用
            9. 复核了错误日志
            """.trimIndent()

        val res = MessageDetailsParser.split(raw, streaming = false)
        assertTrue(res.hasDetails)
        assertTrue(res.shouldUseSheet)
        assertTrue(res.summary.contains("已完成 API 改造"))
        assertTrue(res.details.contains("新增了 12 条单测"))
    }

    @Test
    fun ignoresMarkerInsideMarkdownCodeFence() {
        val raw = """
            示例用法：
            ```markdown
            摘要
            <!--MUSEDESK_DETAILS-->
            详情
            ```
            """.trimIndent()
        val res = MessageDetailsParser.split(raw, streaming = false)
        assertFalse(res.hasDetails)
    }

    @Test
    fun stripsTrailingPartialMarkerWhileStreaming() {
        val streaming = "结论已完成<!--MUSEDESK_DET"
        val res = MessageDetailsParser.split(streaming, streaming = true)
        assertEquals("结论已完成", res.summary)
        assertFalse(res.hasDetails)
    }

    @Test
    fun doesNotFoldShortMessageUnder180Chars() {
        val raw = "结论：已完成。\n<!--MUSEDESK_DETAILS-->\n细节：共修改 1 行。"
        val res = MessageDetailsParser.split(raw, streaming = false)
        assertFalse(res.hasDetails)
        assertTrue(res.summary.contains("共修改 1 行"))
    }

    @Test
    fun detectsHiddenRiskWithWordBoundaryZeroSafety() {
        val benignDetails = "回归完成，共0个报错，0 阻断，0 errors，全部通过。"
        val benignFlags = MessageDetailsParser.detectHiddenRiskFlags("结论通过", benignDetails)
        assertEquals("Unexpected benign flags: $benignFlags", emptyList<String>(), benignFlags)

        val realRiskDetails = "发现 10 个阻断问题与 P0 阻断项，需要人工确认。"
        val flags = MessageDetailsParser.detectHiddenRiskFlags("结论：已整理完毕", realRiskDetails)
        assertTrue(flags.contains("P0") || flags.contains("阻断"))
    }

    @Test
    fun extractsConciseSpokenSummaryForTts() {
        val raw = """
            ### 结论：发布就绪
            - [查看报告](https://musedesk.cc)
            - 耗时 `12s`
            <!--MUSEDESK_DETAILS-->
            这里是很长的技术细节，不应该被 TTS 朗读。
            """.trimIndent()
        val spoken = MessageDetailsParser.extractSpokenSummary(raw)
        assertTrue(spoken.contains("结论：发布就绪"))
        assertTrue(spoken.contains("查看报告"))
        assertFalse(spoken.contains("不应该被 TTS 朗读"))
    }
}
