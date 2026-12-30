package cc.musedesk.app

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.TeamCreateActions
import cc.musedesk.app.state.TeamCreateHelper
import cc.musedesk.app.state.TeamCreateUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TeamManageTest {

    private fun stateWithTeam(
        role: String = "owner",
        mode: String = TEAM_ACCESS_MODE_SHARED_SCOPE
    ): MuseDeskUiState = MuseDeskUiState(
        hosts = listOf(HostSummary(id = "h1", name = "Mac", status = "online", accessRole = role, accessMode = mode)),
        activeHostId = "h1",
        wsState = WsConnState.CONNECTED,
        accessRole = role,
        accessMode = mode,
        agents = listOf(
            AgentSummary(id = "a_sec", name = "全局秘书", role = "平台秘书", isPlatformAdmin = true),
            AgentSummary(id = "a_dev", name = "林澈", role = "全栈"),
            AgentSummary(id = "a_pm", name = "周明", role = "产品")
        ),
        threads = listOf(
            ThreadSummary(id = "dm-a_dev", type = "dm", name = "林澈", agentId = "a_dev"),
            ThreadSummary(id = "grp_1", type = "group", name = "研发群", members = listOf("a_dev", "a_pm"), leadAgentId = "a_dev")
        ),
        openThreadId = "dm-a_dev"
    )

    @Test
    fun wave6wP21GlobalErrorConvergesCreateImmediately() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val flow = MutableStateFlow(
            stateWithTeam(role = "member", mode = TEAM_ACCESS_MODE_ISOLATED_TENANT)
                .copy(teamCreateState = TeamCreateUiState(creatingAgent = true))
        )
        val actions = TeamCreateActions(scope, { _, _, _, _ -> true }, flow)
        actions.onGlobalError("请先在宿主机启用代理 API 引擎")
        assertFalse(flow.value.teamCreateState.creatingAgent)
        assertEquals("请先在宿主机启用代理 API 引擎", flow.value.teamCreateState.error)
    }

    @Test
    fun updateDeleteAgentAndManageGroupProtocolsAndGuards() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val sent = mutableListOf<Triple<String, String, JSONObject>>()
        val flow = MutableStateFlow(stateWithTeam())
        val actions = TeamCreateActions(scope, { cmd, tid, _, body -> sent.add(Triple(cmd, tid, body)); true }, flow)

        // 1. Update agent -> uses real `agent.update`
        actions.updateAgent("a_dev", "林澈Pro", "架构师")
        assertEquals("agent.update", sent[0].first)
        assertEquals("a_dev", sent[0].third.getString("agentId"))
        assertEquals("林澈Pro", sent[0].third.getString("name"))
        assertEquals("架构师", sent[0].third.getString("role"))

        // 2. Platform secretary delete MUST be rejected
        actions.deleteAgent("a_sec")
        assertEquals(1, sent.size)
        assertTrue(flow.value.toastMessage.contains("不可删除"))

        // 3. Regular agent delete sends `agent.delete`
        actions.deleteAgent("a_dev")
        assertEquals("agent.delete", sent[1].first)
        assertEquals("a_dev", sent[1].third.getString("agentId"))

        // 4. Group rename sends `group.update` with new name in `agentId`
        actions.renameGroup("grp_1", "核心研发群")
        assertEquals("group.update", sent[2].first)
        assertEquals("grp_1", sent[2].second)
        assertEquals("rename", sent[2].third.getString("action"))
        assertEquals("核心研发群", sent[2].third.getString("agentId"))

        // 5. Removing current group lead MUST be rejected
        actions.updateGroupMember("grp_1", "remove", "a_dev")
        assertEquals(3, sent.size)
        assertTrue(flow.value.toastMessage.contains("组长"))

        // 6. Removing non-lead and deleting group succeed
        actions.updateGroupMember("grp_1", "remove", "a_pm")
        assertEquals("group.update", sent[3].first)
        assertEquals("remove", sent[3].third.getString("action"))

        actions.deleteGroup("grp_1")
        assertEquals("group.delete", sent[4].first)
        assertEquals("grp_1", sent[4].second)
    }

    @Test
    fun reduceManageEnvelopesAndSharedScopeBlock() {
        val st = stateWithTeam()
        val rUpd = SearchAndSchedulesHelper.reduceAuxEnvelope(
            st,
            "agent.updated",
            JSONObject().put("agent", JSONObject().put("id", "a_dev").put("name", "林澈Pro").put("role", "架构师"))
        )!!
        assertEquals("林澈Pro", rUpd.state.agents.first { it.id == "a_dev" }.name)
        assertEquals("林澈Pro", rUpd.state.threads.first { it.id == "dm-a_dev" }.name)

        val rDelAgent = SearchAndSchedulesHelper.reduceAuxEnvelope(
            rUpd.state,
            "agent.deleted",
            JSONObject().put("agentId", "a_dev")
        )!!
        assertFalse(rDelAgent.state.agents.any { it.id == "a_dev" })
        assertFalse(rDelAgent.state.threads.any { it.id == "dm-a_dev" })
        assertNull(rDelAgent.state.openThreadId)

        val rGrpUpd = SearchAndSchedulesHelper.reduceAuxEnvelope(
            st,
            "group.updated",
            JSONObject().put("threadId", "grp_1")
        )!!
        assertTrue(rGrpUpd.needsHostSync)

        val rGrpDel = SearchAndSchedulesHelper.reduceAuxEnvelope(
            st.copy(openThreadId = "grp_1"),
            "group.deleted",
            JSONObject().put("threadId", "grp_1")
        )!!
        assertFalse(rGrpDel.state.threads.any { it.id == "grp_1" })
        assertNull(rGrpDel.state.openThreadId)

        // shared_scope blocked
        val sent = mutableListOf<String>()
        val shared = stateWithTeam(role = "member", mode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        val sharedFlow = MutableStateFlow(shared)
        val sharedActions = TeamCreateActions(CoroutineScope(SupervisorJob() + Dispatchers.Unconfined), { c, _, _, _ -> sent.add(c); true }, sharedFlow)
        sharedActions.updateAgent("a_dev", "X", "Y")
        sharedActions.deleteAgent("a_dev")
        sharedActions.renameGroup("grp_1", "Hacked")
        sharedActions.deleteGroup("grp_1")
        assertTrue(sent.isEmpty())
        val ignored = TeamCreateHelper.reduceTeamManageEnvelope(shared, "group.deleted", JSONObject().put("threadId", "grp_1"))
        assertTrue(ignored.state.threads.any { it.id == "grp_1" })
    }
}
