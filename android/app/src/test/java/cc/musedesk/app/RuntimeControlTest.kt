package cc.musedesk.app

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.QueuedMessageItem
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkflowOverview
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkflowRelayActions
import cc.musedesk.app.state.WorkflowRelayHelper
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RuntimeControlTest {

    private fun baseGroup(
        id: String = "g1",
        runMode: String = "discussion",
        runStatus: String = "idle",
        runPausedReason: String = "",
        relayCheckpointPaused: Boolean = false,
        workflow: WorkflowOverview? = null,
        typingAgentIds: List<String> = emptyList(),
        queuedMessages: List<QueuedMessageItem> = emptyList()
    ) = ThreadSummary(
        id = id,
        type = "group",
        name = "研发群",
        runMode = runMode,
        runStatus = runStatus,
        runPausedReason = runPausedReason,
        relayCheckpointPaused = relayCheckpointPaused,
        workflow = workflow,
        typingAgentIds = typingAgentIds,
        queuedMessages = queuedMessages
    )

    @Test
    fun protocolParserParsesRunModeAndPausedReason() {
        val t1 = ProtocolParser.parseSingleThread(
            JSONObject()
                .put("id", "g1")
                .put("type", "group")
                .put("name", "项目群")
                .put("runMode", "execution")
                .put("runStatus", "stalled")
                .put("runPausedReason", "连续 3 轮无进展")
        )
        assertEquals("execution", t1?.runMode)
        assertEquals("stalled", t1?.runStatus)
        assertEquals("连续 3 轮无进展", t1?.runPausedReason)

        val t2 = ProtocolParser.parseSingleThread(
            JSONObject()
                .put("id", "g2")
                .put("type", "group")
                .put("name", "审批群")
                .put("runStatus", "awaiting_approval")
                .put("pausedReason", "等待 Owner 拍板")
        )
        assertEquals("", t2?.runMode)
        assertEquals("awaiting_approval", t2?.runStatus)
        assertEquals("等待 Owner 拍板", t2?.runPausedReason)
    }

    @Test
    fun reduceRuntimeEnvelopeUpdatesOwnerAndIgnoresNonOwner() {
        val ownerState = MuseDeskUiState(
            accessRole = "owner",
            threads = listOf(baseGroup(id = "g1", runMode = "discussion", runStatus = "running"))
        )
        val r1 = SearchAndSchedulesHelper.reduceAuxEnvelope(
            ownerState,
            "runtime.state.updated",
            JSONObject()
                .put("threadId", "g1")
                .put("runMode", "execution")
                .put("runStatus", "stalled")
                .put("pausedReason", "超过 180 秒无进展"),
            "g1"
        )
        val afterStall = r1!!.state.threads.first()
        assertEquals("execution", afterStall.runMode)
        assertEquals("stalled", afterStall.runStatus)
        assertEquals("超过 180 秒无进展", afterStall.runPausedReason)

        val r2 = SearchAndSchedulesHelper.reduceAuxEnvelope(
            r1.state,
            "runtime.recovery.card",
            JSONObject()
                .put("threadId", "g1")
                .put("status", "awaiting_approval")
                .put("pausedReason", "等待确认继续"),
            "g1"
        )
        val afterCard = r2!!.state.threads.first()
        assertEquals("awaiting_approval", afterCard.runStatus)
        assertEquals("等待确认继续", afterCard.runPausedReason)

        val r3 = SearchAndSchedulesHelper.reduceAuxEnvelope(
            r2.state,
            "runtime.state.updated",
            JSONObject().put("threadId", "g1").put("status", "running"),
            "g1"
        )
        assertEquals("running", r3!!.state.threads.first().runStatus)
        assertEquals("", r3.state.threads.first().runPausedReason)

        for (mode in listOf(TEAM_ACCESS_MODE_SHARED_SCOPE, TEAM_ACCESS_MODE_ISOLATED_TENANT)) {
            val nonOwner = ownerState.copy(accessRole = "member", accessMode = mode)
            val ignored1 = SearchAndSchedulesHelper.reduceAuxEnvelope(
                nonOwner,
                "runtime.state.updated",
                JSONObject().put("threadId", "g1").put("runMode", "execution").put("status", "stalled"),
                "g1"
            )
            assertEquals("discussion", ignored1!!.state.threads.first().runMode)
            assertEquals("running", ignored1.state.threads.first().runStatus)
            val ignored2 = SearchAndSchedulesHelper.reduceAuxEnvelope(
                nonOwner,
                "runtime.recovery.card",
                JSONObject().put("threadId", "g1").put("status", "awaiting_approval").put("pausedReason", "x"),
                "g1"
            )
            assertEquals("running", ignored2!!.state.threads.first().runStatus)
        }
    }

    @Test
    fun nonOwnerBlockedAcrossAllFiveRuntimeActions() {
        for (mode in listOf(TEAM_ACCESS_MODE_SHARED_SCOPE, TEAM_ACCESS_MODE_ISOLATED_TENANT)) {
            val sent = mutableListOf<Triple<String, String, JSONObject>>()
            val flow = MutableStateFlow(
                MuseDeskUiState(
                    accessRole = "member",
                    accessMode = mode,
                    wsState = WsConnState.CONNECTED,
                    threads = listOf(baseGroup(id = "g1", runStatus = "stalled", relayCheckpointPaused = true))
                )
            )
            val actions = WorkflowRelayActions({ t, tid, _, b -> sent.add(Triple(t, tid, b)); true }, flow)
            assertFalse(actions.setThreadRunMode("g1", "execution", 1000L))
            assertFalse(actions.sendRuntimeResume("g1", "continue", 2000L))
            assertFalse(actions.sendRuntimeStop("g1", 3000L))
            assertFalse(actions.clearRuntimeStall("g1", 4000L))
            assertFalse(actions.switchGroupToExecutionAndContinue("g1", 5000L))
            assertTrue("Non-owner $mode must send 0 packets", sent.isEmpty())
        }
    }

    @Test
    fun runtimeSetModeResumeStopClearStallPayloadsGuardsAndThrottle() {
        val sent = mutableListOf<Triple<String, String, JSONObject>>()
        val flow = MutableStateFlow(
            MuseDeskUiState(
                accessRole = "owner",
                wsState = WsConnState.CONNECTED,
                threads = listOf(
                    baseGroup(
                        id = "g1",
                        runMode = "discussion",
                        runStatus = "stalled",
                        runPausedReason = "卡住",
                        typingAgentIds = listOf("a1"),
                        queuedMessages = listOf(QueuedMessageItem(id = "q1", text = "hi"))
                    ),
                    baseGroup(id = "g2", runStatus = "idle")
                )
            )
        )
        val actions = WorkflowRelayActions({ t, tid, _, b -> sent.add(Triple(t, tid, b)); true }, flow)

        assertFalse(actions.setThreadRunMode("g1", "invalid_mode", 1000L))
        assertTrue(actions.setThreadRunMode("g1", "execution", 1000L))
        assertFalse(actions.setThreadRunMode("g1", "execution", 1500L))
        assertEquals("execution", flow.value.threads.first { it.id == "g1" }.runMode)
        assertEquals("runtime.setMode", sent[0].first)
        assertEquals("execution", sent[0].third.getString("runMode"))

        assertFalse(actions.sendRuntimeResume("g2", "continue", 3000L))
        assertFalse(actions.sendRuntimeResume("g1", "bogus", 3000L))
        assertTrue(actions.sendRuntimeResume("g1", "skip", 3000L))
        assertFalse(actions.sendRuntimeResume("g1", "skip", 3500L))
        assertEquals("runtime.resume", sent[1].first)
        assertEquals("skip", sent[1].third.getString("action"))

        assertFalse(actions.clearRuntimeStall("g2", 5000L))
        assertTrue(actions.clearRuntimeStall("g1", 5000L))
        assertEquals("runtime.clearStall", sent[2].first)
        val cleared = flow.value.threads.first { it.id == "g1" }
        assertEquals("idle", cleared.runStatus)
        assertEquals("", cleared.runPausedReason)

        assertFalse(actions.sendRuntimeStop("g2", 7000L))
        assertTrue(actions.sendRuntimeStop("g1", 7000L))
        assertEquals("runtime.stop", sent[3].first)
        val stopped = flow.value.threads.first { it.id == "g1" }
        assertEquals("user_stopped", stopped.runStatus)
        assertTrue(stopped.typingAgentIds.isEmpty())
        assertTrue(stopped.queuedMessages.isEmpty())
        assertTrue(actions.sendRuntimeResume("g1", "continue", 9000L))
        assertEquals("runtime.resume", sent[4].first)
        assertEquals("continue", sent[4].third.getString("action"))

        flow.value = flow.value.copy(wsState = WsConnState.DISCONNECTED)
        assertFalse(actions.setThreadRunMode("g1", "discussion", 11000L))
        assertTrue(flow.value.toastMessage?.contains("未连接") == true)
    }

    @Test
    fun switchGroupToExecutionAndContinueOrderAndSecondPacketFailureBranch() {
        val sent = mutableListOf<Triple<String, String, JSONObject>>()
        var failSecond = false
        val flow = MutableStateFlow(
            MuseDeskUiState(
                accessRole = "owner",
                wsState = WsConnState.CONNECTED,
                threads = listOf(
                    baseGroup(id = "g1", runMode = "discussion", relayCheckpointPaused = true),
                    baseGroup(id = "g2", runMode = "discussion", relayCheckpointPaused = true, workflow = WorkflowOverview(status = "running"))
                )
            )
        )
        val actions = WorkflowRelayActions({ t, tid, _, b ->
            sent.add(Triple(t, tid, b))
            !(failSecond && t == "relay.checkpoint.action")
        }, flow)

        assertFalse(actions.switchGroupToExecutionAndContinue("g2", 1000L))
        assertTrue(sent.isEmpty())

        failSecond = true
        assertFalse(actions.switchGroupToExecutionAndContinue("g1", 1000L))
        assertEquals(2, sent.size)
        assertEquals("runtime.setMode", sent[0].first)
        assertEquals("execution", sent[0].third.getString("runMode"))
        assertEquals("relay.checkpoint.action", sent[1].first)
        assertEquals("continue", sent[1].third.getString("action"))
        assertEquals("execution", flow.value.threads.first { it.id == "g1" }.runMode)
        assertTrue(flow.value.toastMessage?.contains("继续指令发送失败") == true)

        failSecond = false
        assertTrue(actions.switchGroupToExecutionAndContinue("g1", 1200L))
        assertEquals(4, sent.size)
        assertEquals("runtime.setMode", sent[2].first)
        assertEquals("relay.checkpoint.action", sent[3].first)
        assertEquals(WorkflowRelayHelper.RUN_MODE_EXECUTION, flow.value.threads.first { it.id == "g1" }.runMode)
        assertFalse(actions.switchGroupToExecutionAndContinue("g1", 1500L))
    }

    @Test
    fun shouldMountRuntimeOrRelayBannerCoversDmFreeGroupWorkflowGroupAndNonOwner() {
        val dmStalled = ThreadSummary(id = "d1", type = "dm", name = "助手", runStatus = "stalled")
        val freeApproval = baseGroup(id = "g1", runStatus = "awaiting_approval")
        val wfStopped = baseGroup(id = "g2", runStatus = "user_stopped", workflow = WorkflowOverview(status = "blocked"))
        val freeCheckpoint = baseGroup(id = "g3", runStatus = "idle", relayCheckpointPaused = true)
        val idleDm = ThreadSummary(id = "d2", type = "dm", name = "空闲", runStatus = "idle")
        val runningGroup = baseGroup(id = "g4", runStatus = "running")

        assertTrue(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(dmStalled, isNonOwner = false))
        assertTrue(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(freeApproval, isNonOwner = false))
        assertTrue(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(wfStopped, isNonOwner = false))
        assertTrue(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(freeCheckpoint, isNonOwner = false))

        assertFalse(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(idleDm, isNonOwner = false))
        assertFalse(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(runningGroup, isNonOwner = false))
        assertFalse(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(dmStalled, isNonOwner = true))
        assertFalse(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(freeApproval, isNonOwner = true))
        assertFalse(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(wfStopped, isNonOwner = true))
        assertFalse(WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(freeCheckpoint, isNonOwner = true))
    }
}
