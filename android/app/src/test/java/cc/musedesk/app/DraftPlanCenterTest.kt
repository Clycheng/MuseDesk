package cc.musedesk.app

import cc.musedesk.app.core.DRAFT_MAX_OWNER_NOTE_CHARS
import cc.musedesk.app.core.DraftPlanItem
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatDraftStatusLabel
import cc.musedesk.app.core.parseDraftPayloadSummary
import cc.musedesk.app.state.DraftPlanActions
import cc.musedesk.app.state.DraftPlanReducer
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.TeamCreateHelper
import cc.musedesk.app.state.WorkspaceFilesReducer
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

class DraftPlanCenterTest {

    @Test
    fun buildersEnforceNonEmptyActionVerbatimPayloadHashAnd500CharNoteCap() {
        assertEquals("待审批", formatDraftStatusLabel("pending"))
        assertNull(DraftPlanReducer.buildCreateAgentDraftBody("ws_a", "", "sum", "小墨", "PM"))
        assertNull(DraftPlanReducer.buildCreateAgentDraftBody("ws_a", "标题", "sum", "", "PM"))
        assertNull(DraftPlanReducer.buildCreateAgentDraftBody("ws_a", "标题", "sum", "小墨", ""))

        val createBody = DraftPlanReducer.buildCreateAgentDraftBody("all", "扩编文案", "新增 1 名文案", "小文", "增长文案", "CLAUDE", "先出首稿")!!
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, createBody.getString("workspaceId"))
        val payload = createBody.getJSONObject("payload")
        assertEquals("", payload.getString("workspacePath"))
        val agentsArr = payload.getJSONArray("createAgents")
        assertEquals(1, agentsArr.length())
        assertEquals("小文", agentsArr.getJSONObject(0).getString("name"))
        assertEquals("claude", agentsArr.getJSONObject(0).getString("engine"))

        val pendingDraft = DraftPlanItem(
            id = "draft_1", workspaceId = "ws_alpha", title = "提案",
            payloadJson = """{"summary":"扩编","createAgents":[{"name":"小文"}]}""",
            payloadHash = "a1b2c3d4e5f67890serverhash", status = "pending"
        )
        val longNote = "评".repeat(DRAFT_MAX_OWNER_NOTE_CHARS + 120)
        val approveBody = DraftPlanReducer.buildApproveBody(pendingDraft, longNote)!!
        // Critical security invariant: payloadHash MUST be forwarded verbatim from server
        assertEquals("a1b2c3d4e5f67890serverhash", approveBody.getString("payloadHash"))
        assertEquals(DRAFT_MAX_OWNER_NOTE_CHARS, approveBody.getString("ownerNote").length)

        // Non-pending or missing hash cannot be approved
        assertNull(DraftPlanReducer.buildApproveBody(pendingDraft.copy(status = "approved"), "ok"))
        assertNull(DraftPlanReducer.buildApproveBody(pendingDraft.copy(payloadHash = ""), "ok"))

        val parsedSummary = parseDraftPayloadSummary(pendingDraft.payloadJson)
        assertEquals("扩编", parsedSummary.summary)
        assertTrue(parsedSummary.actionLines.any { it.contains("新增员工 ×1") })
        assertTrue(parseDraftPayloadSummary("not-json").actionLines.isEmpty())
    }

    @Test
    fun ownerLifecycleApproveRejectAndCrossWorkspacePushIsolation() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sent = mutableListOf<Pair<String, JSONObject>>()
            val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, selectedWorkspaceId = "ws_alpha"))
            val actions = DraftPlanActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)

            assertTrue(actions.openCenter("ws_alpha"))
            assertEquals("draft.list", sent.last().first)
            val listBody = JSONObject().put("ok", true).put("workspaceId", "ws_alpha").put(
                "drafts",
                JSONArray().put(
                    JSONObject().put("id", "d1").put("workspaceId", "ws_alpha").put("title", "草案一")
                        .put("payloadHash", "hash_d1_server").put("status", "pending").put("createdAt", 100L)
                )
            )
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "draft.list.result", listBody)!!.state
            assertEquals(1, flow.value.teamCreateState.drafts.drafts.size)

            // Create draft -> lastCreatedSeq increments monotonically
            assertTrue(actions.createAgentDraft("草案二", "补齐测试", "小测", "QA", "codex", ""))
            assertEquals("draft.create", sent.last().first)
            val createResp = JSONObject().put("ok", true).put(
                "draft",
                JSONObject().put("id", "d2").put("workspaceId", "ws_alpha").put("title", "草案二")
                    .put("payloadHash", "hash_d2_server").put("status", "pending").put("createdAt", 200L)
            )
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "draft.create.result", createResp)!!.state
            assertEquals(1L, flow.value.teamCreateState.drafts.lastCreatedSeq)
            assertEquals("d2", flow.value.teamCreateState.drafts.drafts.first().id)

            // Real-time draft.created from OTHER workspace MUST BE REJECTED
            val foreignPush = JSONObject().put(
                "draft",
                JSONObject().put("id", "d_leak").put("workspaceId", "ws_beta").put("title", "越权草案")
                    .put("payloadHash", "hash_beta").put("status", "pending").put("createdAt", 999L)
            )
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "draft.created", foreignPush)!!.state
            assertFalse(flow.value.teamCreateState.drafts.drafts.any { it.id == "d_leak" })

            // Approve d1 -> triggers needsHostSync=true and forwards verbatim payloadHash
            val d1 = flow.value.teamCreateState.drafts.drafts.first { it.id == "d1" }
            assertTrue(actions.approveDraft(d1, "准予落地"))
            assertEquals("draft.approve", sent.last().first)
            assertEquals("hash_d1_server", sent.last().second.getString("payloadHash"))
            val approveRed = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "draft.approve.result",
                JSONObject().put("ok", true).put("result", JSONObject().put("draftId", "d1"))
            )!!
            assertTrue(approveRed.needsHostSync)
            flow.value = approveRed.state
            assertEquals("approved", flow.value.teamCreateState.drafts.drafts.first { it.id == "d1" }.status)
            assertTrue(WorkspaceFilesReducer.isFilesEnvelope("draft.approve.result"))

            // Reject d2
            val d2 = flow.value.teamCreateState.drafts.drafts.first { it.id == "d2" }
            assertTrue(actions.rejectDraft(d2, "暂不需要"))
            assertEquals("draft.reject", sent.last().first)
            flow.value = DraftPlanReducer.reduceDraftEnvelope(
                flow.value, "draft.reject.result", JSONObject().put("ok", true).put("draftId", "d2")
            ).state
            assertEquals("rejected", flow.value.teamCreateState.drafts.drafts.first { it.id == "d2" }.status)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun ownerOnlyFourLayerGuardBlocksSharedAndIsolatedNonOwners() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sample = DraftPlanItem(id = "d1", workspaceId = "__general__", title = "草案", payloadHash = "h1", status = "pending")
            listOf("shared_scope", "isolated_tenant").forEach { mode ->
                val sent = mutableListOf<String>()
                val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = mode))
                assertTrue(flow.value.isNonOwner)
                val actions = DraftPlanActions(scope, { t, _, _, _ -> sent.add(t); true }, flow)
                assertFalse(actions.openCenter("ws_alpha"))
                assertFalse(actions.changeStatusFilter("pending"))
                assertFalse(actions.refresh())
                assertFalse(actions.createAgentDraft("越权", "s", "a", "r"))
                assertFalse(actions.approveDraft(sample, "ok"))
                assertFalse(actions.rejectDraft(sample, "no"))
                assertTrue(sent.isEmpty())

                val push = JSONObject().put(
                    "draft",
                    JSONObject().put("id", "d_no").put("workspaceId", "__general__").put("title", "越权").put("payloadHash", "h")
                )
                val r = DraftPlanReducer.reduceDraftEnvelope(flow.value, "draft.created", push)
                assertTrue(r.state.teamCreateState.drafts.drafts.isEmpty())
            }
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun timeoutAndDisconnectCleanTransientDraftState() {
        val busyState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            teamCreateState = TeamCreateHelper.clearPendingOnDisconnect(MuseDeskUiState()).copy(
                drafts = cc.musedesk.app.core.DraftPlanUiState(sheetOpen = true, workspaceId = "ws_a", loading = true, creating = true, busyDraftId = "d1", busyAction = "approve")
            )
        )
        val timedOut = DraftPlanReducer.applyTimeout(busyState, "approve")
        assertEquals("", timedOut.teamCreateState.drafts.busyDraftId)
        assertTrue(timedOut.teamCreateState.drafts.error.contains("超时"))

        val cleared = TeamCreateHelper.clearPendingOnDisconnect(busyState)
        assertFalse(cleared.drafts.loading)
        assertFalse(cleared.drafts.creating)
        assertEquals("", cleared.drafts.busyDraftId)
        assertTrue(cleared.drafts.error.contains("断开"))
    }
}
