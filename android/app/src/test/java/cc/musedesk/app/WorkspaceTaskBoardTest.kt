package cc.musedesk.app

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatTaskStatusLabel
import cc.musedesk.app.core.normalizeTaskStatus
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.TeamCreateHelper
import cc.musedesk.app.state.WorkspaceFilesReducer
import cc.musedesk.app.state.WorkspaceTaskActions
import cc.musedesk.app.state.WorkspaceTaskReducer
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

class WorkspaceTaskBoardTest {

    @Test
    fun statusNormalizationAndRequiredFieldsEnforced() {
        assertEquals("queued", normalizeTaskStatus("unknown"))
        assertEquals("running", normalizeTaskStatus("RUNNING"))
        assertEquals("review", normalizeTaskStatus("review"))
        assertEquals("blocked", normalizeTaskStatus("blocked"))
        assertEquals("done", normalizeTaskStatus("DONE"))
        assertEquals("cancelled", normalizeTaskStatus("cancelled"))
        assertEquals("已阻塞", formatTaskStatusLabel("blocked"))

        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, WorkspaceTaskReducer.normalizeTaskWorkspaceId("all"))
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, WorkspaceTaskReducer.normalizeTaskWorkspaceId("ws_shared"))
        assertEquals("ws_alpha", WorkspaceTaskReducer.normalizeTaskWorkspaceId("ws_alpha"))

        // threadId and title are BOTH required by Node UpsertTaskRun
        assertNull(WorkspaceTaskReducer.buildUpsertBody("", "ws_alpha", "", "有标题无会话", "DEV", "", "queued", ""))
        assertNull(WorkspaceTaskReducer.buildUpsertBody("", "ws_alpha", "grp_1", "   ", "DEV", "", "queued", ""))
        val valid = WorkspaceTaskReducer.buildUpsertBody("task_1", "all", "grp_1", "上线 v0.6.78", "QA", "ag_1", "REVIEW", "全部通过")
        assertNotNull(valid)
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, valid!!.getString("workspaceId"))
        assertEquals("review", valid.getString("status"))
        assertFalse(valid.has("priority"))
    }

    @Test
    fun ownerLifecycleUpsertAndStrictCrossWorkspaceTaskUpdatedIsolation() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sent = mutableListOf<Pair<String, JSONObject>>()
            val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, selectedWorkspaceId = "ws_alpha"))
            val actions = WorkspaceTaskActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)

            assertTrue(actions.openBoard("ws_alpha"))
            assertEquals("task.list", sent.last().first)
            assertEquals("ws_alpha", sent.last().second.getString("workspaceId"))

            val listBody = JSONObject()
                .put("ok", true)
                .put("workspaceId", "ws_alpha")
                .put(
                    "tasks",
                    JSONArray().put(
                        JSONObject().put("id", "t1").put("workspaceId", "ws_alpha").put("threadId", "grp_a")
                            .put("title", "老任务").put("status", "queued").put("updatedAt", 100L)
                    )
                )
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "task.list.result", listBody)!!.state
            assertEquals(1, flow.value.teamCreateState.tasks.tasks.size)
            assertFalse(flow.value.teamCreateState.tasks.loading)

            // Upsert a task -> task.upsert.result merges and increments lastSavedSeq
            assertTrue(actions.upsertTask("", "grp_a", "新任务", "DEV", "ag_1", "running", "正在实现"))
            assertEquals("task.upsert", sent.last().first)
            val upsertResp = JSONObject().put("ok", true).put(
                "task",
                JSONObject().put("id", "t2").put("workspaceId", "ws_alpha").put("threadId", "grp_a")
                    .put("title", "新任务").put("stage", "DEV").put("ownerAgentId", "ag_1")
                    .put("status", "running").put("qaBounces", 4).put("maxBounces", 3).put("updatedAt", 200L)
            )
            flow.value = WorkspaceTaskReducer.reduceTaskEnvelope(flow.value, "task.upsert.result", upsertResp).state
            assertTrue(WorkspaceFilesReducer.isFilesEnvelope("task.upsert.result"))
            assertEquals(1L, flow.value.teamCreateState.tasks.lastSavedSeq)
            assertEquals("t2", flow.value.teamCreateState.tasks.tasks.first().id)
            assertTrue(flow.value.teamCreateState.tasks.tasks.first().isCircuitBroken)

            // Real-time task.updated from SAME workspace merges
            val sameWsPush = JSONObject().put(
                "task",
                JSONObject().put("id", "t3").put("workspaceId", "ws_alpha").put("threadId", "grp_a")
                    .put("title", "同空间实时推送").put("status", "review").put("updatedAt", 300L)
            )
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "task.updated", sameWsPush)!!.state
            assertEquals(3, flow.value.teamCreateState.tasks.tasks.size)
            assertEquals("t3", flow.value.teamCreateState.tasks.tasks.first().id)

            // Real-time task.updated from OTHER workspace MUST BE STRICTLY REJECTED
            val otherWsPush = JSONObject().put(
                "task",
                JSONObject().put("id", "t_leak").put("workspaceId", "ws_beta").put("threadId", "grp_b")
                    .put("title", "跨空间泄漏任务").put("status", "running").put("updatedAt", 999L)
            )
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "task.updated", otherWsPush)!!.state
            assertFalse(flow.value.teamCreateState.tasks.tasks.any { it.id == "t_leak" })
            assertEquals(3, flow.value.teamCreateState.tasks.tasks.size)

            // Status filter evicts task whose status changed out of active filter
            assertTrue(actions.changeStatusFilter("running"))
            val moveToDone = JSONObject().put(
                "task",
                JSONObject().put("id", "t2").put("workspaceId", "ws_alpha").put("threadId", "grp_a")
                    .put("title", "新任务").put("status", "done").put("updatedAt", 400L)
            )
            flow.value = WorkspaceTaskReducer.reduceTaskEnvelope(flow.value, "task.updated", moveToDone).state
            assertFalse(flow.value.teamCreateState.tasks.tasks.any { it.id == "t2" })
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun ownerOnlyFourLayerGuardBlocksSharedAndIsolatedNonOwners() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            listOf("shared_scope", "isolated_tenant").forEach { mode ->
                val sent = mutableListOf<String>()
                val flow = MutableStateFlow(
                    MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = mode)
                )
                assertTrue(flow.value.isNonOwner)
                val actions = WorkspaceTaskActions(scope, { t, _, _, _ -> sent.add(t); true }, flow)
                assertFalse(actions.openBoard("ws_alpha"))
                assertFalse(actions.changeStatusFilter("running"))
                assertFalse(actions.refresh())
                assertFalse(actions.upsertTask("", "grp_1", "越权任务", "", "", "queued", ""))
                assertTrue(sent.isEmpty())

                val push = JSONObject().put(
                    "task",
                    JSONObject().put("id", "t_no").put("workspaceId", "__general__").put("threadId", "grp_1").put("title", "越权")
                )
                val r = WorkspaceTaskReducer.reduceTaskEnvelope(flow.value, "task.updated", push)
                assertTrue(r.state.teamCreateState.tasks.tasks.isEmpty())
            }
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun timeoutAndDisconnectCleanTransientTaskState() {
        val loadingState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            teamCreateState = TeamCreateHelper.clearPendingOnDisconnect(MuseDeskUiState()).copy(
                tasks = cc.musedesk.app.core.WorkspaceTaskUiState(sheetOpen = true, workspaceId = "ws_a", loading = true, saving = true)
            )
        )
        val timedOut = WorkspaceTaskReducer.applyTimeout(loadingState, isSave = true)
        assertFalse(timedOut.teamCreateState.tasks.saving)
        assertTrue(timedOut.teamCreateState.tasks.error.contains("超时"))

        val cleared = TeamCreateHelper.clearPendingOnDisconnect(loadingState)
        assertFalse(cleared.tasks.loading)
        assertFalse(cleared.tasks.saving)
        assertTrue(cleared.tasks.error.contains("断开"))
    }

    @Test
    fun editUpsertPreservesProtectedServerFieldsAndStrictWorkspaceFilterIgnoresSearchQuery() {
        val existingJson = JSONObject()
            .put("id", "t_keep")
            .put("workspaceId", "ws_alpha")
            .put("threadId", "grp_a")
            .put("title", "核心任务")
            .put("status", "blocked")
            .put("qaBounces", 4)
            .put("maxBounces", 3)
            .put("artifactPath", "board/specs/x.md")
            .put("anchorMsgId", "msg_99")
            .put("createdAt", 123456L)
        val parsed = cc.musedesk.app.core.parseTaskRunItem(existingJson)!!
        assertEquals("msg_99", parsed.anchorMsgId)
        assertTrue(parsed.isCircuitBroken)

        val upsertBody = WorkspaceTaskReducer.buildUpsertBody(
            id = parsed.id, workspaceId = "ws_alpha", threadId = parsed.threadId,
            title = "更新标题", stage = "QA", ownerAgentId = "ag_1", status = "done", summary = "完成", existing = parsed
        )!!
        assertEquals(4, upsertBody.getInt("qaBounces"))
        assertEquals(3, upsertBody.getInt("maxBounces"))
        assertEquals("board/specs/x.md", upsertBody.getString("artifactPath"))
        assertEquals("msg_99", upsertBody.getString("anchorMsgId"))
        assertEquals(123456L, upsertBody.getLong("createdAt"))

        // P1-2: when selectedWorkspaceId=="all" (normalized to __general__) AND searchQuery is active,
        // task editor MUST only see __general__ threads/agents and NEVER leak ws_beta or get emptied by searchQuery!
        val ui = MuseDeskUiState(
            selectedWorkspaceId = "all",
            searchQuery = "unmatchable_filter_text",
            workspaces = listOf(
                cc.musedesk.app.core.WorkspaceSummary(id = "ws_beta", name = "Beta", rootPath = "/work/beta")
            ),
            threads = listOf(
                cc.musedesk.app.core.ThreadSummary(id = "grp_gen", name = "默认群", type = "group", workspaceId = ProtocolParser.GENERAL_WORKSPACE_ID),
                cc.musedesk.app.core.ThreadSummary(id = "grp_beta", name = "Beta群", type = "group", workspaceId = "ws_beta"),
                cc.musedesk.app.core.ThreadSummary(id = "dm-ag_gen", name = "默认员工", type = "dm", agentId = "ag_gen", workspaceId = ProtocolParser.GENERAL_WORKSPACE_ID),
                cc.musedesk.app.core.ThreadSummary(id = "dm-ag_beta", name = "Beta员工", type = "dm", agentId = "ag_beta", workspaceId = "ws_beta")
            ),
            agents = listOf(
                cc.musedesk.app.core.AgentSummary(id = "ag_gen", name = "默认员工", role = "PM", workspacePath = ""),
                cc.musedesk.app.core.AgentSummary(id = "ag_beta", name = "Beta员工", role = "Dev", workspacePath = "/work/beta")
            )
        )
        val activeWs = WorkspaceTaskReducer.normalizeTaskWorkspaceId(ui.selectedWorkspaceId)
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, activeWs)
        val filteredThreads = WorkspaceTaskReducer.filterThreadsForWorkspace(ui, activeWs)
        assertEquals(setOf("grp_gen", "dm-ag_gen"), filteredThreads.map { it.id }.toSet())
        val filteredAgents = WorkspaceTaskReducer.filterAgentsForWorkspace(ui, activeWs)
        assertEquals(setOf("ag_gen"), filteredAgents.map { it.id }.toSet())
    }
}
