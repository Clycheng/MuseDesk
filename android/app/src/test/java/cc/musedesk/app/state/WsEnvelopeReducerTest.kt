package cc.musedesk.app.state

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.ThreadSummary
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WsEnvelopeReducerTest {

    @Test
    fun reducesStreamingDeltaAndTurnCompletion() {
        val base = MuseDeskUiState(
            agents = listOf(AgentSummary(id = "a1", name = "架构师")),
            threads = listOf(ThreadSummary(id = "t1", type = "group", name = "研发群"))
        )
        val r1 = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1000,"body":{"type":"turn.started"}}""")
        )
        assertTrue(r1.state.threads[0].typingAgentIds.contains("a1"))

        val r2 = WsEnvelopeReducer.reduce(
            r1.state,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1001,"body":{"type":"text.delta","text":"结论：已完成"}}""")
        )
        assertEquals(1, r2.state.threads[0].messages.size)
        assertTrue(r2.state.threads[0].messages[0].streaming)

        val r3 = WsEnvelopeReducer.reduce(
            r2.state,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1002,"body":{"type":"turn.completed"}}""")
        )
        assertFalse(r3.state.threads[0].messages[0].streaming)
        assertTrue(r3.state.threads[0].typingAgentIds.isEmpty())
        assertNotNull(r3.completedAiMessage)
    }

    @Test
    fun deduplicatesOptimisticMessageWhenCommittedByNode() {
        val optimistic = ChatMessageItem(id = "uc_mob_1", from = "user", text = "hello", clientMsgId = "mob_1")
        val committed = ChatMessageItem(id = "t1_db_42", dbId = 42L, from = "user", text = "hello", clientMsgId = "mob_1")
        val merged = WsEnvelopeReducer.mergeDedupMessages(listOf(optimistic), listOf(committed))
        assertEquals(1, merged.size)
        assertEquals(42L, merged[0].dbId)
    }

    @Test
    fun addsAndResolvesPermissionApprovalCards() {
        val base = MuseDeskUiState(
            agents = listOf(AgentSummary(id = "a1", name = "运维")),
            threads = listOf(ThreadSummary(id = "t1", type = "group", name = "上线群", workspaceId = "ws-1"))
        )
        val added = WsEnvelopeReducer.reduce(
            base,
            JSONObject(
                """{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1000,"body":{"type":"permission.requested","requestId":"req-9","action":"执行发布","command":"bash deploy.sh"}}"""
            )
        )
        assertEquals(1, added.state.approvals.size)
        assertEquals("req-9", added.state.approvals[0].id)

        val resolved = WsEnvelopeReducer.reduce(
            added.state,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","body":{"type":"permission.resolved","requestId":"req-9"}}""")
        )
        assertTrue(resolved.state.approvals.isEmpty())
    }
}
