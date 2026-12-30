package cc.musedesk.app

import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.AgentControlActions
import cc.musedesk.app.state.AgentControlHelper
import cc.musedesk.app.state.EngineOption
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentControlTest {

    @Test
    fun `permission mode strictly allows auto ask readonly and rejects plan`() {
        assertTrue(AgentControlHelper.isValidPermissionMode("auto"))
        assertTrue(AgentControlHelper.isValidPermissionMode("ask"))
        assertTrue(AgentControlHelper.isValidPermissionMode("readonly"))
        assertFalse(AgentControlHelper.isValidPermissionMode("plan"))
        assertEquals("readonly", AgentControlHelper.buildSetPermissionBody("a1", "readonly").getString("permissionMode"))

        val parsed = ProtocolParser.parseSingleAgent(
            JSONObject().put("id", "a1").put("name", "审查员").put("permissionMode", "readonly")
        )
        assertNotNull(parsed)
        assertEquals("readonly", parsed!!.permissionMode)

        val ownerState = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner")
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val actions = AgentControlActions({ t, _, _, b -> sent.add(t to b); true }, MutableStateFlow(ownerState))
        assertFalse(actions.setAgentPermission("a1", "plan"))
        assertTrue(actions.setAgentPermission("a1", "readonly"))
        assertEquals(1, sent.size)
        assertEquals("agent.setPermission", sent[0].first)
        assertEquals("readonly", sent[0].second.getString("permissionMode"))
    }

    @Test
    fun `isolated tenant strips builtin CLI engines in reducer, selector, and action guard`() {
        val isoState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT
        )
        val resultBody = JSONObject()
            .put("ok", true)
            .put(
                "builtinEngines",
                JSONArray()
                    .put(JSONObject().put("engine", "claude").put("displayName", "Claude").put("loggedIn", true))
                    .put(JSONObject().put("engine", "codex").put("displayName", "Codex").put("loggedIn", true))
            )
            .put(
                "customEngines",
                JSONArray()
                    .put(JSONObject().put("id", "kimi").put("displayName", "Kimi CLI").put("loggedIn", true))
                    .put(JSONObject().put("id", "custom-deepseek").put("displayName", "DeepSeek Proxy").put("loggedIn", true))
            )
        val reduced = SearchAndSchedulesHelper.reduceAuxEnvelope(isoState, "engines.list.result", resultBody)!!.state
        val visible = AgentControlHelper.visibleEnginesForState(reduced)
        assertEquals(1, visible.size)
        assertEquals("custom-deepseek", visible[0].id)

        val sent = mutableListOf<String>()
        val flow = MutableStateFlow(reduced)
        val actions = AgentControlActions({ t, _, _, _ -> sent.add(t); true }, flow)
        assertFalse(actions.switchAgentEngine("a1", "claude"))
        assertFalse(actions.switchAgentEngine("a1", "antigravity"))
        assertTrue(actions.switchAgentEngine("a1", "custom-deepseek"))
        assertEquals(listOf("agent.switchEngine"), sent)
    }

    @Test
    fun `thread cleared wipes messages, resets runStatus and typingAgentIds, and interrupt debounces double tap`() {
        val ownerState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            threads = listOf(
                ThreadSummary(
                    id = "dm-1", type = "dm", name = "助手",
                    messages = listOf(ChatMessageItem(id = "m1", from = "user", text = "hi")),
                    totalMessages = 1, lastMessageId = 10L, lastMessagePreview = "hi",
                    runStatus = "running", typingAgentIds = listOf("a1")
                )
            )
        )
        val sent = mutableListOf<String>()
        val flow = MutableStateFlow(ownerState)
        val actions = AgentControlActions({ t, _, _, _ -> sent.add(t); true }, flow)
        assertTrue(actions.interruptThread("dm-1", nowMs = 10_000L))
        assertFalse(actions.interruptThread("dm-1", nowMs = 10_500L)) // debounced
        assertTrue(actions.interruptThread("dm-1", nowMs = 12_000L))
        assertTrue(actions.clearThread("dm-1"))
        assertEquals(listOf("turn.interrupt", "turn.interrupt", "thread.clear"), sent)

        val cleared = SearchAndSchedulesHelper.reduceAuxEnvelope(
            flow.value, "thread.cleared", JSONObject().put("threadId", "dm-1")
        )!!.state
        val th = cleared.threads.first()
        assertTrue(th.messages.isEmpty())
        assertEquals(0, th.totalMessages)
        assertEquals("idle", th.runStatus)
        assertTrue(th.typingAgentIds.isEmpty())
    }

    @Test
    fun `shared scope member is strictly blocked across all 4 layers`() {
        val sharedState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE,
            availableEngines = listOf(EngineOption("custom-api", "API", false, true)),
            threads = listOf(
                ThreadSummary(id = "g1", type = "group", name = "共享群", messages = listOf(ChatMessageItem(id = "m1", from = "user", text = "hello")))
            )
        )
        assertTrue(AgentControlHelper.visibleEnginesForState(sharedState).isEmpty())

        val afterClear = AgentControlHelper.reduceControlEnvelope(sharedState, "thread.cleared", JSONObject().put("threadId", "g1")).state
        assertEquals(1, afterClear.threads.first().messages.size)

        val sent = mutableListOf<String>()
        val actions = AgentControlActions({ t, _, _, _ -> sent.add(t); true }, MutableStateFlow(sharedState))
        assertFalse(actions.interruptThread("g1"))
        assertFalse(actions.clearThread("g1"))
        assertFalse(actions.loadEngines())
        assertFalse(actions.switchAgentEngine("a1", "custom-api"))
        assertFalse(actions.setAgentPermission("a1", "ask"))
        assertTrue(sent.isEmpty())
    }
}
