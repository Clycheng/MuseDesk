package cc.musedesk.app

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WorkspaceDocsState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkspaceDocsActions
import cc.musedesk.app.state.WorkspaceDocsReducer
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

class WorkspaceDocsWriteTest {

    @Test
    fun `buildDocSaveBody normalizes empty and all workspaceId to general and preserves specific workspaceId`() {
        val fromAll = WorkspaceDocsReducer.buildDocSaveBody("all", " 规范 ", " 内容 ", true)
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, fromAll.getString("workspaceId"))
        assertEquals("规范", fromAll.getString("title"))
        assertEquals("内容", fromAll.getString("content"))
        assertTrue(fromAll.getBoolean("pinned"))

        val fromBlank = WorkspaceDocsReducer.buildDocSaveBody("", "标题", "正文", false)
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, fromBlank.getString("workspaceId"))
        assertFalse(fromBlank.getBoolean("pinned"))

        val fromSpecific = WorkspaceDocsReducer.buildDocSaveBody("ws-proj", "架构", "详情", true)
        assertEquals("ws-proj", fromSpecific.getString("workspaceId"))

        val pinBody = WorkspaceDocsReducer.buildDocPinBody(" doc-1 ", true)
        assertEquals("doc-1", pinBody.getString("docId"))
        assertTrue(pinBody.getBoolean("pinned"))
    }

    @Test
    fun `full-space broadcasts from doc pin and doc save are filtered by current selectedWorkspaceId and query`() {
        val ownerState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            selectedWorkspaceId = "ws-alpha",
            docsState = WorkspaceDocsState(query = "接口", activeDocId = "d1", pinningDocIds = setOf("d1"))
        )
        val allSpaceDocs = JSONArray()
            .put(JSONObject().put("id", "d1").put("workspaceId", "ws-alpha").put("title", "接口规范").put("pinned", true))
            .put(JSONObject().put("id", "d2").put("workspaceId", "ws-alpha").put("title", "日常周报").put("pinned", false))
            .put(JSONObject().put("id", "d3").put("workspaceId", "ws-beta").put("title", "接口泄露测试").put("pinned", true))

        val listRed = SearchAndSchedulesHelper.reduceAuxEnvelope(
            ownerState, "doc.list.result", JSONObject().put("docs", allSpaceDocs)
        )!!.state
        assertEquals(listOf("d1"), listRed.docsState.docs.map { it.id })
        assertTrue(listRed.docsState.pinningDocIds.isEmpty())
        assertTrue(listRed.docsState.activeDoc?.pinned == true)

        val saveRed = SearchAndSchedulesHelper.reduceAuxEnvelope(
            ownerState.copy(docsState = ownerState.docsState.copy(saving = true)),
            "doc.save.result",
            JSONObject().put("ok", true).put("docs", allSpaceDocs)
        )!!.state
        assertEquals(listOf("d1"), saveRed.docsState.docs.map { it.id })
        assertFalse(saveRed.docsState.saving)
        assertEquals(1, saveRed.docsState.saveSuccessNonce)

        // Normal doc.list (pinningDocIds empty) keeps server FTS content-matched docs in current workspace while still excluding other workspaces.
        val ftsListRed = SearchAndSchedulesHelper.reduceAuxEnvelope(
            ownerState.copy(docsState = WorkspaceDocsState(query = "仅正文命中")),
            "doc.list.result",
            JSONObject().put("docs", allSpaceDocs)
        )!!.state
        assertEquals(listOf("d1", "d2"), ftsListRed.docsState.docs.map { it.id })

        // Non-owner shared_scope member keeps server-authorized docs even when selectedWorkspaceId defaults to __general__.
        val sharedMember = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE,
            selectedWorkspaceId = ProtocolParser.GENERAL_WORKSPACE_ID
        )
        val memberRed = WorkspaceDocsReducer.reduceDocListResult(
            sharedMember,
            JSONObject().put("docs", JSONArray().put(JSONObject().put("id", "d-scope").put("workspaceId", "ws-project").put("title", "授权文档")))
        ).state
        assertEquals(listOf("d-scope"), memberRed.docsState.docs.map { it.id })
    }

    @Test
    fun `doc save error and timeout clear saving while keeping error visible without incrementing successNonce`() {
        val ownerState = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner", selectedWorkspaceId = "ws-a")
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val flow = MutableStateFlow(ownerState)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = WorkspaceDocsActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)
            assertFalse(actions.saveWorkspaceDoc("", "内容", true))
            assertEquals("请输入文档标题", flow.value.docsState.saveError)
            assertFalse(actions.saveWorkspaceDoc("标题", "", true))
            assertEquals("请输入文档正文内容", flow.value.docsState.saveError)

            assertTrue(actions.saveWorkspaceDoc("标题", "内容", true))
            assertTrue(flow.value.docsState.saving)
            assertFalse(actions.saveWorkspaceDoc("连点", "内容", true))
            assertEquals(1, sent.size)
            assertEquals("doc.save", sent[0].first)

            val failed = WorkspaceDocsReducer.reduceDocSaveResult(
                flow.value, JSONObject().put("ok", false).put("error", "磁盘空间不足")
            ).state
            assertFalse(failed.docsState.saving)
            assertEquals("磁盘空间不足", failed.docsState.saveError)
            assertEquals(0, failed.docsState.saveSuccessNonce)

            val timedOut = WorkspaceDocsReducer.applyDocSaveTimeout(failed.copy(docsState = failed.docsState.copy(saving = true)))
            assertFalse(timedOut.docsState.saving)
            assertTrue(timedOut.docsState.saveError.contains("超时"))

            assertTrue(actions.pinWorkspaceDoc("doc-1", true))
            assertFalse(actions.pinWorkspaceDoc("doc-1", false)) // double-click blocked while in pinningDocIds
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `both isolated_tenant and shared_scope non-owners are strictly blocked from doc save and pin`() {
        val nonOwners = listOf(
            MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT),
            MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        )
        for (st in nonOwners) {
            assertTrue(st.isNonOwner)
            val sent = mutableListOf<String>()
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            try {
                val actions = WorkspaceDocsActions(scope, { t, _, _, _ -> sent.add(t); true }, MutableStateFlow(st))
                assertFalse(actions.saveWorkspaceDoc("越权文档", "内容", true))
                assertFalse(actions.pinWorkspaceDoc("doc-1", true))
                assertTrue(sent.isEmpty())
            } finally {
                scope.cancel()
            }

            val saveRed = WorkspaceDocsReducer.reduceDocSaveResult(
                st,
                JSONObject().put("ok", true).put("docs", JSONArray().put(JSONObject().put("id", "leak").put("title", "机密")))
            ).state
            assertTrue(saveRed.docsState.docs.isEmpty())
            assertEquals(0, saveRed.docsState.saveSuccessNonce)
        }
    }
}
