package cc.musedesk.app

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkspaceSearchState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.ControllerActionHelpers
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesActions
import cc.musedesk.app.state.WsEnvelopeReducer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreSlimRegressionTest {

    private fun baseState(openThreadId: String? = "t-1", accessRole: String = "owner"): MuseDeskUiState =
        MuseDeskUiState(
            accessRole = accessRole,
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE,
            wsState = WsConnState.CONNECTED,
            openThreadId = openThreadId,
            agents = listOf(AgentSummary(id = "ag-1", name = "产品经理", role = "PM")),
            threads = listOf(
                ThreadSummary(id = "t-1", name = "产品群", type = "group", workspaceId = "__general__", lastMessageId = 10L, lastMessageAt = 1000L)
            )
        )

    @Test
    fun agentEventReducerCoversAllSixKindsAndPermissions() {
        var st = baseState()
        // 1. turn.started
        val startedEnv = JSONObject().put("type", "agent.event").put("threadId", "t-1").put("agentId", "ag-1")
            .put("body", JSONObject().put("kind", "turn.started"))
        st = WsEnvelopeReducer.reduce(st, startedEnv).state
        assertEquals("running", st.threads[0].runStatus)
        assertEquals(listOf("ag-1"), st.threads[0].typingAgentIds)

        // 2. text.delta
        val deltaEnv = JSONObject().put("type", "agent.event").put("threadId", "t-1").put("agentId", "ag-1").put("ts", 2000L)
            .put("body", JSONObject().put("kind", "text.delta").put("delta", "阶段结论"))
        st = WsEnvelopeReducer.reduce(st, deltaEnv).state
        assertTrue(st.threads[0].messages.last().streaming)
        assertEquals("阶段结论", st.threads[0].messages.last().text)

        // 3. turn.completed on open thread -> markReadThreadId set & needsUser parsed
        val doneEnv = JSONObject().put("type", "agent.event").put("threadId", "t-1").put("agentId", "ag-1").put("ts", 3000L)
            .put("body", JSONObject().put("kind", "turn.completed").put("text", "最终回复").put("needsUserAction", true))
        val doneRes = WsEnvelopeReducer.reduce(st, doneEnv)
        assertEquals("t-1", doneRes.markReadThreadId)
        assertNotNull(doneRes.completedAiMessage)
        assertTrue(doneRes.state.threads[0].needsUser)
        assertEquals("idle", doneRes.state.threads[0].runStatus)

        // 4. turn.failed & turn.cancelled force needsUser=false; shared_scope omits markReadThreadId
        val sharedBase = baseState(openThreadId = "t-1", accessRole = "member")
        val failEnv = JSONObject().put("type", "agent.event").put("threadId", "t-1").put("agentId", "ag-1").put("ts", 4000L)
            .put("body", JSONObject().put("kind", "turn.failed").put("error", "boom").put("needsUserAction", true))
        val failRes = WsEnvelopeReducer.reduce(sharedBase, failEnv)
        assertFalse(failRes.state.threads[0].needsUser)
        assertNull(failRes.completedAiMessage)
        assertNull(failRes.markReadThreadId)

        val cancelEnv = JSONObject().put("type", "agent.event").put("threadId", "t-1").put("agentId", "ag-1").put("ts", 4500L)
            .put("body", JSONObject().put("kind", "turn.cancelled").put("needsUser", true))
        assertFalse(WsEnvelopeReducer.reduce(doneRes.state, cancelEnv).state.threads[0].needsUser)

        // 5. error event clears typing & sets toast
        val errEnv = JSONObject().put("type", "agent.event").put("threadId", "t-1").put("agentId", "ag-1")
            .put("body", JSONObject().put("kind", "error").put("message", "速率超限"))
        val errState = WsEnvelopeReducer.reduce(st, errEnv).state
        assertEquals("速率超限", errState.toastMessage)
        assertTrue(errState.threads[0].typingAgentIds.isEmpty())

        // 6. permission.requested & permission.resolved
        val permReq = JSONObject().put("type", "agent.event").put("threadId", "t-1").put("agentId", "ag-1").put("ts", 5000L)
            .put("body", JSONObject().put("kind", "permission.requested").put("requestId", "perm-1").put("action", "执行迁移").put("command", "migrate up"))
        val reqRes = WsEnvelopeReducer.reduce(doneRes.state, permReq)
        assertEquals(1, reqRes.state.approvals.size)
        assertEquals("perm-1", reqRes.state.approvals[0].id)
        assertNotNull(reqRes.notifyTitleBodyThread)

        val permResolved = JSONObject().put("type", "agent.event").put("threadId", "t-1")
            .put("body", JSONObject().put("kind", "permission.resolved").put("requestId", "perm-1"))
        assertTrue(WsEnvelopeReducer.reduce(reqRes.state, permResolved).state.approvals.isEmpty())
    }

    @Test
    fun controllerActionHelpersAndSearchActionsPreserveDisconnectAndSharedGuards() {
        val current = baseState().copy(
            schedulesLoading = true,
            hubImporting = true,
            searchState = WorkspaceSearchState(query = "hello", activeRequestId = "srch_1", loading = true)
        )
        val switched = ControllerActionHelpers.applyHostSwitch(
            current = current,
            host = HostSummary(id = "h-2", name = "Mac2", os = "darwin", status = "online"),
            cachedSnap = null,
            hostReadIds = emptyMap(),
            hostReadTs = emptyMap()
        )
        assertEquals("h-2", switched.activeHostId)
        assertFalse(switched.schedulesLoading)
        assertFalse(switched.hubImporting)

        val disc = ControllerActionHelpers.applyWsStateChange(current, WsConnState.REVOKED, "权限已撤销")
        assertEquals(WsConnState.REVOKED, disc.wsState)
        assertFalse(disc.schedulesLoading)
        assertFalse(disc.hubImporting)
        assertEquals("权限已撤销", disc.toastMessage)

        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sent = mutableListOf<String>()
            val sharedFlow = MutableStateFlow(baseState(accessRole = "member"))
            val actions = SearchAndSchedulesActions(scope, { type, _, _, _ -> sent.add(type); true }, sharedFlow) {}
            actions.loadSchedules()
            actions.toggleSchedule("s1", true)
            assertFalse(actions.deleteSchedule("s1"))
            assertTrue(sent.isEmpty())
            actions.cancelAllJobs()
            assertFalse(actions.isSearchJobActive())
            assertFalse(actions.isHubImportTimeoutActive())
        } finally {
            scope.cancel()
        }
    }
}
