package cc.musedesk.app

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.AgentAdminStyleActions
import cc.musedesk.app.state.AgentAdminStyleHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.TeamCreateHelper
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentAdminStyleTest {

    private fun sampleWorkspaces(): List<WorkspaceSummary> = listOf(
        WorkspaceSummary(id = "ws_alpha", name = "Alpha 项目", rootPath = "/work/alpha/"),
        WorkspaceSummary(id = "ws_beta", name = "Beta 项目", rootPath = "/work/beta")
    )

    private fun sampleState(
        accessRole: String = "owner",
        accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE,
        wsState: WsConnState = WsConnState.CONNECTED
    ): MuseDeskUiState = MuseDeskUiState(
        wsState = wsState,
        accessRole = accessRole,
        accessMode = accessMode,
        workspaces = sampleWorkspaces(),
        agents = listOf(
            AgentSummary(id = "ag_1", name = "秘书甲", workspacePath = "/work/alpha", isPlatformAdmin = true),
            AgentSummary(id = "ag_2", name = "研发乙", workspacePath = "/work/beta", isPlatformAdmin = false)
        ),
        threads = listOf(
            ThreadSummary(id = "dm-ag_1", type = "dm", name = "秘书甲", agentId = "ag_1", workspaceId = "ws_alpha", workspacePath = "/work/alpha", isPlatformSecretary = true),
            ThreadSummary(id = "dm-ag_2", type = "dm", name = "研发乙", agentId = "ag_2", workspaceId = "ws_beta", workspacePath = "/work/beta", isPlatformSecretary = false)
        )
    )

    @Test
    fun asymmetricPermissionsAndSelfCopyGuardsEnforced() {
        val sent = mutableListOf<Triple<String, String, JSONObject>>()
        val send: (String, String, String, JSONObject) -> Boolean = { type, _, aid, body ->
            sent.add(Triple(type, aid, body)); true
        }

        // 1. Owner: all 3 commands allowed + atomic optimistic transfer + self-copy rejected
        val ownerFlow = MutableStateFlow(sampleState(accessRole = "owner"))
        val ownerActions = AgentAdminStyleActions(send, ownerFlow)
        assertTrue(ownerActions.setAgentWorkspace("ag_2", AgentAdminStyleHelper.GENERAL_WORKSPACE_KEY, 1000L))
        assertTrue(ownerActions.setAgentPlatformAdmin("ag_2", true, 1000L))
        assertFalse(ownerActions.copyWorkspaceStyle("ws_alpha", "ws_alpha", 1000L))
        assertFalse(ownerActions.copyWorkspaceStyle("", "ws_beta", 1000L))
        assertTrue(ownerActions.copyWorkspaceStyle("ws_alpha", "ws_beta", 1000L))
        assertEquals(listOf("agent.setWorkspace", "agent.setPlatformAdmin", "workspace.copyStyle"), sent.map { it.first })
        assertEquals("__general__", sent[0].third.getString("workspacePath"))
        assertEquals("ag_2", sent[1].second)
        assertEquals("ag_2", sent[1].third.getString("agentId"))
        assertTrue(ownerFlow.value.agents.first { it.id == "ag_2" }.isPlatformAdmin)
        assertFalse(ownerFlow.value.agents.first { it.id == "ag_1" }.isPlatformAdmin)
        assertTrue(ownerFlow.value.threads.first { it.id == "dm-ag_2" }.isPlatformSecretary)
        assertFalse(ownerFlow.value.threads.first { it.id == "dm-ag_1" }.isPlatformSecretary)
        assertEquals("__general__", ownerFlow.value.threads.first { it.id == "dm-ag_2" }.workspaceId)

        // 2. isolated_tenant: setWorkspace allowed, setPlatformAdmin & copyStyle strictly blocked
        sent.clear()
        val isoFlow = MutableStateFlow(sampleState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT))
        val isoActions = AgentAdminStyleActions(send, isoFlow)
        assertTrue(isoActions.setAgentWorkspace("ag_2", "/work/alpha", 1000L))
        assertFalse(isoActions.setAgentPlatformAdmin("ag_2", true, 1000L))
        assertFalse(isoActions.copyWorkspaceStyle("ws_alpha", "ws_beta", 1000L))
        assertEquals(listOf("agent.setWorkspace"), sent.map { it.first })

        // 3. shared_scope: all 3 strictly blocked
        sent.clear()
        val sharedFlow = MutableStateFlow(sampleState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE))
        val sharedActions = AgentAdminStyleActions(send, sharedFlow)
        assertFalse(sharedActions.setAgentWorkspace("ag_2", "/work/alpha", 1000L))
        assertFalse(sharedActions.setAgentPlatformAdmin("ag_2", true, 1000L))
        assertFalse(sharedActions.copyWorkspaceStyle("ws_alpha", "ws_beta", 1000L))
        assertTrue(sent.isEmpty())
    }

    @Test
    fun agentUpdatedSyncsDmWorkspaceAndSecretaryStatusIncludingRevocation() {
        val state = sampleState(accessRole = "owner")

        // Transfer ag_2 to ws_alpha (with trailing slash) and promote to platform admin
        val promoteBody = JSONObject().put(
            "agent",
            JSONObject()
                .put("id", "ag_2")
                .put("name", "新秘书乙")
                .put("workspacePath", "/work/alpha/")
                .put("isPlatformAdmin", true)
        )
        val afterPromote = TeamCreateHelper.reduceTeamManageEnvelope(state, "agent.updated", promoteBody).state
        val dm2 = afterPromote.threads.first { it.id == "dm-ag_2" }
        assertEquals("新秘书乙", dm2.name)
        assertEquals("ws_alpha", dm2.workspaceId)
        assertEquals("/work/alpha/", dm2.workspacePath)
        assertTrue(dm2.isPlatformSecretary)

        // Revoke old secretary ag_1 and move to general workspace
        val revokeBody = JSONObject().put(
            "agent",
            JSONObject()
                .put("id", "ag_1")
                .put("name", "原秘书甲")
                .put("workspacePath", "")
                .put("isPlatformAdmin", false)
        )
        val afterRevoke = TeamCreateHelper.reduceTeamManageEnvelope(afterPromote, "agent.updated", revokeBody).state
        val dm1 = afterRevoke.threads.first { it.id == "dm-ag_1" }
        assertEquals("__general__", dm1.workspaceId)
        assertFalse(dm1.isPlatformSecretary)
    }

    @Test
    fun copyStyleReducerOwnerOnlyOfflineAndThrottle() {
        val ownerState = sampleState(accessRole = "owner")
        val okRes = SearchAndSchedulesHelper.reduceAuxEnvelope(
            ownerState, "workspace.copyStyle.result", JSONObject().put("ok", true).put("copied", 4)
        )
        assertNotNull(okRes)
        assertTrue(okRes!!.state.toastMessage.contains("4"))

        val zeroRes = SearchAndSchedulesHelper.reduceAuxEnvelope(
            ownerState, "workspace.copyStyle.result", JSONObject().put("ok", true).put("copied", 0)
        )
        assertTrue(zeroRes!!.state.toastMessage.contains("暂无可复制"))

        val errRes = SearchAndSchedulesHelper.reduceAuxEnvelope(
            ownerState, "workspace.copyStyle.result", JSONObject().put("ok", false).put("error", "source missing")
        )
        assertTrue(errRes!!.state.toastMessage.contains("source missing"))

        // Non-owner Layer-4 reducer ignores copyStyle result
        val isoState = sampleState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT)
        val ignored = SearchAndSchedulesHelper.reduceAuxEnvelope(
            isoState, "workspace.copyStyle.result", JSONObject().put("ok", true).put("copied", 3)
        )
        assertEquals("", ignored!!.state.toastMessage)

        // Source options exclude target workspace
        val opts = AgentAdminStyleHelper.copyStyleSourceOptions(sampleWorkspaces(), "ws_alpha")
        assertEquals(listOf("__general__", "ws_beta"), opts.map { it.first })

        // Offline blocks all 3 commands + 1.5s throttle
        val sent = mutableListOf<String>()
        val flow = MutableStateFlow(sampleState(wsState = WsConnState.DISCONNECTED))
        val actions = AgentAdminStyleActions({ type, _, _, _ -> sent.add(type); true }, flow)
        assertFalse(actions.setAgentWorkspace("ag_2", "__general__", 1000L))
        assertTrue(flow.value.toastMessage.contains("主机未连接"))
        assertFalse(actions.setAgentPlatformAdmin("ag_2", true, 1000L))
        assertFalse(actions.copyWorkspaceStyle("ws_alpha", "ws_beta", 1000L))
        assertTrue(sent.isEmpty())

        flow.value = sampleState(wsState = WsConnState.CONNECTED)
        assertTrue(actions.copyWorkspaceStyle("ws_alpha", "ws_beta", 2000L))
        assertFalse(actions.copyWorkspaceStyle("ws_alpha", "ws_beta", 2500L))
        assertTrue(actions.copyWorkspaceStyle("ws_alpha", "ws_beta", 3500L))
        assertEquals(listOf("workspace.copyStyle", "workspace.copyStyle"), sent)
    }
}
