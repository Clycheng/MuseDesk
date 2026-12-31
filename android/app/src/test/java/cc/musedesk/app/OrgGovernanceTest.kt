package cc.musedesk.app

import cc.musedesk.app.core.OrgGovernanceUiState
import cc.musedesk.app.core.OrgRelayWhitelistRuleModel
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatOrgGovernanceEntryTrailing
import cc.musedesk.app.state.MediaAndStepsActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.OrgGovernanceActions
import cc.musedesk.app.state.OrgGovernanceReducer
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

class OrgGovernanceTest {

    private fun ownerState(
        wsId: String = "ws-alpha",
        gov: OrgGovernanceUiState = OrgGovernanceUiState(sheetOpen = true, workspaceId = wsId)
    ): MuseDeskUiState = MuseDeskUiState(
        accessRole = "owner",
        wsState = WsConnState.CONNECTED,
        selectedWorkspaceId = wsId,
        threads = listOf(
            ThreadSummary(id = "grp-1", name = "产品群", type = "group", workspaceId = wsId),
            ThreadSummary(id = "grp-2", name = "研发群", type = "group", workspaceId = wsId),
            ThreadSummary(id = "grp-beta", name = "外空间群", type = "group", workspaceId = "ws-beta")
        ),
        teamCreateState = TeamCreateUiState(orgGov = gov)
    )

    private fun nonOwnerState(mode: String): MuseDeskUiState =
        ownerState().copy(accessRole = "member", accessMode = mode)

    @Test
    fun layer4AndLayer2GuardsBlockSharedAndIsolatedNonOwners() {
        val events = listOf(
            "factpack.result" to JSONObject().put("ok", true).put("requestId", "fp_1").put("factPack", JSONObject().put("workspaceId", "ws-alpha")),
            "org.whitelist.list.result" to JSONObject().put("ok", true).put("workspaceId", "ws-alpha").put("rules", JSONArray()),
            "org.whitelist.updated" to JSONObject().put("workspaceId", "ws-alpha").put("rules", JSONArray()),
            "org.whitelist.set.result" to JSONObject().put("ok", true)
        )
        for (mode in listOf(TEAM_ACCESS_MODE_SHARED_SCOPE, TEAM_ACCESS_MODE_ISOLATED_TENANT)) {
            val base = nonOwnerState(mode)
            for ((type, body) in events) {
                val res = SearchAndSchedulesHelper.reduceAuxEnvelope(base, type, body)
                assertNotNull(res)
                assertEquals(base, res!!.state)
            }
            val flow = MutableStateFlow(base)
            var sent = 0
            val actions = OrgGovernanceActions(CoroutineScope(SupervisorJob() + Dispatchers.Unconfined), { _, _, _, _ -> sent++; true }, flow)
            assertFalse(actions.openCenter("ws-alpha"))
            assertFalse(actions.refreshFactPack())
            assertFalse(actions.refreshWhitelist())
            assertFalse(actions.addWhitelistRule("grp-1", "grp-2"))
            assertFalse(actions.removeWhitelistRule("grp-1", "grp-2"))
            assertEquals(0, sent)
        }
    }

    @Test
    fun factPackResultEnforcesRequestIdAndWorkspaceDualGate() {
        val base = ownerState(gov = OrgGovernanceUiState(sheetOpen = true, workspaceId = "ws-alpha", factLoading = true, activeFactRequestId = "fp_cur"))
        val staleReq = JSONObject().put("ok", true).put("requestId", "fp_old").put("factPack", JSONObject().put("workspaceId", "ws-alpha"))
        assertEquals(base, OrgGovernanceReducer.reduceOrgGovEnvelope(base, "factpack.result", staleReq).state)

        val crossWs = JSONObject().put("ok", true).put("requestId", "fp_cur").put("factPack", JSONObject().put("workspaceId", "ws-beta"))
        assertEquals(base, OrgGovernanceReducer.reduceOrgGovEnvelope(base, "factpack.result", crossWs).state)

        val valid = JSONObject()
            .put("ok", true)
            .put("requestId", "fp_cur")
            .put(
                "factPack",
                JSONObject()
                    .put("workspaceId", "ws-alpha")
                    .put("generatedAt", 12345L)
                    .put("summary", JSONObject().put("totalTasks", 4).put("blockedTasks", 1).put("pendingDrafts", 2).put("totalEvals", 3).put("stalledThreads", 1))
                    .put("tasks", JSONArray().put(JSONObject().put("refId", "task:t1").put("id", "t1").put("threadId", "grp-1").put("title", "任务1").put("status", "blocked").put("qaBounces", 2)))
                    .put("drafts", JSONArray().put(JSONObject().put("refId", "draft:d1").put("id", "d1").put("title", "草案1").put("status", "pending")))
                    .put("evals", JSONArray().put(JSONObject().put("refId", "eval:e1").put("id", "e1").put("topic", "评估1").put("status", "completed").put("roundCount", 2)))
                    .put("threadRuns", JSONArray().put(JSONObject().put("refId", "thread_run:grp-1").put("threadId", "grp-1").put("status", "stalled").put("noProgressTurns", 3)))
            )
        val after = OrgGovernanceReducer.reduceOrgGovEnvelope(base, "factpack.result", valid).state.teamCreateState.orgGov
        assertFalse(after.factLoading)
        assertEquals("", after.activeFactRequestId)
        assertEquals(4, after.factPack?.summary?.totalTasks)
        assertEquals(1, after.factPack?.tasks?.size)
        assertEquals("1 卡顿 ›", formatOrgGovernanceEntryTrailing(after))
    }

    @Test
    fun whitelistDualEventSetConvergenceAndCrossSpaceIsolation() {
        val base = ownerState(gov = OrgGovernanceUiState(sheetOpen = true, workspaceId = "ws-alpha", whitelistSaving = true))
        val crossUpdated = JSONObject().put("workspaceId", "ws-beta").put(
            "rules",
            JSONArray().put(JSONObject().put("workspaceId", "ws-beta").put("sourceThreadId", "a").put("targetThreadId", "b"))
        )
        assertEquals(base, OrgGovernanceReducer.reduceOrgGovEnvelope(base, "org.whitelist.updated", crossUpdated).state)

        val sameUpdated = JSONObject().put("workspaceId", "ws-alpha").put(
            "rules",
            JSONArray().put(JSONObject().put("workspaceId", "ws-alpha").put("sourceThreadId", "grp-1").put("targetThreadId", "grp-2").put("createdAt", 100L))
        )
        val afterPush = OrgGovernanceReducer.reduceOrgGovEnvelope(base, "org.whitelist.updated", sameUpdated).state
        assertEquals(1, afterPush.teamCreateState.orgGov.rules.size)
        assertTrue(afterPush.teamCreateState.orgGov.whitelistSaving)

        val afterResult = OrgGovernanceReducer.reduceOrgGovEnvelope(afterPush, "org.whitelist.set.result", JSONObject().put("ok", true)).state
        assertFalse(afterResult.teamCreateState.orgGov.whitelistSaving)
        assertEquals("白名单规则已更新", afterResult.toastMessage)
    }

    @Test
    fun selfLoopCrossWorkspaceAndDuplicateEdgeBlocked() {
        assertNull(OrgGovernanceReducer.buildWhitelistSetBody("ws-alpha", "grp-1", "grp-1", true))
        assertNull(OrgGovernanceReducer.buildWhitelistSetBody("ws-alpha", "grp-1", "grp-beta", true, setOf("grp-1", "grp-2")))
        val okBody = OrgGovernanceReducer.buildWhitelistSetBody("all", "grp-1", "grp-2", true, setOf("grp-1", "grp-2"))
        assertNotNull(okBody)
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, okBody!!.getString("workspaceId"))

        val flow = MutableStateFlow(
            ownerState(
                gov = OrgGovernanceUiState(
                    sheetOpen = true,
                    workspaceId = "ws-alpha",
                    rules = listOf(OrgRelayWhitelistRuleModel("ws-alpha", "grp-1", "grp-2", 10L))
                )
            )
        )
        var sent = 0
        val actions = OrgGovernanceActions(CoroutineScope(SupervisorJob() + Dispatchers.Unconfined), { _, _, _, _ -> sent++; true }, flow)
        assertFalse(actions.addWhitelistRule("grp-1", "grp-1"))
        assertFalse(actions.addWhitelistRule("grp-1", "grp-2"))
        assertFalse(actions.addWhitelistRule("grp-1", "grp-beta"))
        assertEquals(0, sent)
    }

    @Test
    fun filesEnvelopeRoutingCoversAllFourEventsAndDisconnectCleanup() {
        val types = listOf("factpack.result", "org.whitelist.list.result", "org.whitelist.updated", "org.whitelist.set.result")
        for (t in types) {
            assertTrue("isOrgGovEnvelope missing $t", OrgGovernanceReducer.isOrgGovEnvelope(t))
            assertTrue("WorkspaceFilesReducer.isFilesEnvelope missing $t", WorkspaceFilesReducer.isFilesEnvelope(t))
        }
        val flow = MutableStateFlow(ownerState())
        val sent = mutableListOf<String>()
        val media = MediaAndStepsActions(CoroutineScope(SupervisorJob() + Dispatchers.Unconfined), { type, _, _, _ -> sent.add(type); true }, flow)
        assertTrue(media.orgGov.openCenter("ws-alpha"))
        assertEquals(listOf("factpack.get", "org.whitelist.list"), sent)
        val reqId = flow.value.teamCreateState.orgGov.activeFactRequestId
        flow.value = OrgGovernanceReducer.reduceOrgGovEnvelope(
            flow.value,
            "factpack.result",
            JSONObject().put("ok", true).put("requestId", reqId).put("factPack", JSONObject().put("workspaceId", "ws-alpha"))
        ).state
        media.onSettled("factpack.result")
        flow.value = OrgGovernanceReducer.reduceOrgGovEnvelope(
            flow.value,
            "org.whitelist.list.result",
            JSONObject().put("ok", true).put("workspaceId", "ws-alpha").put("rules", JSONArray())
        ).state
        media.onSettled("org.whitelist.list.result")
        media.onSettled("org.whitelist.set.result")
        media.cancelAllJobs()

        val busy = ownerState(gov = OrgGovernanceUiState(sheetOpen = true, workspaceId = "ws-alpha", factLoading = true, activeFactRequestId = "fp_x", whitelistLoading = true, whitelistSaving = true))
        val cleared = TeamCreateHelper.clearPendingOnDisconnect(busy).orgGov
        assertFalse(cleared.factLoading)
        assertFalse(cleared.whitelistLoading)
        assertFalse(cleared.whitelistSaving)
        assertEquals("", cleared.activeFactRequestId)
    }
}
