package cc.musedesk.app

import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.TeamCreateActions
import cc.musedesk.app.state.TeamCreateHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TeamCreateTest {

    private fun baseState(
        role: String = "owner",
        mode: String = TEAM_ACCESS_MODE_SHARED_SCOPE,
        wsId: String = "ws_alpha"
    ): MuseDeskUiState = MuseDeskUiState(
        hosts = listOf(HostSummary(id = "h1", name = "Host", status = "online", accessRole = role, accessMode = mode)),
        activeHostId = "h1",
        wsState = WsConnState.CONNECTED,
        accessRole = role,
        accessMode = mode,
        selectedWorkspaceId = wsId,
        workspaces = listOf(WorkspaceSummary(id = "ws_alpha", name = "Alpha", rootPath = "/work/alpha"))
    )

    @Test
    fun buildPayloadsAndWorkspaceResolution() {
        val st = baseState(wsId = "ws_alpha")
        assertEquals("/work/alpha", TeamCreateHelper.resolveTargetWorkspacePath("ws_alpha", st.workspaces))
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, TeamCreateHelper.resolveTargetWorkspacePath("all", st.workspaces))

        val agentBody = TeamCreateHelper.buildCreateAgentBody("林澄", "产品经理", "/work/alpha")
        assertEquals("林澄", agentBody.getString("name"))
        assertEquals("产品经理", agentBody.getString("role"))
        assertEquals("", agentBody.getString("engine"))
        assertEquals("/work/alpha", agentBody.getString("workspacePath"))

        val groupBody = TeamCreateHelper.buildCreateGroupBody("增长组", listOf("a1", "a2", "a1"), "a1", "/work/alpha")
        assertEquals("增长组", groupBody.getString("name"))
        assertEquals("a1", groupBody.getString("leadAgentId"))
        assertEquals(2, groupBody.getJSONArray("members").length())
    }

    @Test
    fun ownerAndIsolatedTenantCanCreateAndConsumeEvents() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val iso = baseState(role = "member", mode = TEAM_ACCESS_MODE_ISOLATED_TENANT)
        assertTrue(iso.isIsolatedTenant)
        assertFalse(iso.isSharedScopeMember)

        val flow = MutableStateFlow(iso)
        val actions = TeamCreateActions(scope, { cmd, _, _, body -> sent.add(cmd to body); true }, flow)
        actions.createAgent("小陈", "调研员")
        assertEquals(1, sent.size)
        assertEquals("agent.create", sent[0].first)
        assertEquals("", sent[0].second.getString("engine"))
        assertTrue(flow.value.teamCreateState.creatingAgent)

        val agentCreated = SearchAndSchedulesHelper.reduceAuxEnvelope(
            flow.value,
            "agent.created",
            JSONObject()
                .put("agent", JSONObject().put("id", "a_new").put("name", "小陈").put("role", "调研员").put("engine", "deepseek"))
                .put("thread", JSONObject().put("id", "dm-a_new").put("type", "dm").put("name", "小陈").put("agentId", "a_new").put("workspaceId", "ws_alpha"))
        )
        assertNotNull(agentCreated)
        assertFalse(agentCreated!!.state.teamCreateState.creatingAgent)
        assertEquals("dm-a_new", agentCreated.state.teamCreateState.lastCreatedThreadId)
        assertEquals(1L, agentCreated.state.teamCreateState.lastCreatedSeq)
        assertTrue(agentCreated.state.agents.any { it.id == "a_new" })
        assertTrue(agentCreated.state.threads.any { it.id == "dm-a_new" })

        flow.value = agentCreated.state
        actions.createGroup("独立协作群", listOf("a_new", "a_2"))
        assertEquals("group.create", sent[1].first)
        assertTrue(flow.value.teamCreateState.creatingGroup)

        val grpCreated = SearchAndSchedulesHelper.reduceAuxEnvelope(
            flow.value,
            "group.created",
            JSONObject().put(
                "thread",
                JSONObject()
                    .put("id", "grp_1")
                    .put("type", "group")
                    .put("name", "独立协作群")
                    .put("members", JSONArray().put("a_new").put("a_2"))
                    .put("workspaceId", "ws_alpha")
            )
        )!!
        assertFalse(grpCreated.state.teamCreateState.creatingGroup)
        assertEquals("grp_1", grpCreated.state.teamCreateState.lastCreatedThreadId)
        assertEquals(2L, grpCreated.state.teamCreateState.lastCreatedSeq)
        assertTrue(grpCreated.state.threads.any { it.id == "grp_1" })
    }

    @Test
    fun sharedScopeBlockedValidationAndFailureHandled() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val sent = mutableListOf<String>()
        val shared = baseState(role = "member", mode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        assertTrue(shared.isSharedScopeMember)
        val sharedFlow = MutableStateFlow(shared)
        val sharedActions = TeamCreateActions(scope, { cmd, _, _, _ -> sent.add(cmd); true }, sharedFlow)
        sharedActions.createAgent("非法员工", "助手")
        sharedActions.createGroup("非法群", listOf("a1", "a2"))
        assertTrue("shared_scope must never send create commands", sent.isEmpty())

        val ignored = TeamCreateHelper.reduceTeamCreateEnvelope(
            shared,
            "agent.created",
            JSONObject().put("agent", JSONObject().put("id", "a_x").put("name", "X"))
        )
        assertTrue(ignored.state.agents.isEmpty())

        // Validation: < 2 members & group.create.failed & timeout
        val ownerFlow = MutableStateFlow(baseState())
        val ownerActions = TeamCreateActions(scope, { cmd, _, _, _ -> sent.add(cmd); true }, ownerFlow)
        ownerActions.createGroup("单人群", listOf("a1"))
        assertTrue(sent.isEmpty())
        assertTrue(ownerFlow.value.teamCreateState.error.contains("2 位"))

        val failed = SearchAndSchedulesHelper.reduceAuxEnvelope(
            ownerFlow.value.copy(teamCreateState = ownerFlow.value.teamCreateState.copy(creatingGroup = true)),
            "group.create.failed",
            JSONObject().put("error", "工作区配额已满")
        )!!
        assertFalse(failed.state.teamCreateState.creatingGroup)
        assertEquals("工作区配额已满", failed.state.teamCreateState.error)

        val timedOut = TeamCreateHelper.applyTimeout(
            baseState().copy(teamCreateState = baseState().teamCreateState.copy(creatingAgent = true)),
            isAgent = true
        )
        assertFalse(timedOut.teamCreateState.creatingAgent)
        assertTrue(timedOut.teamCreateState.error.contains("超时"))
    }
}
