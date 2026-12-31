package cc.musedesk.app

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.EvalCenterUiState
import cc.musedesk.app.core.EvalOpinionItem
import cc.musedesk.app.core.EvalRunItem
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatEvalCenterEntryTrailing
import cc.musedesk.app.core.formatEvalStanceLabel
import cc.musedesk.app.core.formatEvalStatusLabel
import cc.musedesk.app.core.parseEvalRunItem
import cc.musedesk.app.state.EvalCenterActions
import cc.musedesk.app.state.EvalCenterReducer
import cc.musedesk.app.state.MediaAndStepsActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.TeamCreateHelper
import cc.musedesk.app.state.TeamCreateUiState
import cc.musedesk.app.state.WorkspaceFilesReducer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EvalCenterTest {

    private fun ownerState(wsId: String = "ws-alpha", evals: EvalCenterUiState = EvalCenterUiState(sheetOpen = true, workspaceId = wsId)): MuseDeskUiState =
        MuseDeskUiState(
            accessRole = "owner",
            wsState = WsConnState.CONNECTED,
            selectedWorkspaceId = wsId,
            workspaces = listOf(WorkspaceSummary(id = wsId, name = "Alpha", rootPath = "/alpha")),
            agents = listOf(
                AgentSummary(id = "ag-1", name = "产品经理", role = "PM", workspacePath = "/alpha"),
                AgentSummary(id = "ag-2", name = "架构师", role = "Arch", workspacePath = "/alpha"),
                AgentSummary(id = "ag-other", name = "外空间员工", role = "Other", workspacePath = "/beta")
            ),
            teamCreateState = TeamCreateUiState(evals = evals)
        )

    private fun nonOwnerState(mode: String): MuseDeskUiState =
        ownerState().copy(accessRole = "member", accessMode = mode)

    @Test
    fun layer4GuardBlocksSharedAndIsolatedNonOwnersOnAllFiveEvents() {
        val payloads = listOf(
            "eval.list.result" to JSONObject().put("ok", true).put("workspaceId", "ws-alpha").put("evalRuns", JSONArray()),
            "eval.get.result" to JSONObject().put("ok", true).put("evalRun", JSONObject().put("id", "ev-1").put("workspaceId", "ws-alpha").put("topic", "T")),
            "eval.start.result" to JSONObject().put("ok", true).put("evalRun", JSONObject().put("id", "ev-1").put("workspaceId", "ws-alpha").put("topic", "T")),
            "eval.started" to JSONObject().put("evalRunId", "ev-1").put("workspaceId", "ws-alpha").put("topic", "T"),
            "eval.completed" to JSONObject().put("evalRun", JSONObject().put("id", "ev-1").put("workspaceId", "ws-alpha").put("topic", "T"))
        )
        for (mode in listOf(TEAM_ACCESS_MODE_SHARED_SCOPE, TEAM_ACCESS_MODE_ISOLATED_TENANT)) {
            val base = nonOwnerState(mode)
            for ((type, body) in payloads) {
                val res = SearchAndSchedulesHelper.reduceAuxEnvelope(base, type, body)
                assertNotNull(res)
                assertEquals(base, res!!.state)
            }
            val flow = MutableStateFlow(base)
            var sentCount = 0
            val actions = EvalCenterActions(CoroutineScope(SupervisorJob() + Dispatchers.Unconfined), { _, _, _, _ -> sentCount++; true }, flow)
            assertFalse(actions.openCenter("ws-alpha"))
            assertFalse(actions.loadRunDetail("ev-1"))
            assertFalse(actions.startEval("定价策略", listOf("ag-1")))
            assertEquals(0, sentCount)
        }
    }

    @Test
    fun heterogeneousParticipantsJsonAndEvalRunIdParsing() {
        val listRow = JSONObject()
            .put("id", "eval_1")
            .put("workspaceId", "ws-alpha")
            .put("topic", "是否升级双活")
            .put("status", "completed")
            .put("roundCount", 2)
            .put("participantsJson", """[{"participantId":"ag-1","agentId":"ag-1","roleName":"架构师","lens":"可用性","isTemporary":false}]""")
            .put("summary", "多数赞成")
            .put("createdAt", 1000L)
            .put("updatedAt", 2000L)
        val parsedRow = parseEvalRunItem(listRow)
        assertNotNull(parsedRow)
        assertEquals("eval_1", parsedRow!!.id)
        assertEquals(1, parsedRow.participants.size)
        assertEquals("架构师", parsedRow.participants[0].roleName)

        val startedBody = JSONObject()
            .put("evalRunId", "eval_2")
            .put("workspaceId", "ws-alpha")
            .put("topic", "新首页转化率")
            .put("participants", JSONArray().put(JSONObject().put("participantId", "p1").put("roleName", "增长").put("lens", "留存").put("isTemporary", true)))
        val parsedStarted = parseEvalRunItem(startedBody, defaultStatus = "running")
        assertNotNull(parsedStarted)
        assertEquals("eval_2", parsedStarted!!.id)
        assertEquals("running", parsedStarted.status)
        assertTrue(parsedStarted.participants[0].isTemporary)
    }

    @Test
    fun listRefreshPreservesLoadedSelectedRunOpinions() {
        val loadedOpinion = EvalOpinionItem("op-1", "eval_1", "ws-alpha", 1, "ag-1", "产品经理", "用户价值", "approve", "方案清晰", 1010L)
        val detailedRun = EvalRunItem("eval_1", "ws-alpha", "", "定价方案", "completed", 1, opinions = listOf(loadedOpinion), summary = "原摘要", createdAt = 1000L)
        val base = ownerState(
            evals = EvalCenterUiState(
                sheetOpen = true,
                workspaceId = "ws-alpha",
                selectedRunId = "eval_1",
                selectedRun = detailedRun,
                runs = listOf(detailedRun)
            )
        )
        val listBody = JSONObject()
            .put("ok", true)
            .put("workspaceId", "ws-alpha")
            .put(
                "evalRuns",
                JSONArray().put(
                    JSONObject()
                        .put("id", "eval_1")
                        .put("workspaceId", "ws-alpha")
                        .put("topic", "定价方案")
                        .put("status", "completed")
                        .put("roundCount", 2)
                        .put("participantsJson", """[{"participantId":"ag-1","roleName":"产品经理","lens":"价值"}]""")
                        .put("summary", "更新后摘要")
                        .put("createdAt", 1000L)
                        .put("updatedAt", 3000L)
                )
            )
        val next = EvalCenterReducer.reduceEvalEnvelope(base, "eval.list.result", listBody).state.teamCreateState.evals
        assertEquals(1, next.runs.size)
        assertEquals(1, next.runs[0].opinions.size)
        assertEquals("op-1", next.selectedRun?.opinions?.first()?.id)
        assertEquals("更新后摘要", next.selectedRun?.summary)
        assertEquals(2, next.selectedRun?.roundCount)
    }

    @Test
    fun evalStartedClearsStartingAndEvalCompletedPopulatesOpinions() {
        val base = ownerState(evals = EvalCenterUiState(sheetOpen = true, workspaceId = "ws-alpha", starting = true, lastStartedSeq = 1L))
        val startedBody = JSONObject()
            .put("evalRunId", "eval_live")
            .put("workspaceId", "ws-alpha")
            .put("topic", "移动端同步架构")
            .put("participants", JSONArray().put(JSONObject().put("participantId", "ag-2").put("roleName", "架构师")))
        val afterStarted = EvalCenterReducer.reduceEvalEnvelope(base, "eval.started", startedBody).state
        val es1 = afterStarted.teamCreateState.evals
        assertFalse(es1.starting)
        assertEquals(2L, es1.lastStartedSeq)
        assertEquals("eval_live", es1.runs.first().id)
        assertEquals("running", es1.runs.first().status)

        val opened = afterStarted.copy(teamCreateState = afterStarted.teamCreateState.copy(evals = es1.copy(selectedRunId = "eval_live", selectedRun = es1.runs.first())))
        val completedBody = JSONObject().put(
            "evalRun",
            JSONObject()
                .put("id", "eval_live")
                .put("workspaceId", "ws-alpha")
                .put("topic", "移动端同步架构")
                .put("status", "completed")
                .put("roundCount", 2)
                .put("summary", "建议按增量同步实施")
                .put(
                    "opinions",
                    JSONArray()
                        .put(JSONObject().put("id", "o2").put("evalRunId", "eval_live").put("workspaceId", "ws-alpha").put("round", 2).put("participantId", "ag-2").put("roleName", "架构师").put("stance", "approve").put("content", "第2轮通过").put("createdAt", 20L))
                        .put(JSONObject().put("id", "o1").put("evalRunId", "eval_live").put("workspaceId", "ws-alpha").put("round", 1).put("participantId", "ag-2").put("roleName", "架构师").put("stance", "conditional").put("content", "第1轮有条件").put("createdAt", 10L))
                )
        )
        val afterDone = EvalCenterReducer.reduceEvalEnvelope(opened, "eval.completed", completedBody).state.teamCreateState.evals
        assertEquals("completed", afterDone.selectedRun?.status)
        assertEquals(2, afterDone.selectedRun?.opinions?.size)
        assertEquals(1, afterDone.selectedRun?.opinions?.get(0)?.round)
        assertEquals(2, afterDone.selectedRun?.opinions?.get(1)?.round)
    }

    @Test
    fun startFailureAndCrossWorkspaceIsolationAndAgentFilter() {
        val base = ownerState(evals = EvalCenterUiState(sheetOpen = true, workspaceId = "ws-alpha", starting = true))
        val failRes = EvalCenterReducer.reduceEvalEnvelope(base, "eval.start.result", JSONObject().put("ok", false).put("error", "daily workspace evaluation limit reached")).state
        assertFalse(failRes.teamCreateState.evals.starting)
        assertTrue(failRes.teamCreateState.evals.error.contains("daily"))

        val crossList = JSONObject().put("ok", true).put("workspaceId", "ws-beta").put("evalRuns", JSONArray().put(JSONObject().put("id", "x").put("workspaceId", "ws-beta").put("topic", "外空间")))
        assertEquals(base, EvalCenterReducer.reduceEvalEnvelope(base, "eval.list.result", crossList).state)

        val crossStarted = JSONObject().put("evalRunId", "x2").put("workspaceId", "ws-beta").put("topic", "外空间启动")
        assertEquals(base, EvalCenterReducer.reduceEvalEnvelope(base, "eval.started", crossStarted).state)

        assertNull(EvalCenterReducer.buildStartBody("ws-alpha", "   "))
        val body = EvalCenterReducer.buildStartBody("all", "新特性评审", listOf("ag-1", "ag-other", "ag-1"), allowedAgentIds = setOf("ag-1", "ag-2"))
        assertNotNull(body)
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, body!!.getString("workspaceId"))
        assertEquals(1, body.getJSONArray("preferredAgentIds").length())
        assertEquals("ag-1", body.getJSONArray("preferredAgentIds").getString(0))
    }

    @Test
    fun timeoutDisconnectAndLabelFormatters() {
        val busy = ownerState(evals = EvalCenterUiState(sheetOpen = true, workspaceId = "ws-alpha", loading = true, detailLoading = true, starting = true))
        val timed = EvalCenterReducer.applyTimeout(busy, "start")
        assertFalse(timed.teamCreateState.evals.starting)
        assertTrue(timed.teamCreateState.evals.error.contains("超时"))

        val cleared = TeamCreateHelper.clearPendingOnDisconnect(busy).evals
        assertFalse(cleared.loading)
        assertFalse(cleared.detailLoading)
        assertFalse(cleared.starting)

        assertEquals("进行中", formatEvalStatusLabel("running"))
        assertEquals("已完成", formatEvalStatusLabel("completed"))
        assertEquals("已超时", formatEvalStatusLabel("timed_out"))
        assertEquals("失败", formatEvalStatusLabel("failed"))
        assertEquals("通过", formatEvalStanceLabel("approve"))
        assertEquals("有条件", formatEvalStanceLabel("conditional"))
        assertEquals("驳回", formatEvalStanceLabel("reject"))
        assertEquals("超时", formatEvalStanceLabel("timeout"))
        assertEquals("1 进行中 ›", formatEvalCenterEntryTrailing(EvalCenterUiState(runs = listOf(EvalRunItem("e1", "ws-alpha", topic = "T", status = "running")))))
    }

    @Test
    fun filesEnvelopeRoutingCoversAllFiveEvalEventsAndSettlesPendingJobs() {
        val evalTypes = listOf("eval.list.result", "eval.get.result", "eval.start.result", "eval.started", "eval.completed")
        for (type in evalTypes) {
            assertTrue("isEvalEnvelope missing $type", EvalCenterReducer.isEvalEnvelope(type))
            assertTrue("WorkspaceFilesReducer.isFilesEnvelope missing $type", WorkspaceFilesReducer.isFilesEnvelope(type))
        }
        assertFalse(WorkspaceFilesReducer.isFilesEnvelope("eval.unknown"))

        val flow = MutableStateFlow(ownerState())
        val sent = mutableListOf<String>()
        val mediaActions = MediaAndStepsActions(
            CoroutineScope(SupervisorJob() + Dispatchers.Unconfined),
            { type, _, _, _ -> sent.add(type); true },
            flow
        )
        assertTrue(mediaActions.evals.openCenter("ws-alpha"))
        assertTrue(mediaActions.evals.loadRunDetail("eval_1"))
        assertTrue(mediaActions.evals.startEval("定价方案", listOf("ag-1")))
        assertEquals(listOf("eval.list", "eval.get", "eval.start"), sent)
        mediaActions.onSettled("eval.list.result")
        mediaActions.onSettled("eval.get.result")
        mediaActions.onSettled("eval.started")
        mediaActions.cancelAllJobs()
    }
}
