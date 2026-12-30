package cc.musedesk.app

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.QueuedMessageItem
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.AgentControlActions
import cc.musedesk.app.state.AgentControlHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.ui.screens.formatQueuedPreview
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ThreadQueueTest {

    @Test
    fun `parses host state queuedMessages, updates via thread queue updated, clears on thread cleared, and formats image-only items`() {
        val hostBody = JSONObject()
            .put("threads", JSONArray().put(JSONObject().put("id", "dm-1").put("type", "dm").put("name", "开发助手")))
            .put(
                "queuedMessages",
                JSONObject().put(
                    "dm-1",
                    JSONArray()
                        .put(JSONObject().put("id", "q1").put("text", "补充一条需求").put("enqueuedAt", 100L))
                        .put(JSONObject().put("id", "q2").put("text", "").put("attachmentCount", 2).put("enqueuedAt", 200L))
                )
            )
        val snap = ProtocolParser.parseHostState(hostBody)
        assertEquals(1, snap.threads.size)
        assertEquals(listOf("q1", "q2"), snap.threads.first().queuedMessages.map { it.id })
        assertEquals("[附 2 张图片]", formatQueuedPreview(snap.threads.first().queuedMessages[1]))
        assertEquals("看图 [附 1 张图片]", formatQueuedPreview(QueuedMessageItem(id = "q3", text = "看图", attachmentCount = 1)))

        val initial = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner", threads = snap.threads)
        val updated = SearchAndSchedulesHelper.reduceAuxEnvelope(
            initial,
            "thread.queue.updated",
            JSONObject().put("threadId", "dm-1").put("items", JSONArray().put(JSONObject().put("id", "q3").put("text", "第三条"))),
            "dm-1"
        )!!.state
        assertEquals(listOf("q3"), updated.threads.first().queuedMessages.map { it.id })

        // thread.cleared clears both messages and queuedMessages to prevent ghost queue bars.
        val cleared = SearchAndSchedulesHelper.reduceAuxEnvelope(
            updated,
            "thread.cleared",
            JSONObject().put("threadId", "dm-1")
        )!!.state
        assertTrue(cleared.threads.first().queuedMessages.isEmpty())

        // Shared member still receives read-only thread.queue.updated for their authorized thread.
        val shared = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE,
            threads = listOf(ThreadSummary(id = "dm-1", type = "dm", name = "协作助手"))
        )
        val sharedUpdated = SearchAndSchedulesHelper.reduceAuxEnvelope(
            shared,
            "thread.queue.updated",
            JSONObject().put("threadId", "dm-1").put("items", JSONArray().put(JSONObject().put("id", "q9").put("text", "只读排队")))
        )!!.state
        assertEquals(listOf("q9"), sharedUpdated.threads.first().queuedMessages.map { it.id })
    }

    @Test
    fun `owner queue controls enforce 1500ms steer throttle and block non-owners at actions`() {
        val ownerFlow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner"))
        val ownerSent = mutableListOf<Triple<String, String, JSONObject>>()
        val ownerActions = AgentControlActions({ t, tid, _, b -> ownerSent.add(Triple(t, tid, b)); true }, ownerFlow)

        assertTrue(ownerActions.steerQueueNow("dm-1", nowMs = 10_000L))
        assertFalse(ownerActions.steerQueueNow("dm-1", nowMs = 10_500L)) // throttled within 1500ms
        assertTrue(ownerActions.steerQueueNow("dm-1", nowMs = 11_600L))
        assertTrue(ownerActions.removeQueuedMessage("dm-1", "q1"))
        assertTrue(ownerActions.clearThreadQueue("dm-1"))
        assertEquals(
            listOf("queue.steerNow", "queue.steerNow", "queue.remove", "queue.clear"),
            ownerSent.map { it.first }
        )
        assertEquals("q1", ownerSent[2].third.optString("messageId"))
        assertEquals("dm-1", ownerSent[2].second)

        // Both isolated_tenant and shared_scope members are strictly blocked from sending queue mutations.
        val nonOwners = listOf(
            MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT),
            MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        )
        nonOwners.forEach { st ->
            val sent = mutableListOf<String>()
            val actions = AgentControlActions({ t, _, _, _ -> sent.add(t); true }, MutableStateFlow(st))
            assertFalse(actions.steerQueueNow("dm-1", nowMs = 20_000L))
            assertFalse(actions.removeQueuedMessage("dm-1", "q1"))
            assertFalse(actions.clearThreadQueue("dm-1"))
            assertTrue(sent.isEmpty())
        }
        assertEquals(JSONObject().put("messageId", "q1").toString(), AgentControlHelper.buildQueueRemoveBody("q1").toString())
    }
}
