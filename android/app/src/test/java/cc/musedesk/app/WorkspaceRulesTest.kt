package cc.musedesk.app

import cc.musedesk.app.core.MAX_WORKSPACE_ACTIVE_RULES
import cc.musedesk.app.core.MAX_WORKSPACE_RULE_RUNES
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WorkspaceRuleItem
import cc.musedesk.app.core.WorkspaceRulesState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.countUnicodeRunes
import cc.musedesk.app.core.effectiveRulesWorkspaceId
import cc.musedesk.app.core.validateRuleDraft
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkspaceRulesActions
import cc.musedesk.app.state.WorkspaceRulesReducer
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

class WorkspaceRulesTest {

    @Test
    fun `workspace normalization, unicode rune limit, and 30-rule cap allow editing existing active rule`() {
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, effectiveRulesWorkspaceId(""))
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, effectiveRulesWorkspaceId("all"))
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, effectiveRulesWorkspaceId("ws_shared"))
        assertEquals("ws-proj", effectiveRulesWorkspaceId("ws-proj"))

        val emoji300 = "\uD83D\uDE80".repeat(MAX_WORKSPACE_RULE_RUNES)
        assertEquals(MAX_WORKSPACE_RULE_RUNES, countUnicodeRunes(emoji300))
        assertNull(validateRuleDraft(emoji300, "", emptyList()))
        assertNotNull(validateRuleDraft(emoji300 + "a", "", emptyList()))

        val thirtyActive = (1..MAX_WORKSPACE_ACTIVE_RULES).map { i ->
            WorkspaceRuleItem(id = "r$i", workspaceId = "ws-a", content = "规矩 $i", status = "active")
        }
        assertNotNull(validateRuleDraft("第 31 条新規矩", "", thirtyActive))
        // Editing an existing active rule at 30/30 is allowed (excludes self, matching Node countActiveRulesExcluding).
        assertNull(validateRuleDraft("修改后的规矩 1", "r1", thirtyActive))
    }

    @Test
    fun `cross-workspace and closed-sheet responses are dropped while matching workspace responses update state`() {
        val owner = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            rulesState = WorkspaceRulesState(activeWorkspaceId = "ws-alpha", loading = true)
        )
        val otherWsBody = JSONObject()
            .put("ok", true)
            .put("workspaceId", "ws-beta")
            .put("items", JSONArray().put(JSONObject().put("id", "leak").put("content", "其他空间规矩")))
        val dropped = SearchAndSchedulesHelper.reduceAuxEnvelope(owner, "workspace.rules.list.result", otherWsBody)!!.state
        assertTrue(dropped.rulesState.items.isEmpty())
        assertTrue(dropped.rulesState.loading)

        val closed = owner.copy(rulesState = WorkspaceRulesState(activeWorkspaceId = ""))
        val closedDrop = SearchAndSchedulesHelper.reduceAuxEnvelope(
            closed,
            "workspace.rules.upsert.result",
            JSONObject().put("ok", true).put("workspaceId", "ws-alpha").put("items", JSONArray().put(JSONObject().put("id", "r1").put("content", "A")))
        )!!.state
        assertTrue(closedDrop.rulesState.items.isEmpty())

        val matched = SearchAndSchedulesHelper.reduceAuxEnvelope(
            owner,
            "workspace.rules.list.result",
            JSONObject().put("ok", true).put("workspaceId", "ws-alpha").put("items", JSONArray().put(JSONObject().put("id", "r1").put("content", "必须写单测")))
        )!!.state
        assertFalse(matched.rulesState.loading)
        assertEquals(listOf("r1"), matched.rulesState.items.map { it.id })
    }

    @Test
    fun `save error and timeout preserve draft, pendingRuleIds blocks double-click, and disconnect clears state`() {
        val initial = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            selectedWorkspaceId = "ws-a",
            rulesState = WorkspaceRulesState(
                activeWorkspaceId = "ws-a",
                items = listOf(WorkspaceRuleItem(id = "r1", workspaceId = "ws-a", content = "旧规矩"))
            )
        )
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val flow = MutableStateFlow(initial)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = WorkspaceRulesActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)
            assertTrue(actions.upsertRule("", "新增规矩"))
            assertTrue(flow.value.rulesState.saving)
            assertFalse(actions.upsertRule("", "连点"))
            assertEquals("workspace.rules.upsert", sent.last().first)

            val failed = WorkspaceRulesReducer.reduceRulesEnvelope(
                flow.value, "workspace.rules.upsert.result", JSONObject().put("ok", false).put("workspaceId", "ws-a").put("error", "写入失败")
            ).state
            assertFalse(failed.rulesState.saving)
            assertEquals("写入失败", failed.rulesState.saveError)
            assertEquals(0, failed.rulesState.saveSuccessNonce)

            val timedOut = WorkspaceRulesReducer.applySaveTimeout(failed.copy(rulesState = failed.rulesState.copy(saving = true)), "ws-a")
            assertFalse(timedOut.rulesState.saving)
            assertTrue(timedOut.rulesState.saveError.contains("超时"))

            flow.value = failed
            assertTrue(actions.setRuleStatus("r1", "archived"))
            assertFalse(actions.setRuleStatus("r1", "active")) // blocked by pendingRuleIds
            assertFalse(actions.deleteRule("r1")) // blocked by pendingRuleIds

            val disc = WorkspaceRulesReducer.clearOnDisconnect(flow.value)
            assertEquals("", disc.activeWorkspaceId)
            assertTrue(disc.pendingRuleIds.isEmpty())
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `shared_scope is strictly blocked at actions and reducers while isolated_tenant is allowed`() {
        val shared = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        val isolated = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT, selectedWorkspaceId = "ws-iso")
        assertTrue(shared.isSharedMember)
        assertFalse(isolated.isSharedMember)

        val sharedSent = mutableListOf<String>()
        val isoSent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sharedActions = WorkspaceRulesActions(scope, { t, _, _, _ -> sharedSent.add(t); true }, MutableStateFlow(shared))
            assertFalse(sharedActions.loadRules("ws-a"))
            assertFalse(sharedActions.upsertRule("", "越权"))
            assertFalse(sharedActions.setRuleStatus("r1", "archived"))
            assertFalse(sharedActions.deleteRule("r1"))
            assertTrue(sharedSent.isEmpty())

            val isoActions = WorkspaceRulesActions(scope, { t, _, _, _ -> isoSent.add(t); true }, MutableStateFlow(isolated))
            assertTrue(isoActions.loadRules("ws-iso"))
            assertEquals(listOf("workspace.rules.list"), isoSent)
        } finally {
            scope.cancel()
        }

        val sharedRed = WorkspaceRulesReducer.reduceRulesEnvelope(
            shared.copy(rulesState = WorkspaceRulesState(activeWorkspaceId = "ws-a")),
            "workspace.rules.list.result",
            JSONObject().put("ok", true).put("workspaceId", "ws-a").put("items", JSONArray().put(JSONObject().put("id", "r1").put("content", "机密")))
        ).state
        assertTrue(sharedRed.rulesState.items.isEmpty())
    }
}
