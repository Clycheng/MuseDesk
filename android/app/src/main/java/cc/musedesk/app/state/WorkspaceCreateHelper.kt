package cc.musedesk.app.state

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WorkspaceSummary
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for `US-03W1` one-step workspace creation
 * and real-time `workspaces.updated` synchronization on Android.
 */
object WorkspaceCreateHelper {

    fun buildCreateWorkspaceBody(requestId: String, name: String): JSONObject = JSONObject()
        .put("requestId", requestId.trim())
        .put("name", name.trim())

    fun mergeWorkspace(list: List<WorkspaceSummary>, incoming: WorkspaceSummary): List<WorkspaceSummary> {
        val idx = list.indexOfFirst { it.id == incoming.id }
        if (idx >= 0) {
            return list.toMutableList().apply { this[idx] = incoming }
        }
        return list + incoming
    }

    fun reduceWorkspacesUpdated(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val incoming = ProtocolParser.parseWorkspaces(body.optJSONArray("workspaces"))
        val nextSelected = if (
            state.selectedWorkspaceId != "all" &&
            state.selectedWorkspaceId != ProtocolParser.GENERAL_WORKSPACE_ID &&
            incoming.none { it.id == state.selectedWorkspaceId }
        ) {
            "all"
        } else {
            state.selectedWorkspaceId
        }
        return EnvelopeReduction(
            state.copy(
                workspaces = incoming,
                selectedWorkspaceId = nextSelected
            )
        )
    }

    fun reduceWorkspaceCreateResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val reqId = body.optString("requestId", "").trim()
        val pendingReqId = state.pendingWorkspaceCreateReqId.trim()
        val matchesPending = pendingReqId.isNotEmpty() && (reqId.isEmpty() || reqId == pendingReqId)
        val ok = body.optBoolean("ok", false)
        if (!ok) {
            if (!matchesPending && reqId.isNotEmpty()) {
                return EnvelopeReduction(state)
            }
            val err = body.optString("error", "").trim().ifBlank { "创建空间失败，请稍后重试" }
            return EnvelopeReduction(
                state.copy(
                    workspaceCreating = false,
                    workspaceCreateError = err,
                    pendingWorkspaceCreateReqId = if (matchesPending) "" else state.pendingWorkspaceCreateReqId,
                    toastMessage = err
                )
            )
        }
        val created = ProtocolParser.parseWorkspaceSummary(body.optJSONObject("workspace"))
            ?: return EnvelopeReduction(
                state.copy(
                    workspaceCreating = false,
                    workspaceCreateError = "创建空间返回数据异常",
                    pendingWorkspaceCreateReqId = if (matchesPending) "" else state.pendingWorkspaceCreateReqId
                )
            )
        val merged = mergeWorkspace(state.workspaces, created)
        val shouldSwitch = matchesPending && state.pendingWorkspaceCreateSwitchActive
        val nextSelected = if (shouldSwitch) created.id else state.selectedWorkspaceId
        val settledReqId = reqId.ifBlank { pendingReqId }.ifBlank { "ws_created_${created.id}" }
        return EnvelopeReduction(
            state.copy(
                workspaces = merged,
                selectedWorkspaceId = nextSelected,
                workspaceCreating = if (matchesPending) false else state.workspaceCreating,
                workspaceCreateError = if (matchesPending) "" else state.workspaceCreateError,
                pendingWorkspaceCreateReqId = if (matchesPending) "" else state.pendingWorkspaceCreateReqId,
                lastCreatedWorkspaceId = if (matchesPending) created.id else state.lastCreatedWorkspaceId,
                lastCreatedWorkspaceReqId = if (matchesPending) settledReqId else state.lastCreatedWorkspaceReqId,
                toastMessage = if (matchesPending) "已创建空间「${created.name}」" else state.toastMessage
            )
        )
    }

    fun applyWorkspaceCreateTimeout(state: MuseDeskUiState, requestId: String): MuseDeskUiState {
        if (!state.workspaceCreating || state.pendingWorkspaceCreateReqId != requestId) return state
        return state.copy(
            workspaceCreating = false,
            workspaceCreateError = "创建空间超时，请检查主机连接后重试",
            pendingWorkspaceCreateReqId = ""
        )
    }

    fun clearPendingOnDisconnect(state: MuseDeskUiState): MuseDeskUiState {
        if (!state.workspaceCreating && state.pendingWorkspaceCreateReqId.isBlank()) return state
        return state.copy(
            workspaceCreating = false,
            workspaceCreateError = "主机连接已断开，请重连后重试",
            pendingWorkspaceCreateReqId = ""
        )
    }

    fun resolveInviteScopeAutoSelect(
        handledReqId: String,
        settledReqId: String,
        createdWorkspaceId: String
    ): String? {
        val settled = settledReqId.trim()
        val wsId = createdWorkspaceId.trim()
        if (settled.isEmpty() || wsId.isEmpty() || settled == handledReqId.trim()) return null
        return wsId
    }
}
