package cc.musedesk.app.state

import cc.musedesk.app.core.DRAFT_MAX_OWNER_NOTE_CHARS
import cc.musedesk.app.core.DraftPlanItem
import cc.musedesk.app.core.DraftPlanUiState
import cc.musedesk.app.core.parseDraftPlanItem
import cc.musedesk.app.core.parseDraftPlanList
import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for Owner-only `draft.*` (`US-03A43`).
 * Layer-4 guard: `!state.isNonOwner` (blocks both `shared_scope` and `isolated_tenant`).
 * Security invariant: `buildApproveBody` NEVER recomputes `payloadHash`, forwarding server `draft.payloadHash` verbatim.
 */
object DraftPlanReducer {

    fun isDraftEnvelope(type: String): Boolean =
        type == "draft.list.result" || type == "draft.create.result" || type == "draft.approve.result" ||
            type == "draft.reject.result" || type == "draft.created" || type == "draft.updated"

    fun buildListBody(workspaceId: String, statusFilter: String = "", limit: Int = 50): JSONObject = JSONObject()
        .put("workspaceId", WorkspaceTaskReducer.normalizeTaskWorkspaceId(workspaceId))
        .put("status", statusFilter.trim().lowercase())
        .put("limit", limit.coerceIn(1, 100))

    fun buildCreateAgentDraftBody(
        workspaceId: String, title: String, summary: String,
        agentName: String, agentRole: String, engine: String = "", kickoffPrompt: String = ""
    ): JSONObject? {
        val cleanTitle = title.trim().take(120)
        val cleanName = agentName.trim().take(40)
        val cleanRole = agentRole.trim().take(40)
        if (cleanTitle.isEmpty() || cleanName.isEmpty() || cleanRole.isEmpty()) return null
        val wsId = WorkspaceTaskReducer.normalizeTaskWorkspaceId(workspaceId)
        val agentObj = JSONObject().put("name", cleanName).put("role", cleanRole).put("engine", engine.trim().lowercase())
        val payload = JSONObject()
            .put("workspaceId", wsId).put("workspacePath", "").put("title", cleanTitle)
            .put("summary", summary.trim().take(400).ifEmpty { cleanTitle })
            .put("createAgents", JSONArray().put(agentObj))
        return JSONObject().put("workspaceId", wsId).put("title", cleanTitle)
            .put("kickoffPrompt", kickoffPrompt.trim().take(600)).put("payload", payload)
    }

    fun buildApproveBody(draft: DraftPlanItem, ownerNote: String): JSONObject? {
        val cleanId = draft.id.trim()
        val verbatimHash = draft.payloadHash.trim()
        if (!draft.isPending || cleanId.isEmpty() || verbatimHash.isEmpty()) return null
        return JSONObject()
            .put("draftId", cleanId)
            .put("workspaceId", WorkspaceTaskReducer.normalizeTaskWorkspaceId(draft.workspaceId))
            .put("payloadHash", verbatimHash)
            .put("ownerNote", ownerNote.trim().take(DRAFT_MAX_OWNER_NOTE_CHARS))
    }

    fun buildRejectBody(draft: DraftPlanItem, ownerNote: String): JSONObject? {
        val cleanId = draft.id.trim()
        if (!draft.isPending || cleanId.isEmpty()) return null
        return JSONObject()
            .put("draftId", cleanId)
            .put("workspaceId", WorkspaceTaskReducer.normalizeTaskWorkspaceId(draft.workspaceId))
            .put("ownerNote", ownerNote.trim().take(DRAFT_MAX_OWNER_NOTE_CHARS))
    }

    fun reduceDraftEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "draft.list.result" -> reduceListResult(state, body)
            "draft.create.result" -> reduceCreateResult(state, body)
            "draft.approve.result" -> reduceDecisionResult(state, body, isApprove = true)
            "draft.reject.result" -> reduceDecisionResult(state, body, isApprove = false)
            "draft.created", "draft.updated" -> reduceLiveDraftPush(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceListResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.drafts
        val respWs = body.optString("workspaceId", "").trim()
        if (cur.workspaceId.isNotBlank() && respWs.isNotBlank() && respWs != cur.workspaceId) return EnvelopeReduction(state)
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "拉取草案计划失败，请重试" }
            return EnvelopeReduction(state.copy(teamCreateState = state.teamCreateState.copy(drafts = cur.copy(loading = false, error = err)), toastMessage = err))
        }
        val items = parseDraftPlanList(body.optJSONArray("drafts"))
        val resolvedWs = respWs.ifBlank { cur.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(state.selectedWorkspaceId) } }
        return EnvelopeReduction(state.copy(teamCreateState = state.teamCreateState.copy(drafts = cur.copy(workspaceId = resolvedWs, loading = false, drafts = items, error = ""))))
    }

    private fun reduceCreateResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.drafts
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "创建草案计划失败，请重试" }
            return EnvelopeReduction(state.copy(teamCreateState = state.teamCreateState.copy(drafts = cur.copy(creating = false, error = err)), toastMessage = err))
        }
        val created = parseDraftPlanItem(body.optJSONObject("draft"))
        val merged = if (created != null && (cur.workspaceId.isBlank() || created.workspaceId == cur.workspaceId)) {
            mergeDraftIntoList(cur.drafts, created, cur.statusFilter)
        } else cur.drafts
        val toast = created?.let { "已创建草案「${it.title}」" } ?: "草案计划已创建"
        return EnvelopeReduction(
            state.copy(
                teamCreateState = state.teamCreateState.copy(
                    drafts = cur.copy(creating = false, drafts = merged, error = "", lastCreatedSeq = cur.lastCreatedSeq + 1L)
                ),
                toastMessage = toast
            )
        )
    }

    private fun reduceDecisionResult(state: MuseDeskUiState, body: JSONObject, isApprove: Boolean): EnvelopeReduction {
        val cur = state.teamCreateState.drafts
        if (!body.optBoolean("ok", false)) {
            val fallback = if (isApprove) "批准草案失败，请核对草案状态后重试" else "驳回草案失败，请重试"
            val err = body.optString("error", "").trim().ifBlank { fallback }
            return EnvelopeReduction(
                state.copy(teamCreateState = state.teamCreateState.copy(drafts = cur.copy(busyDraftId = "", busyAction = "", error = err)), toastMessage = err)
            )
        }
        val targetStatus = if (isApprove) "approved" else "rejected"
        val targetId = if (isApprove) {
            body.optJSONObject("result")?.optString("draftId", "")?.trim().orEmpty().ifBlank { cur.busyDraftId }
        } else {
            body.optString("draftId", "").trim().ifBlank { cur.busyDraftId }
        }
        val updatedList = if (targetId.isNotEmpty()) {
            cur.drafts.mapNotNull { item ->
                if (item.id != targetId) item
                else if (cur.statusFilter.isNotBlank() && cur.statusFilter != targetStatus) null
                else item.copy(status = targetStatus)
            }
        } else cur.drafts
        return EnvelopeReduction(
            state.copy(
                teamCreateState = state.teamCreateState.copy(drafts = cur.copy(busyDraftId = "", busyAction = "", drafts = updatedList, error = "")),
                toastMessage = if (isApprove) "已批准草案并落地生效" else "已驳回该草案计划"
            ),
            needsHostSync = isApprove
        )
    }

    private fun reduceLiveDraftPush(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.drafts
        if (!cur.sheetOpen && cur.drafts.isEmpty()) return EnvelopeReduction(state)
        val draft = parseDraftPlanItem(body.optJSONObject("draft")) ?: return EnvelopeReduction(state)
        val activeWs = cur.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(state.selectedWorkspaceId) }
        if (draft.workspaceId != activeWs) return EnvelopeReduction(state)
        val merged = mergeDraftIntoList(cur.drafts, draft, cur.statusFilter)
        return EnvelopeReduction(state.copy(teamCreateState = state.teamCreateState.copy(drafts = cur.copy(drafts = merged))))
    }

    private fun mergeDraftIntoList(existing: List<DraftPlanItem>, item: DraftPlanItem, statusFilter: String): List<DraftPlanItem> {
        val without = existing.filterNot { it.id == item.id }
        val clean = statusFilter.trim().lowercase()
        val next = if (clean.isNotEmpty() && item.status != clean) without else without + item
        return next.sortedByDescending { it.createdAt }
    }

    fun applyTimeout(state: MuseDeskUiState, kind: String): MuseDeskUiState {
        val cur = state.teamCreateState.drafts
        val active = when (kind) {
            "list" -> cur.loading
            "create" -> cur.creating
            else -> cur.busyDraftId.isNotBlank()
        }
        if (!active) return state
        val msg = when (kind) {
            "create" -> "创建草案超时，请检查主机连接后重试"
            "approve" -> "审批落地超时，请刷新草案列表确认状态"
            "reject" -> "驳回草案超时，请稍后重试"
            else -> "加载草案列表超时，请检查主机连接后重试"
        }
        return state.copy(
            teamCreateState = state.teamCreateState.copy(
                drafts = cur.copy(
                    loading = if (kind == "list") false else cur.loading,
                    creating = if (kind == "create") false else cur.creating,
                    busyDraftId = if (kind == "approve" || kind == "reject") "" else cur.busyDraftId,
                    busyAction = if (kind == "approve" || kind == "reject") "" else cur.busyAction,
                    error = msg
                )
            ),
            toastMessage = msg
        )
    }

    fun clearOnDisconnect(cur: DraftPlanUiState): DraftPlanUiState {
        if (!cur.loading && !cur.creating && cur.busyDraftId.isBlank()) return cur
        return cur.copy(loading = false, creating = false, busyDraftId = "", busyAction = "", error = "主机连接已断开，请重连后刷新")
    }
}
