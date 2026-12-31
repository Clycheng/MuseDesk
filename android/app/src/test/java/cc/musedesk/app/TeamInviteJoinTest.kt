package cc.musedesk.app

import cc.musedesk.app.core.AcceptInviteResult
import cc.musedesk.app.core.HostManageHelpers
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.TeamInvitePreview
import cc.musedesk.app.data.ApiCallResult
import cc.musedesk.app.state.HostManageActions
import cc.musedesk.app.state.MuseDeskUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TeamInviteJoinTest {

    @Test
    fun extractInviteTokenHandlesUrlsRawTokensAndRejectsTraversalOrInvalidInput() {
        assertEquals("inv_abc-123", HostManageHelpers.extractInviteToken("https://musedesk.cc/invite/inv_abc-123"))
        assertEquals("tok_99", HostManageHelpers.extractInviteToken("快来加入 https://musedesk.cc/invite/tok_99?src=wx#top"))
        assertEquals("rawToken_01", HostManageHelpers.extractInviteToken("  rawToken_01  "))
        assertNull(HostManageHelpers.extractInviteToken(""))
        assertNull(HostManageHelpers.extractInviteToken("../admin/delete"))
        assertNull(HostManageHelpers.extractInviteToken("tok/../../etc"))
        assertNull(HostManageHelpers.extractInviteToken("has space token"))
        assertNull(HostManageHelpers.extractInviteToken("tok?x=1"))
        assertNull(HostManageHelpers.extractInviteToken("a".repeat(129)))
    }

    @Test
    fun parseInvitePreviewSupportsSharedAndIsolatedAndBlocksInvalidStatuses() {
        val sharedJson = JSONObject().put(
            "invite",
            JSONObject()
                .put("hostId", "h_owner")
                .put("hostName", "Studio Mac")
                .put("ownerDisplayName", "Alice")
                .put("accessMode", TEAM_ACCESS_MODE_SHARED_SCOPE)
                .put("scopeType", "group")
                .put("scopeId", "grp_1")
                .put("scopeName", "产品群")
                .put("status", "active")
                .put("remainingUses", 3)
        )
        val shared = HostManageHelpers.parseInvitePreview(sharedJson)
        assertNotNull(shared)
        assertTrue(shared!!.valid)
        assertEquals("Studio Mac", shared.hostName)
        assertEquals("Alice", shared.ownerName)
        assertEquals("group", shared.scopeType)
        assertEquals(3, shared.remainingUses)

        // isolated_tenant allows empty scopeId & scopeName
        val isoJson = JSONObject().put(
            "invite",
            JSONObject()
                .put("hostId", "h_iso")
                .put("hostName", "Iso Box")
                .put("ownerName", "Bob")
                .put("accessMode", TEAM_ACCESS_MODE_ISOLATED_TENANT)
                .put("status", "active")
        )
        val iso = HostManageHelpers.parseInvitePreview(isoJson)
        assertNotNull(iso)
        assertTrue(iso!!.valid)
        assertEquals(TEAM_ACCESS_MODE_ISOLATED_TENANT, iso.accessMode)

        // revoked / expired / exhausted must mark valid = false with clear reason
        val revoked = HostManageHelpers.parseInvitePreview(
            JSONObject().put("invite", JSONObject().put("accessMode", TEAM_ACCESS_MODE_ISOLATED_TENANT).put("status", "revoked"))
        )
        assertNotNull(revoked)
        assertFalse(revoked!!.valid)
        assertTrue(HostManageHelpers.formatInviteInvalidReason(revoked).contains("撤销"))

        val exhausted = HostManageHelpers.parseInvitePreview(
            JSONObject().put("invite", JSONObject().put("accessMode", TEAM_ACCESS_MODE_ISOLATED_TENANT).put("status", "exhausted"))
        )
        assertFalse(exhausted!!.valid)
        assertTrue(HostManageHelpers.formatInviteInvalidReason(exhausted).contains("名额"))
    }

    @Test
    fun formatInviteJoinErrorMapsSelfHostedAndAllCloudErrorCodes() {
        assertTrue(HostManageHelpers.formatInviteJoinError(404, "", "404 page not found").contains("暂不支持"))
        assertTrue(HostManageHelpers.formatInviteJoinError(405, "", "").contains("暂不支持"))
        assertTrue(HostManageHelpers.formatInviteJoinError(501, "not_implemented", "").contains("暂不支持"))
        assertTrue(HostManageHelpers.formatInviteJoinError(404, "invite_not_found", "").contains("无效"))
        assertTrue(HostManageHelpers.formatInviteJoinError(400, "self_invite_forbidden", "").contains("拥有者"))
        assertTrue(HostManageHelpers.formatInviteJoinError(409, "member_limit_reached", "").contains("上限"))
        assertTrue(HostManageHelpers.formatInviteJoinError(409, "duplicate_scope", "").contains("协作权限"))
        assertTrue(HostManageHelpers.formatInviteJoinError(410, "invite_invalid", "").contains("失效"))
        assertTrue(HostManageHelpers.formatInviteJoinError(429, "rate_limited", "").contains("频繁"))
        assertTrue(HostManageHelpers.formatInviteJoinError(401, "", "").contains("登录"))
    }

    @Test
    fun acceptTeamInviteRefreshesHostsPreservesJoinedHostNameAcrossSelectHostCleanup() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val joinedHost = HostSummary(
                id = "h_team_9",
                name = "Team Mac",
                status = "online",
                accessRole = "member",
                accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT,
                ownerName = "Alice"
            )
            val flow = MutableStateFlow(MuseDeskUiState(serverUrl = "https://musedesk.cc", authToken = "tok"))
            val selected = mutableListOf<String>()
            val toasts = mutableListOf<String>()
            lateinit var actions: HostManageActions
            actions = HostManageActions(
                scope = scope,
                uiState = flow,
                createPairCodeCall = { _, _ -> ApiCallResult(false, 501) },
                listHostsCall = { _, _ -> ApiCallResult(true, 200, listOf(joinedHost), JSONObject()) },
                deleteHostCall = { _, _, _ -> ApiCallResult(false, 501) },
                saveCachedHosts = {},
                clearHostCache = {},
                setActiveHostId = {},
                onSelectHost = { selected.add(it); actions.cancelPairPolling() },
                onClearActiveHost = {},
                onToast = { toasts.add(it) },
                previewInviteCall = { _, _, tok ->
                    assertEquals("tok_ok_1", tok)
                    ApiCallResult(
                        true,
                        200,
                        TeamInvitePreview(
                            valid = true,
                            status = "active",
                            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT,
                            hostId = "h_team_9",
                            hostName = "Team Mac",
                            ownerName = "Alice"
                        )
                    )
                },
                acceptInviteCall = { _, _, tok ->
                    assertEquals("tok_ok_1", tok)
                    ApiCallResult(true, 200, AcceptInviteResult("h_team_9", "Team Mac"))
                }
            )

            actions.previewTeamInvite("https://musedesk.cc/invite/tok_ok_1?ref=app")
            assertNotNull(actions.manageState.value.invitePreview)
            assertEquals("Team Mac", actions.manageState.value.invitePreview!!.hostName)

            assertTrue(actions.acceptTeamInvite("https://musedesk.cc/invite/tok_ok_1"))
            assertEquals(listOf("h_team_9"), selected)
            assertEquals(1, flow.value.hosts.size)
            assertEquals("Team Mac", actions.manageState.value.joinedHostName)
            assertTrue(toasts.any { it.contains("Team Mac") })

            actions.clearInviteState()
            assertEquals("", actions.manageState.value.joinedHostName)
            assertNull(actions.manageState.value.invitePreview)
        } finally {
            scope.cancel()
        }
    }
}
