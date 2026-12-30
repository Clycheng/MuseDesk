package cc.musedesk.app

import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.TeamManagementHelper
import cc.musedesk.app.core.WorkspaceDocsState
import cc.musedesk.app.core.visibleDocSourcePath
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.ReadSyncHelper
import cc.musedesk.app.state.WorkspaceDocsReducer
import cc.musedesk.app.state.WsEnvelopeReducer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IsolatedTenantUxTest {

    @Test
    fun parseHostsList_and_teamAccess_preserve_accessMode_and_tenantId() {
        val hostsJson = JSONObject().put(
            "sharedHosts",
            JSONArray()
                .put(
                    JSONObject()
                        .put("id", "hst_iso")
                        .put("name", "Owner Mac")
                        .put("status", "online")
                        .put("accessMode", TEAM_ACCESS_MODE_ISOLATED_TENANT)
                        .put("tenantId", "t_usr_alice")
                        .put("membershipId", "tmb_iso_1")
                        .put("ownerDisplayName", "Owner")
                )
                .put(
                    JSONObject()
                        .put("id", "hst_shared")
                        .put("name", "Shared Mac")
                        .put("status", "online")
                        .put("accessMode", TEAM_ACCESS_MODE_SHARED_SCOPE)
                        .put("membershipId", "tmb_shared_1")
                )
        )
        val hosts = ProtocolParser.parseHostsList(hostsJson)
        assertEquals(2, hosts.size)

        val iso = hosts[0]
        assertTrue(iso.isNonOwner)
        assertTrue(iso.isIsolatedTenant)
        assertFalse(iso.isSharedScopeMember)
        assertFalse(iso.isSharedMember)
        assertEquals("t_usr_alice", iso.tenantId)

        val shared = hosts[1]
        assertTrue(shared.isNonOwner)
        assertFalse(shared.isIsolatedTenant)
        assertTrue(shared.isSharedScopeMember)
        assertTrue(shared.isSharedMember)

        val teamAccess = ProtocolParser.parseTeamAccess(
            JSONObject()
                .put("maxMembers", 10)
                .put(
                    "invites",
                    JSONArray().put(
                        JSONObject()
                            .put("id", "inv_1")
                            .put("status", "active")
                            .put("accessMode", TEAM_ACCESS_MODE_ISOLATED_TENANT)
                            .put("scopeType", "tenant")
                            .put("scopeId", "__isolated_tenant__")
                            .put("scopeName", "独立零知情隔离区")
                    )
                )
                .put(
                    "members",
                    JSONArray().put(
                        JSONObject()
                            .put("id", "tmb_1")
                            .put("memberUserId", "usr_a")
                            .put("memberDisplayName", "Alice")
                            .put("accessMode", TEAM_ACCESS_MODE_ISOLATED_TENANT)
                            .put("tenantId", "t_usr_a")
                            .put("status", "active")
                    )
                )
        )
        assertTrue(teamAccess.first[0].isIsolatedTenant)
        assertTrue(teamAccess.second[0].isIsolatedTenant)
        assertEquals("t_usr_a", teamAccess.second[0].tenantId)
    }

    @Test
    fun uiState_threePredicate_split_unlocks_isolatedTenant_but_keeps_sharedScope_locked() {
        val isoHost = HostSummary(
            id = "hst_1",
            name = "Mac",
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT,
            tenantId = "t_alice"
        )
        val isoState = MuseDeskUiState(
            hosts = listOf(isoHost),
            activeHostId = "hst_1",
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT,
            tenantId = "t_alice",
            readWatermarks = mapOf("th_1" to 10L)
        )
        assertTrue(isoState.isNonOwner)
        assertTrue(isoState.isIsolatedTenant)
        assertFalse(isoState.isSharedScopeMember)
        assertFalse(isoState.isSharedMember)
        assertNotNull(ReadSyncHelper.buildMarkReadCommand(isoState, "th_1"))

        val sharedHost = HostSummary(
            id = "hst_2",
            name = "SharedMac",
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE
        )
        val sharedState = MuseDeskUiState(
            hosts = listOf(sharedHost),
            activeHostId = "hst_2",
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE,
            readWatermarks = mapOf("th_1" to 10L)
        )
        assertTrue(sharedState.isNonOwner)
        assertFalse(sharedState.isIsolatedTenant)
        assertTrue(sharedState.isSharedScopeMember)
        assertTrue(sharedState.isSharedMember)
        assertNull(ReadSyncHelper.buildMarkReadCommand(sharedState, "th_1"))
    }

    @Test
    fun invitePayload_removePath_and_quotaError_formatting() {
        val isoPayload = TeamManagementHelper.buildCreateInvitePayload(
            hostId = "hst_1",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT,
            scopeType = "workspace",
            scopeId = "ws_1",
            scopeName = "WS"
        )
        assertEquals(TEAM_ACCESS_MODE_ISOLATED_TENANT, isoPayload.getString("accessMode"))
        assertFalse(isoPayload.has("scopeId"))
        assertFalse(isoPayload.has("scopeType"))

        val sharedPayload = TeamManagementHelper.buildCreateInvitePayload(
            hostId = "hst_1",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE,
            scopeType = "workspace",
            scopeId = "ws_1",
            scopeName = "项目 A"
        )
        assertEquals(TEAM_ACCESS_MODE_SHARED_SCOPE, sharedPayload.getString("accessMode"))
        assertEquals("ws_1", sharedPayload.getString("scopeId"))

        assertEquals("/api/team/members/tmb_1", TeamManagementHelper.buildRemoveMemberPath("tmb_1", false))
        assertEquals("/api/team/members/tmb_1?wipeTenantData=true", TeamManagementHelper.buildRemoveMemberPath("tmb_1", true))

        val errReduction = WsEnvelopeReducer.reduce(
            MuseDeskUiState(),
            JSONObject()
                .put("type", "error")
                .put("body", JSONObject().put("code", "tenant_quota_exceeded").put("message", "quota exceeded"))
        )
        assertTrue(errReduction.state.toastMessage.contains("配额上限"))

        val hostStateReduction = WsEnvelopeReducer.reduce(
            MuseDeskUiState(),
            JSONObject()
                .put("type", "host.state")
                .put(
                    "body",
                    JSONObject()
                        .put("accessMode", TEAM_ACCESS_MODE_ISOLATED_TENANT)
                        .put("isIsolatedTenant", true)
                        .put("tenantId", "t_usr_bob")
                        .put("agents", JSONArray())
                        .put("threads", JSONArray())
                        .put("workspaces", JSONArray())
                )
        )
        assertTrue(hostStateReduction.state.isIsolatedTenant)
        assertTrue(hostStateReduction.state.isNonOwner)
        assertFalse(hostStateReduction.state.isSharedMember)
        assertEquals("t_usr_bob", hostStateReduction.state.tenantId)
    }

    @Test
    fun isolatedTenant_docList_and_docRead_strip_host_physical_paths() {
        val isoHost = HostSummary(
            id = "hst_1",
            name = "Mac",
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT,
            tenantId = "t_alice"
        )
        val isoState = MuseDeskUiState(
            hosts = listOf(isoHost),
            activeHostId = "hst_1",
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT,
            tenantId = "t_alice",
            docsState = WorkspaceDocsState(activeDocId = "doc_1")
        )
        val docObj = JSONObject()
            .put("id", "doc_1")
            .put("title", "Plan")
            .put("sourcePath", "/Users/owner/.musedesk/tenants/t_alice/workspaces/demo/plan.md")
            .put("mirrorPath", "/Users/owner/.musedesk/tenants/t_alice/data/docs/plan.md")
            .put("summary", "Safe summary")

        val listRed = WorkspaceDocsReducer.reduceDocListResult(
            isoState,
            JSONObject().put("docs", JSONArray().put(docObj))
        )
        val listedDoc = listRed.state.docsState.docs.single()
        assertEquals("", listedDoc.sourcePath)
        assertEquals("", visibleDocSourcePath(listedDoc, isoState.isNonOwner))

        val readRed = WorkspaceDocsReducer.reduceDocReadResult(
            isoState,
            JSONObject().put("ok", true).put("docId", "doc_1").put("doc", docObj).put("content", "# Hello")
        )
        val activeDoc = readRed.state.docsState.activeDoc
        assertNotNull(activeDoc)
        assertEquals("", activeDoc!!.sourcePath)
        assertEquals("", visibleDocSourcePath(activeDoc, isoState.isNonOwner))
    }
}
