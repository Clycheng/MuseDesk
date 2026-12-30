package cc.musedesk.app

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.RelayCheckpointSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkflowOverview
import cc.musedesk.app.core.WorkflowStepSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.ApprovalProtocolHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkflowRelayActions
import cc.musedesk.app.state.WorkflowRelayHelper
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkflowRelayTest {

    private fun workflowThread(status: String = "waiting_approval", gateMode: String = "checkpoint"): ThreadSummary =
        ThreadSummary(
            id = "g_wf",
            type = "group",
            name = "项目流程群",
            workflowStatus = status,
            workflow = WorkflowOverview(
                status = status,
                gateMode = gateMode,
                goal = "完成发版",
                currentStepIndex = 0,
                steps = listOf(WorkflowStepSummary(stepId = "s1", title = "研发", status = status))
            )
        )

    private fun freeGroupThread(paused: Boolean = true, relayMaxTurns: Int = 15): ThreadSummary =
        ThreadSummary(
            id = "g_free",
            type = "group",
            name = "自由讨论群",
            relayMaxTurns = relayMaxTurns,
            relayCheckpointPaused = paused,
            relayCheckpoint = if (paused) {
                RelayCheckpointSummary(
                    status = "paused",
                    roundLimit = 15,
                    executedTurns = 15,
                    nextContinueBonus = 10,
                    pendingAgentNames = listOf("产品", "前端")
                )
            } else null
        )

    private fun baseState(
        accessRole: String = "owner",
        accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE,
        wsState: WsConnState = WsConnState.CONNECTED,
        wfStatus: String = "waiting_approval"
    ): MuseDeskUiState = MuseDeskUiState(
        wsState = wsState,
        accessRole = accessRole,
        accessMode = accessMode,
        threads = listOf(workflowThread(wfStatus), freeGroupThread(paused = true))
    )

    @Test
    fun asymmetricPermissionsEnforcedAcrossOwnerIsolatedTenantAndSharedScope() {
        val sent = mutableListOf<Triple<String, String, JSONObject>>()
        val send: (String, String, String, JSONObject) -> Boolean = { type, tid, _, body ->
            sent.add(Triple(type, tid, body)); true
        }

        // 1. Owner: all 4 commands allowed
        val ownerFlow = MutableStateFlow(baseState(accessRole = "owner"))
        val ownerActions = WorkflowRelayActions(send, ownerFlow)
        assertTrue(ownerActions.setWorkflowGateMode("g_wf", "auto", 1000L))
        assertTrue(ownerActions.sendWorkflowAction("g_wf", "approve", 1000L))
        assertTrue(ownerActions.sendRelayCheckpointAction("g_free", "continue", 1000L))
        assertTrue(ownerActions.setGroupRelayLimit("g_free", 30, 1000L))
        assertEquals(listOf("workflow.setGateMode", "workflow.action", "relay.checkpoint.action", "group.setRelayLimit"), sent.map { it.first })
        assertEquals("auto", ownerFlow.value.threads.first { it.id == "g_wf" }.workflow?.gateMode)
        assertEquals(30, ownerFlow.value.threads.first { it.id == "g_free" }.relayMaxTurns)

        // 2. isolated_tenant: workflow allowed, relay/limit strictly blocked
        sent.clear()
        val isoFlow = MutableStateFlow(baseState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT))
        val isoActions = WorkflowRelayActions(send, isoFlow)
        assertTrue(isoActions.setWorkflowGateMode("g_wf", "auto", 1000L))
        assertTrue(isoActions.sendWorkflowAction("g_wf", "approve", 1000L))
        assertFalse(isoActions.sendRelayCheckpointAction("g_free", "continue", 1000L))
        assertFalse(isoActions.setGroupRelayLimit("g_free", 30, 1000L))
        assertEquals(listOf("workflow.setGateMode", "workflow.action"), sent.map { it.first })

        // 3. shared_scope: all 4 strictly blocked
        sent.clear()
        val sharedFlow = MutableStateFlow(baseState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE))
        val sharedActions = WorkflowRelayActions(send, sharedFlow)
        assertFalse(sharedActions.setWorkflowGateMode("g_wf", "auto", 1000L))
        assertFalse(sharedActions.sendWorkflowAction("g_wf", "approve", 1000L))
        assertFalse(sharedActions.sendRelayCheckpointAction("g_free", "continue", 1000L))
        assertFalse(sharedActions.setGroupRelayLimit("g_free", -1, 1000L))
        assertTrue(sent.isEmpty())
    }

    @Test
    fun relayMaxTurnsNormalizationParsingAndOwnerOnlyReduction() {
        assertEquals(15, WorkflowRelayHelper.normalizeRelayMaxTurns(0))
        assertEquals(15, WorkflowRelayHelper.normalizeRelayMaxTurns(8))
        assertEquals(15, WorkflowRelayHelper.normalizeRelayMaxTurns(15))
        assertEquals(30, WorkflowRelayHelper.normalizeRelayMaxTurns(30))
        assertEquals(-1, WorkflowRelayHelper.normalizeRelayMaxTurns(-1))
        assertEquals(15, WorkflowRelayHelper.normalizeRelayMaxTurns(99))
        assertFalse(WorkflowRelayHelper.isValidRelayLimit(8))
        assertFalse(WorkflowRelayHelper.isValidRelayLimit(0))
        assertTrue(WorkflowRelayHelper.isValidRelayLimit(-1))

        val hostBody = JSONObject().put(
            "threads",
            JSONArray().put(
                JSONObject()
                    .put("id", "g_free")
                    .put("type", "group")
                    .put("name", "讨论群")
                    .put("relayMaxTurns", 8)
                    .put(
                        "relayCheckpoint",
                        JSONObject()
                            .put("status", "paused")
                            .put("roundLimit", 15)
                            .put("executedTurns", 15)
                            .put("nextContinueBonus", 12)
                            .put("pendingAgentNames", JSONArray().put("架构师").put("测试"))
                    )
            )
        )
        val snap = ProtocolParser.parseHostState(hostBody)
        val parsed = snap.threads.single()
        assertEquals(15, parsed.relayMaxTurns)
        assertTrue(parsed.relayCheckpointPaused)
        assertNotNull(parsed.relayCheckpoint)
        assertEquals(12, parsed.relayCheckpoint?.nextContinueBonus)
        assertEquals(listOf("架构师", "测试"), parsed.relayCheckpoint?.pendingAgentNames)

        // group.relayLimit.updated via SearchAndSchedulesHelper: Owner updates, non-Owner ignored
        val ownerState = baseState(accessRole = "owner")
        val limitBody = JSONObject().put("threadId", "g_free").put("relayMaxTurns", -1)
        val reducedOwner = SearchAndSchedulesHelper.reduceAuxEnvelope(ownerState, "group.relayLimit.updated", limitBody, "g_free")
        assertNotNull(reducedOwner)
        assertEquals(-1, reducedOwner!!.state.threads.first { it.id == "g_free" }.relayMaxTurns)

        val isoState = baseState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT)
        val reducedIso = SearchAndSchedulesHelper.reduceAuxEnvelope(isoState, "group.relayLimit.updated", limitBody, "g_free")
        assertEquals(15, reducedIso!!.state.threads.first { it.id == "g_free" }.relayMaxTurns)

        // reduceRelayCheckpoint clears summary when checkpoint is null
        val cleared = ApprovalProtocolHelper.reduceRelayCheckpoint(ownerState, JSONObject(), "g_free").state
        val clearedThread = cleared.threads.first { it.id == "g_free" }
        assertFalse(clearedThread.relayCheckpointPaused)
        assertNull(clearedThread.relayCheckpoint)
    }

    @Test
    fun workflowActionStateGuardsConfirmSetOfflineAndThrottle() {
        assertEquals(listOf("approve", "skip", "cancel"), WorkflowRelayHelper.allowedWorkflowActions("waiting_approval"))
        assertEquals(listOf("retry", "accept_blocked", "skip", "cancel"), WorkflowRelayHelper.allowedWorkflowActions("blocked"))
        assertEquals(listOf("skip", "cancel"), WorkflowRelayHelper.allowedWorkflowActions("running"))
        assertTrue(WorkflowRelayHelper.allowedWorkflowActions("done").isEmpty())

        assertTrue(WorkflowRelayHelper.requiresConfirmation("cancel"))
        assertTrue(WorkflowRelayHelper.requiresConfirmation("skip"))
        assertTrue(WorkflowRelayHelper.requiresConfirmation("accept_blocked"))
        assertFalse(WorkflowRelayHelper.requiresConfirmation("approve"))
        assertFalse(WorkflowRelayHelper.requiresConfirmation("retry"))

        val sent = mutableListOf<String>()
        val flow = MutableStateFlow(baseState(wsState = WsConnState.DISCONNECTED, wfStatus = "blocked"))
        val actions = WorkflowRelayActions({ type, _, _, _ -> sent.add(type); true }, flow)

        // Offline blocks all 4 commands with toast
        assertFalse(actions.setWorkflowGateMode("g_wf", "auto", 1000L))
        assertTrue(flow.value.toastMessage.contains("主机未连接"))
        assertFalse(actions.sendWorkflowAction("g_wf", "retry", 1000L))
        assertFalse(actions.sendRelayCheckpointAction("g_free", "stop", 1000L))
        assertFalse(actions.setGroupRelayLimit("g_free", 30, 1000L))
        assertTrue(sent.isEmpty())

        // Online: blocked rejects "approve", accepts "retry" + "accept_blocked"; invalid limit 8 rejected; 1.5s throttle
        flow.value = baseState(wsState = WsConnState.CONNECTED, wfStatus = "blocked")
        assertFalse(actions.sendWorkflowAction("g_wf", "approve", 2000L))
        assertFalse(actions.setGroupRelayLimit("g_free", 8, 2000L))
        assertTrue(actions.sendWorkflowAction("g_wf", "retry", 2000L))
        assertFalse(actions.sendWorkflowAction("g_wf", "retry", 2500L))
        assertTrue(actions.sendWorkflowAction("g_wf", "retry", 3500L))
        assertEquals(listOf("workflow.action", "workflow.action"), sent)
    }
}
