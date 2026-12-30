package cc.musedesk.app.state

import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.MessageActionHelper
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * JVM unit tests for Wave 6G Swimlane B (AC-3):
 * - MessageActionHelper copy/summary stripping `<!--MUSEDESK_DETAILS-->`
 * - `hasDistinctSummary` & `formatQuoteReply` 120-char truncation / duplicate-header guard
 * - Wave 6F CR P2-1 fix: `cancelSearchJobs()` must NOT cancel `hubImportTimeoutJob`
 */
class MessageActionAndJobIsolationTest {

    @Test
    fun ac3_extractCopyableSummary_stripsDetailsMarkerAndRespectsUserMessages() {
        val longDetails = (1..12).joinToString("\n") { "第 $it 行详细日志内容用于触发详情折叠。" }
        val aiMsg = ChatMessageItem(
            id = "m_ai_1",
            from = "agent-1",
            text = "  结论：门禁全绿，可以发版。\n<!--MUSEDESK_DETAILS-->\n$longDetails  "
        )
        assertEquals(
            "结论：门禁全绿，可以发版。\n<!--MUSEDESK_DETAILS-->\n$longDetails",
            MessageActionHelper.extractCopyableFullText(aiMsg)
        )
        val summary = MessageActionHelper.extractCopyableSummary(aiMsg)
        assertEquals("结论：门禁全绿，可以发版。", summary)
        assertFalse(summary.contains("MUSEDESK_DETAILS"))
        assertTrue(MessageActionHelper.hasDistinctSummary(aiMsg))

        val plainAiMsg = ChatMessageItem(id = "m_ai_2", from = "agent-1", text = "收到，立即处理。")
        assertFalse(MessageActionHelper.hasDistinctSummary(plainAiMsg))

        val streamingAiMsg = aiMsg.copy(streaming = true)
        assertFalse(MessageActionHelper.hasDistinctSummary(streamingAiMsg))

        val userMsg = ChatMessageItem(id = "m_u_1", from = "user", text = "  请检查 <!--MUSEDESK_DETAILS--> 原文  ")
        assertFalse(MessageActionHelper.hasDistinctSummary(userMsg))
        assertEquals("请检查 <!--MUSEDESK_DETAILS--> 原文", MessageActionHelper.extractCopyableSummary(userMsg))
    }

    @Test
    fun ac3_formatQuoteReply_truncatesTo120CharsAndPreventsDuplicateHeader() {
        val longSummary = "甲".repeat(150)
        val aiMsg = ChatMessageItem(
            id = "m_ai_long",
            from = "agent-2",
            text = "$longSummary\n\n<!--MUSEDESK_DETAILS-->\n" + "详细展开内容。".repeat(40)
        )
        val quoted = MessageActionHelper.formatQuoteReply("架构师", aiMsg, existingDraft = "")
        val expectedHeader = "> 架构师：${"甲".repeat(119)}…"
        assertEquals("$expectedHeader\n\n", quoted)
        assertFalse(quoted.contains("MUSEDESK_DETAILS"))

        // Merging with existing draft prepends quote header
        val merged = MessageActionHelper.formatQuoteReply("架构师", aiMsg, existingDraft = "同意这个方案")
        assertEquals("$expectedHeader\n\n同意这个方案", merged)

        // Calling quote reply again on same message does not stack duplicate quote header
        val deduped = MessageActionHelper.formatQuoteReply("架构师", aiMsg, existingDraft = merged)
        assertEquals(merged, deduped)
    }

    @Test
    fun ac3_resolveSenderLabel_handlesOwnMemberAndAgentCorrectly() {
        val own = ChatMessageItem(id = "1", from = "user", text = "hi", senderUserId = "u1", senderName = "老板")
        val member = ChatMessageItem(id = "2", from = "user", text = "hi", senderUserId = "u2", senderName = "小王", senderRole = "member")
        val agent = ChatMessageItem(id = "3", from = "ag_1", text = "done")

        assertEquals("我", MessageActionHelper.resolveSenderLabel(own, "u1", "AI"))
        assertEquals("小王", MessageActionHelper.resolveSenderLabel(member, "u1", "AI"))
        assertEquals("后端工程师", MessageActionHelper.resolveSenderLabel(agent, "u1", "后端工程师"))
    }

    @Test
    fun ac3_cancelSearchJobs_doesNotCancelHubImportTimeoutJob() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val stateFlow = MutableStateFlow(
                MuseDeskUiState(
                    wsState = WsConnState.CONNECTED,
                    selectedWorkspaceId = "ws_alpha",
                    accessRole = "owner"
                )
            )
            val sentTypes = mutableListOf<String>()
            val actions = SearchAndSchedulesActions(
                scope = scope,
                sendWs = { type, _, _, _ -> sentTypes.add(type); true },
                uiState = stateFlow,
                onToast = {}
            )

            val bundle = JSONObject()
                .put("schemaVersion", 1)
                .put("kind", "musedesk.team_bundle")
                .put("bundleName", "测试班底")
                .put("agents", JSONArray().put(JSONObject().put("localRef", "m1").put("name", "A").put("role", "R")))
            actions.importHubBundle(bundle, "ws_alpha")

            assertTrue(stateFlow.value.hubImporting)
            assertTrue(actions.isHubImportTimeoutActive())
            assertEquals(listOf("team.bundle.import"), sentTypes)

            // Typing & clearing workspace search must cancel search jobs ONLY, keeping hubImportTimeoutJob alive
            actions.updateWorkspaceSearch("发版")
            assertTrue(actions.isSearchJobActive())
            assertTrue(actions.isHubImportTimeoutActive())

            actions.clearWorkspaceSearch()
            assertFalse(actions.isSearchJobActive())
            assertTrue("hubImportTimeoutJob must survive clearWorkspaceSearch/cancelSearchJobs", actions.isHubImportTimeoutActive())

            // Host switch / logout / disconnect calls cancelAllJobs() which cancels hubImportTimeoutJob
            actions.cancelAllJobs()
            assertFalse(actions.isHubImportTimeoutActive())
        } finally {
            scope.cancel()
        }
    }
}
