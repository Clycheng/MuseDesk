package cc.musedesk.app

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkspaceCreateHelper
import cc.musedesk.app.state.WsEnvelopeReducer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class QuickWorkspaceCreateTest {

    @Test
    fun buildCreateWorkspaceBodyTrimsFieldsAndOmitsRootPath() {
        val body = WorkspaceCreateHelper.buildCreateWorkspaceBody("  wsc_1  ", "  财务部  ")
        assertEquals("wsc_1", body.getString("requestId"))
        assertEquals("财务部", body.getString("name"))
        assertFalse(body.has("rootPath"))
    }

    @Test
    fun workspacesUpdatedRoutesThroughAuxReducerAndResetsRemovedSelection() {
        val initial = MuseDeskUiState(
            workspaces = listOf(WorkspaceSummary("ws_old", "旧空间", "/tmp/old", "#007AFF")),
            selectedWorkspaceId = "ws_old"
        )
        val env = JSONObject()
            .put("type", "workspaces.updated")
            .put(
                "body",
                JSONObject().put(
                    "workspaces",
                    JSONArray().put(
                        JSONObject()
                            .put("id", "ws_new")
                            .put("name", "财务部")
                            .put("rootPath", "/tmp/ws-123456")
                            .put("accentColor", "#34C759")
                    )
                )
            )
        val reduced = WsEnvelopeReducer.reduce(initial, env)
        assertEquals(1, reduced.state.workspaces.size)
        assertEquals("ws_new", reduced.state.workspaces.first().id)
        assertEquals("财务部", reduced.state.workspaces.first().name)
        assertEquals("all", reduced.state.selectedWorkspaceId)
    }

    @Test
    fun createResultWithSwitchActiveTrueSelectsCreatedWorkspace() {
        val initial = MuseDeskUiState(
            workspaces = listOf(WorkspaceSummary("ws_1", "研发", "/tmp/a", "#007AFF")),
            selectedWorkspaceId = "ws_1",
            workspaceCreating = true,
            pendingWorkspaceCreateReqId = "wsc_switch_1",
            pendingWorkspaceCreateSwitchActive = true
        )
        val body = JSONObject()
            .put("ok", true)
            .put("requestId", "wsc_switch_1")
            .put("autoCreated", true)
            .put(
                "workspace",
                JSONObject()
                    .put("id", "ws_fin")
                    .put("name", "财务部")
                    .put("rootPath", "/data/workspaces/ws-a1b2c3")
                    .put("accentColor", "#007AFF")
            )
        val reduced = SearchAndSchedulesHelper.reduceAuxEnvelope(initial, "workspace.create.result", body)!!
        assertFalse(reduced.state.workspaceCreating)
        assertEquals("", reduced.state.pendingWorkspaceCreateReqId)
        assertEquals("ws_fin", reduced.state.selectedWorkspaceId)
        assertEquals("ws_fin", reduced.state.lastCreatedWorkspaceId)
        assertEquals("wsc_switch_1", reduced.state.lastCreatedWorkspaceReqId)
        assertEquals(2, reduced.state.workspaces.size)
    }

    @Test
    fun createResultWithSwitchActiveFalsePreservesActiveWorkspaceForTeamInviteFlow() {
        val initial = MuseDeskUiState(
            workspaces = listOf(WorkspaceSummary("ws_main", "主空间", "/tmp/main", "#007AFF")),
            selectedWorkspaceId = "ws_main",
            workspaceCreating = true,
            pendingWorkspaceCreateReqId = "wsc_team_2",
            pendingWorkspaceCreateSwitchActive = false
        )
        val body = JSONObject()
            .put("ok", true)
            .put("requestId", "wsc_team_2")
            .put(
                "workspace",
                JSONObject()
                    .put("id", "ws_guest")
                    .put("name", "客户专享空间")
                    .put("rootPath", "/data/workspaces/ws-998877")
            )
        val reduced = WsEnvelopeReducer.reduce(
            initial,
            JSONObject().put("type", "workspace.create.result").put("body", body)
        )
        assertFalse(reduced.state.workspaceCreating)
        assertEquals("ws_main", reduced.state.selectedWorkspaceId)
        assertEquals("ws_guest", reduced.state.lastCreatedWorkspaceId)
        assertEquals("wsc_team_2", reduced.state.lastCreatedWorkspaceReqId)
        assertTrue(reduced.state.workspaces.any { it.id == "ws_guest" && it.name == "客户专享空间" })
    }

    @Test
    fun createResultErrorTimeoutAndDisconnectCleanPendingState() {
        val pending = MuseDeskUiState(
            workspaceCreating = true,
            pendingWorkspaceCreateReqId = "wsc_err_1"
        )
        val errReduced = WorkspaceCreateHelper.reduceWorkspaceCreateResult(
            pending,
            JSONObject().put("ok", false).put("requestId", "wsc_err_1").put("error", "workspace name is required")
        )
        assertFalse(errReduced.state.workspaceCreating)
        assertEquals("workspace name is required", errReduced.state.workspaceCreateError)
        assertEquals("", errReduced.state.pendingWorkspaceCreateReqId)

        val timedOut = WorkspaceCreateHelper.applyWorkspaceCreateTimeout(pending, "wsc_err_1")
        assertFalse(timedOut.workspaceCreating)
        assertTrue(timedOut.workspaceCreateError.contains("超时"))
        assertEquals("", timedOut.pendingWorkspaceCreateReqId)

        val disconnected = WorkspaceCreateHelper.clearPendingOnDisconnect(pending)
        assertFalse(disconnected.workspaceCreating)
        assertTrue(disconnected.workspaceCreateError.contains("断开"))
        assertEquals("", disconnected.pendingWorkspaceCreateReqId)

        assertNull(ProtocolParser.parseWorkspaceSummary(JSONObject().put("name", "no-id")))
    }

    @Test
    fun resolveInviteScopeAutoSelectIgnoresStaleHistoryAndSelectsFreshCreation() {
        // Opening TeamInviteSheet with a pre-existing historical reqId must NOT overwrite selection
        assertNull(WorkspaceCreateHelper.resolveInviteScopeAutoSelect("wsc_old_a", "wsc_old_a", "ws_a"))
        // Blank reqId or blank workspaceId must NOT overwrite selection
        assertNull(WorkspaceCreateHelper.resolveInviteScopeAutoSelect("", "", "ws_a"))
        assertNull(WorkspaceCreateHelper.resolveInviteScopeAutoSelect("wsc_old_a", "wsc_new_b", ""))
        // Fresh workspace created inside TeamInviteSheet MUST auto-select the newly created workspace
        assertEquals(
            "ws_fresh_c",
            WorkspaceCreateHelper.resolveInviteScopeAutoSelect("wsc_old_a", "wsc_new_c", "ws_fresh_c")
        )
    }
}
