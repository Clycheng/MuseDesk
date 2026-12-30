package cc.musedesk.app

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkspaceConfigActions
import cc.musedesk.app.state.WorkspaceConfigDraft
import cc.musedesk.app.state.WorkspaceConfigEditState
import cc.musedesk.app.state.WorkspaceConfigReducer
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

class WorkspaceConfigTest {

    @Test
    fun `parses full WorkspaceSummary fields and preserves Owner allowedRoots without wiping`() {
        val raw = JSONObject()
            .put("id", "ws-1")
            .put("name", "核心后端")
            .put("rootPath", "/Users/dev/backend")
            .put("accentColor", "#34C759")
            .put("allowedRoots", JSONArray().put("/Users/dev/shared").put("/Users/dev/docs"))
            .put("defaultEngine", "codex")
            .put("gitAuthorName", "Clycheng")
            .put("gitAuthorEmail", "dev@musedesk.cc")
        val ws = ProtocolParser.parseWorkspaceSummary(raw)
        assertNotNull(ws)
        assertEquals(listOf("/Users/dev/shared", "/Users/dev/docs"), ws!!.allowedRoots)
        assertEquals("codex", ws.defaultEngine)
        assertEquals("Clycheng", ws.gitAuthorName)
        assertEquals("dev@musedesk.cc", ws.gitAuthorEmail)

        val draft = WorkspaceConfigDraft(
            workspaceId = ws.id, name = "核心研发", accentColor = "#FF9500",
            defaultEngine = "codex", gitAuthorName = "Clycheng", gitAuthorEmail = "dev@musedesk.cc",
            allowedRoots = ws.allowedRoots
        )
        val ownerBody = WorkspaceConfigReducer.buildUpdateConfigBody(draft, isIsolatedTenant = false)
        assertTrue(ownerBody.has("allowedRoots"))
        assertEquals(2, ownerBody.getJSONArray("allowedRoots").length())
        assertEquals("/Users/dev/shared", ownerBody.getJSONArray("allowedRoots").getString(0))

        // Isolated tenant omits allowedRoots and rejects built-in CLI defaultEngine.
        val tenantDraft = draft.copy(defaultEngine = "api-deepseek")
        val tenantBody = WorkspaceConfigReducer.buildUpdateConfigBody(tenantDraft, isIsolatedTenant = true)
        assertFalse(tenantBody.has("allowedRoots"))
        assertNull(WorkspaceConfigReducer.validateDraft(tenantDraft, isIsolatedTenant = true))
        assertNotNull(WorkspaceConfigReducer.validateDraft(draft.copy(defaultEngine = "claude"), isIsolatedTenant = true))
        assertNotNull(WorkspaceConfigReducer.validateDraft(draft.copy(gitAuthorEmail = "bad-email"), isIsolatedTenant = false))
        assertFalse(WorkspaceConfigReducer.isEditableWorkspace("all"))
        assertFalse(WorkspaceConfigReducer.isEditableWorkspace(ProtocolParser.GENERAL_WORKSPACE_ID))
    }

    @Test
    fun `failure and timeout preserve draft while success merges workspace and closed sheet drops stale result`() {
        val ws = WorkspaceSummary(id = "ws-1", name = "旧空间", rootPath = "/repo", accentColor = "#007AFF", allowedRoots = listOf("/extra"))
        val initial = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner", workspaces = listOf(ws))
        val sent = mutableListOf<Pair<String, JSONObject>>()
        var loadedEngines = 0
        val flow = MutableStateFlow(initial)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = WorkspaceConfigActions(scope, { t, _, _, b -> sent.add(t to b); true }, { loadedEngines++; true }, flow)
            assertTrue(actions.openEdit("ws-1"))
            assertEquals(1, loadedEngines)

            val draft = WorkspaceConfigDraft("ws-1", "新空间", "#5856D6", "codex", "Clycheng", "a@b.cc", ws.allowedRoots)
            assertTrue(actions.saveConfig(draft))
            assertTrue(flow.value.workspaceConfigState.saving)
            assertFalse(actions.saveConfig(draft)) // double-click blocked
            assertEquals("workspace.updateConfig", sent.last().first)

            val failed = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value, "workspace.updateConfig.result", JSONObject().put("ok", false).put("error", "写入失败")
            )!!.state
            assertFalse(failed.workspaceConfigState.saving)
            assertEquals("写入失败", failed.workspaceConfigState.error)
            assertEquals(0, failed.workspaceConfigState.saveSuccessNonce)

            val timedOut = WorkspaceConfigReducer.applySaveTimeout(
                failed.copy(workspaceConfigState = failed.workspaceConfigState.copy(saving = true)), "ws-1"
            )
            assertFalse(timedOut.workspaceConfigState.saving)
            assertTrue(timedOut.workspaceConfigState.error.contains("超时"))

            val okBody = JSONObject().put("ok", true).put(
                "workspace",
                JSONObject().put("id", "ws-1").put("name", "新空间").put("accentColor", "#5856D6")
                    .put("defaultEngine", "codex").put("gitAuthorName", "Clycheng").put("gitAuthorEmail", "a@b.cc")
                    .put("allowedRoots", JSONArray().put("/extra"))
            )
            val saved = SearchAndSchedulesHelper.reduceAuxEnvelope(failed, "workspace.updateConfig.result", okBody)!!.state
            assertEquals(1, saved.workspaceConfigState.saveSuccessNonce)
            assertEquals("新空间", saved.workspaces.first().name)
            assertEquals(listOf("/extra"), saved.workspaces.first().allowedRoots)

            val closed = initial.copy(workspaceConfigState = WorkspaceConfigEditState())
            val dropped = SearchAndSchedulesHelper.reduceAuxEnvelope(closed, "workspace.updateConfig.result", okBody)!!.state
            assertEquals("旧空间", dropped.workspaces.first().name)
            assertEquals(0, dropped.workspaceConfigState.saveSuccessNonce)

            val disc = WorkspaceConfigReducer.clearOnDisconnect(flow.value)
            assertEquals("", disc.editingWorkspaceId)
            assertFalse(disc.saving)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `shared_scope is strictly blocked at actions and reducers while isolated_tenant is allowed`() {
        val shared = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        val isolated = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT)
        val sharedSent = mutableListOf<String>()
        val isoSent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sharedActions = WorkspaceConfigActions(scope, { t, _, _, _ -> sharedSent.add(t); true }, { true }, MutableStateFlow(shared))
            assertFalse(sharedActions.openEdit("ws-1"))
            assertFalse(sharedActions.saveConfig(WorkspaceConfigDraft("ws-1", "越权", "#007AFF", "", "", "")))
            assertTrue(sharedSent.isEmpty())

            val isoActions = WorkspaceConfigActions(scope, { t, _, _, _ -> isoSent.add(t); true }, { true }, MutableStateFlow(isolated))
            assertTrue(isoActions.openEdit("ws-iso"))
            assertFalse(isoActions.saveConfig(WorkspaceConfigDraft("ws-iso", "隔离空间", "#007AFF", "claude", "", "")))
            assertTrue(isoActions.saveConfig(WorkspaceConfigDraft("ws-iso", "隔离空间", "#007AFF", "api-proxy", "", "")))
            assertEquals(listOf("workspace.updateConfig"), isoSent)
        } finally {
            scope.cancel()
        }

        val sharedRed = WorkspaceConfigReducer.reduceUpdateConfigResult(
            shared.copy(workspaceConfigState = WorkspaceConfigEditState(editingWorkspaceId = "ws-1")),
            JSONObject().put("ok", true).put("workspace", JSONObject().put("id", "ws-1").put("name", "机密"))
        ).state
        assertTrue(sharedRed.workspaces.isEmpty())
        assertEquals(0, sharedRed.workspaceConfigState.saveSuccessNonce)
    }
}
