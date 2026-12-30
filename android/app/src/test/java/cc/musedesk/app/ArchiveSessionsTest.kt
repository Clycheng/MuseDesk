package cc.musedesk.app

import cc.musedesk.app.core.ArchiveSessionsState
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatArchiveEntryTrailing
import cc.musedesk.app.state.ArchiveSessionsActions
import cc.musedesk.app.state.ArchiveSessionsReducer
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ArchiveSessionsTest {

    private fun sampleListBody(): JSONObject = JSONObject()
        .put(
            "sessions",
            JSONArray().put(
                JSONObject()
                    .put("id", "sess_1")
                    .put("workspaceId", "ws_1")
                    .put("workspaceName", "MuseDesk")
                    .put("workspacePath", "/Users/demo/musedesk")
                    .put("sourceEngine", "claude")
                    .put("title", "重构登录态同步")
                    .put("preview", "修复 token 刷新逻辑")
                    .put("gitBranch", "main")
                    .put("messageCount", 12)
                    .put("lastActiveAt", 1700000000000L)
            )
        )
        .put(
            "stats",
            JSONObject()
                .put("workspaceCount", 2)
                .put("sessionCount", 1)
                .put("adoptedCount", 0)
                .put("docCount", 3)
        )

    @Test
    fun `scan list preview anti-cross-contamination and adopt merge thread immediately`() {
        val stateFlow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner"))
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = ArchiveSessionsActions(scope, { type, _, _, body -> sent.add(type to body); true }, stateFlow)

            // 1. Scan resets filters when full list returns
            stateFlow.value = stateFlow.value.copy(archiveState = ArchiveSessionsState(engineFilter = "codex", query = "old"))
            assertTrue(actions.scanSessions())
            assertEquals("archive.scan", sent.last().first)
            val afterScan = SearchAndSchedulesHelper.reduceAuxEnvelope(stateFlow.value, "archive.list.result", sampleListBody())!!.state
            assertEquals("all", afterScan.archiveState.engineFilter)
            assertEquals("", afterScan.archiveState.query)
            assertEquals(1, afterScan.archiveState.sessions.size)
            assertEquals("1 条会话 ›", formatArchiveEntryTrailing(afterScan.archiveState))
            stateFlow.value = afterScan

            // 2. Preview ignores stale sessionId and accepts active sessionId
            assertTrue(actions.previewSession("sess_1"))
            assertEquals("archive.preview", sent.last().first)
            val stalePreview = JSONObject().put("ok", true).put("sessionId", "sess_other")
                .put("messages", JSONArray().put(JSONObject().put("from", "user").put("text", "wrong")))
            val afterStale = SearchAndSchedulesHelper.reduceAuxEnvelope(stateFlow.value, "archive.preview.result", stalePreview)!!.state
            assertTrue(afterStale.archiveState.previewLoading)
            assertTrue(afterStale.archiveState.previewMessages.isEmpty())

            val validPreview = JSONObject().put("ok", true).put("sessionId", "sess_1")
                .put("messages", JSONArray().put(JSONObject().put("from", "user").put("text", "你好")).put(JSONObject().put("from", "assistant").put("engine", "claude").put("text", "已处理")))
            val afterPreview = SearchAndSchedulesHelper.reduceAuxEnvelope(afterStale, "archive.preview.result", validPreview)!!.state
            assertFalse(afterPreview.archiveState.previewLoading)
            assertEquals(2, afterPreview.archiveState.previewMessages.size)
            stateFlow.value = afterPreview

            // 3. Adopt supports handoff mode, blocks double-tap, merges thread & agent before host.state
            assertTrue(actions.adoptSession("sess_1", "codex", "handoff"))
            assertFalse(actions.adoptSession("sess_1", "codex", "handoff"))
            assertEquals("archive.adopt", sent.last().first)
            assertEquals("codex", sent.last().second.optString("targetEngine"))
            assertEquals("handoff", sent.last().second.optString("mode"))

            val adoptOk = JSONObject().put("ok", true).put("sessionId", "sess_1")
                .put("agent", JSONObject().put("id", "ag_arch_1").put("name", "历史助手").put("engine", "codex"))
                .put("thread", JSONObject().put("id", "th_arch_1").put("type", "dm").put("name", "重构登录态同步").put("agentId", "ag_arch_1").put("workspaceId", "ws_1"))
            val afterAdopt = SearchAndSchedulesHelper.reduceAuxEnvelope(stateFlow.value, "archive.adopt.result", adoptOk)!!.state
            assertEquals("th_arch_1", afterAdopt.archiveState.lastAdoptedThreadId)
            assertEquals(1, afterAdopt.archiveState.adoptSuccessNonce)
            assertTrue(afterAdopt.agents.any { it.id == "ag_arch_1" })
            assertTrue(afterAdopt.threads.any { it.id == "th_arch_1" })
            assertEquals("th_arch_1", afterAdopt.archiveState.sessions.first().adoptedThreadId)

            // 4. Adopt error keeps preview open
            val adoptErr = JSONObject().put("ok", false).put("sessionId", "sess_1").put("error", "原文件已删除")
            val afterErr = ArchiveSessionsReducer.reduceAdoptResult(stateFlow.value, adoptErr).state
            assertEquals("sess_1", afterErr.archiveState.activeSessionId)
            assertEquals("原文件已删除", afterErr.archiveState.adoptError)
            actions.cancelAllJobs()
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `non-owner isolated_tenant and shared_scope blocked on all 4 actions and 3 reducers`() {
        val roles = listOf(TEAM_ACCESS_MODE_ISOLATED_TENANT, TEAM_ACCESS_MODE_SHARED_SCOPE)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            for (mode in roles) {
                val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = mode))
                val sent = mutableListOf<String>()
                val actions = ArchiveSessionsActions(scope, { type, _, _, _ -> sent.add(type); true }, flow)
                assertFalse(actions.listSessions("all", ""))
                assertFalse(actions.scanSessions())
                assertFalse(actions.previewSession("sess_1"))
                assertFalse(actions.adoptSession("sess_1", "claude", "native"))
                assertTrue(sent.isEmpty())

                val r1 = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "archive.list.result", sampleListBody())!!.state
                assertTrue(r1.archiveState.sessions.isEmpty())
                val r2 = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "archive.preview.result", JSONObject().put("ok", true).put("sessionId", "sess_1"))!!.state
                assertTrue(r2.archiveState.previewMessages.isEmpty())
                val r3 = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "archive.adopt.result", JSONObject().put("ok", true).put("sessionId", "sess_1"))!!.state
                assertEquals(0, r3.archiveState.adoptSuccessNonce)
            }
        } finally {
            scope.cancel()
        }
    }
}
