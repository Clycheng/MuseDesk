package cc.musedesk.app

import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadMemoryParser
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.ControllerActionHelpers
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.ThreadMemoryActions
import cc.musedesk.app.state.ThreadMemoryHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ThreadMemoryTest {

    private fun memoryStateBody(threadId: String = "dm-1", usedPercent: Double = 64.2, epochNum: Int = 2): JSONObject =
        JSONObject()
            .put("threadId", threadId)
            .put(
                "items",
                JSONArray()
                    .put(
                        JSONObject()
                            .put("id", "m1")
                            .put("threadId", threadId)
                            .put("slot", "constraint")
                            .put("content", "严禁提交密钥文件")
                            .put("source", "user_locked")
                            .put("locked", true)
                            .put("status", "active")
                    )
                    .put(
                        JSONObject()
                            .put("id", "m2")
                            .put("threadId", threadId)
                            .put("slot", "decision")
                            .put("content", "旧方案已归档")
                            .put("locked", false)
                            .put("status", "archived")
                    )
            )
            .put(
                "health",
                JSONObject()
                    .put("threadId", threadId)
                    .put("contextTokens", 128_400)
                    .put("contextWindow", 200_000)
                    .put("usedPercent", usedPercent)
                    .put("epochNum", epochNum)
                    .put("autoHandoff", false)
                    .put("softThreshold", 70)
                    .put("hardThreshold", 78)
            )

    @Test
    fun `parses memory state snapshot and routes via SearchAndSchedulesHelper`() {
        val ownerState = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner")
        val red = SearchAndSchedulesHelper.reduceAuxEnvelope(ownerState, "memory.state", memoryStateBody())
        assertNotNull(red)
        val snap = red!!.state.threadMemory.byThreadId["dm-1"]
        assertNotNull(snap)
        assertEquals(2, snap!!.items.size)
        assertEquals("constraint", snap.items[0].slot)
        assertTrue(snap.items[0].locked)
        assertEquals("archived", snap.items[1].status)
        assertEquals(64, snap.health.usedPercent)
        assertEquals(2, snap.health.epochNum)
        assertFalse(snap.health.autoHandoff)
        assertEquals("128k", ThreadMemoryParser.formatTokens(snap.health.contextTokens))
    }

    @Test
    fun `shared scope member is strictly blocked at both action and reducer layers`() {
        val sharedState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE
        )
        assertTrue(sharedState.isSharedMember)

        val red = ThreadMemoryHelper.reduceMemoryEnvelope(sharedState, "memory.state", memoryStateBody())
        assertTrue(red.state.threadMemory.byThreadId.isEmpty())

        val sent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = ThreadMemoryActions(scope, { t, _, _, _ -> sent.add(t); true }, MutableStateFlow(sharedState))
            assertFalse(actions.loadMemory("dm-1"))
            assertFalse(actions.upsertMemory("dm-1", "constraint", "禁止越权", true))
            assertFalse(actions.deleteMemory("dm-1", "m1"))
            assertFalse(actions.toggleLock("dm-1", "m1", true))
            assertFalse(actions.setStatus("dm-1", "m1", "archived"))
            assertFalse(actions.setAutoHandoff("dm-1", true))
            assertFalse(actions.triggerHandoff("dm-1"))
            assertTrue(sent.isEmpty())
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `isolated tenant can use all memory commands and handles handoff ok, error, and timeout`() {
        val isoState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT
        )
        assertFalse(isoState.isSharedMember)

        val sent = mutableListOf<Pair<String, JSONObject>>()
        val flow = MutableStateFlow(isoState)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = ThreadMemoryActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)
            assertTrue(actions.loadMemory("dm-1"))
            assertTrue(actions.upsertMemory("dm-1", "constraint", "遵守隔离边界", true))
            assertTrue(actions.toggleLock("dm-1", "m1", false))
            assertTrue(actions.setStatus("dm-1", "m1", "archived"))
            assertTrue(actions.deleteMemory("dm-1", "m1"))
            assertTrue(actions.setAutoHandoff("dm-1", true))
            assertTrue(actions.triggerHandoff("dm-1"))
            assertFalse(actions.triggerHandoff("dm-1")) // double-click blocked while loading
            assertEquals(7, sent.size)
            assertEquals("manual", sent.last().second.optString("reason"))

            val failBody = JSONObject()
                .put("ok", false)
                .put("threadId", "dm-1")
                .put("error", "AI 正在回复，请稍后整理")
            val afterFail = ThreadMemoryHelper.reduceMemoryEnvelope(flow.value, "memory.handoff.result", failBody).state
            assertFalse(afterFail.threadMemory.handoffLoading)
            assertEquals("AI 正在回复，请稍后整理", afterFail.toastMessage)

            val okBody = JSONObject()
                .put("ok", true)
                .put("threadId", "dm-1")
                .put("state", memoryStateBody("dm-1", usedPercent = 8.0, epochNum = 3))
            val afterOk = ThreadMemoryHelper.reduceMemoryEnvelope(afterFail, "memory.handoff.result", okBody).state
            assertFalse(afterOk.threadMemory.handoffLoading)
            assertEquals(3, afterOk.threadMemory.byThreadId["dm-1"]?.health?.epochNum)

            val pending = afterOk.copy(
                threadMemory = afterOk.threadMemory.copy(handoffLoading = true, handoffThreadId = "dm-1")
            )
            val afterTimeout = ThreadMemoryHelper.applyHandoffTimeout(pending, "dm-1")
            assertFalse(afterTimeout.threadMemory.handoffLoading)
            assertTrue(afterTimeout.toastMessage.contains("超时"))
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `disconnect and host switch wipe cached thread memory and loading states`() {
        val populated = ThreadMemoryHelper.reduceMemoryEnvelope(
            MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner"),
            "memory.state",
            memoryStateBody("dm-1")
        ).state.let {
            it.copy(threadMemory = it.threadMemory.copy(handoffLoading = true, handoffThreadId = "dm-1"))
        }
        assertNotNull(populated.threadMemory.byThreadId["dm-1"])

        val disconnected = ControllerActionHelpers.applyWsStateChange(populated, WsConnState.RECONNECTING, "重连中")
        assertNull(disconnected.threadMemory.byThreadId["dm-1"])
        assertFalse(disconnected.threadMemory.handoffLoading)

        val switched = ControllerActionHelpers.applyHostSwitch(
            populated,
            HostSummary(id = "h2", name = "Host 2", status = "online"),
            null,
            emptyMap(),
            emptyMap()
        )
        assertTrue(switched.threadMemory.byThreadId.isEmpty())
        assertFalse(switched.threadMemory.handoffLoading)
    }
}
