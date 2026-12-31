package cc.musedesk.app.state

import cc.musedesk.app.core.DraftPlanItem
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only coordinator for `draft.list` / `draft.create` / `draft.approve` / `draft.reject` (`US-03A43`).
 */
class DraftPlanActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var listJob: Job? = null
    private var createJob: Job? = null
    private var decideJob: Job? = null

    fun cancelAllJobs() {
        listJob?.cancel(); listJob = null
        createJob?.cancel(); createJob = null
        decideJob?.cancel(); decideJob = null
    }

    fun onSettled(type: String) {
        when (type) {
            "draft.list.result" -> { listJob?.cancel(); listJob = null }
            "draft.create.result" -> { createJob?.cancel(); createJob = null }
            "draft.approve.result", "draft.reject.result" -> { decideJob?.cancel(); decideJob = null }
        }
    }

    fun openCenter(selectedWorkspaceId: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val wsId = WorkspaceTaskReducer.normalizeTaskWorkspaceId(selectedWorkspaceId)
        val switched = st.teamCreateState.drafts.workspaceId != wsId
        uiState.update {
            val cur = it.teamCreateState.drafts
            it.copy(
                teamCreateState = it.teamCreateState.copy(
                    drafts = cur.copy(sheetOpen = true, workspaceId = wsId, drafts = if (switched) emptyList() else cur.drafts, error = "")
                )
            )
        }
        return requestList(wsId, uiState.value.teamCreateState.drafts.statusFilter)
    }

    fun closeCenter() {
        cancelAllJobs()
        uiState.update {
            it.copy(
                teamCreateState = it.teamCreateState.copy(
                    drafts = it.teamCreateState.drafts.copy(sheetOpen = false, loading = false, creating = false, busyDraftId = "", busyAction = "")
                )
            )
        }
    }

    fun changeStatusFilter(status: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val clean = status.trim().lowercase()
        val wsId = st.teamCreateState.drafts.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(drafts = it.teamCreateState.drafts.copy(statusFilter = clean, error = "")))
        }
        return requestList(wsId, clean)
    }

    fun refresh(): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val cur = st.teamCreateState.drafts
        val wsId = cur.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        return requestList(wsId, cur.statusFilter)
    }

    fun createAgentDraft(title: String, summary: String, agentName: String, agentRole: String, engine: String = "", kickoffPrompt: String = ""): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.teamCreateState.drafts.creating) return false
        val wsId = st.teamCreateState.drafts.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        val body = DraftPlanReducer.buildCreateAgentDraftBody(wsId, title, summary, agentName, agentRole, engine, kickoffPrompt)
        if (body == null) { setError("请填写草案标题、建议员工名称与岗位角色"); return false }
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法创建草案计划"); return false }
        createJob?.cancel()
        uiState.update { it.copy(teamCreateState = it.teamCreateState.copy(drafts = it.teamCreateState.drafts.copy(creating = true, error = ""))) }
        if (!sendWs("draft.create", "", "", body)) { setError("主机未连接，创建请求未发出"); return false }
        createJob = scope.launch { delay(10_000L); uiState.update { DraftPlanReducer.applyTimeout(it, "create") } }
        return true
    }

    fun approveDraft(draft: DraftPlanItem, ownerNote: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.teamCreateState.drafts.busyDraftId.isNotBlank()) return false
        val body = DraftPlanReducer.buildApproveBody(draft, ownerNote)
        if (body == null) { setError("草案状态不可审批或缺少安全校验哈希"); return false }
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法批准草案"); return false }
        decideJob?.cancel()
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(drafts = it.teamCreateState.drafts.copy(busyDraftId = draft.id, busyAction = "approve", error = "")))
        }
        if (!sendWs("draft.approve", "", "", body)) { setError("主机未连接，批准请求未发出"); return false }
        decideJob = scope.launch { delay(15_000L); uiState.update { DraftPlanReducer.applyTimeout(it, "approve") } }
        return true
    }

    fun rejectDraft(draft: DraftPlanItem, ownerNote: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.teamCreateState.drafts.busyDraftId.isNotBlank()) return false
        val body = DraftPlanReducer.buildRejectBody(draft, ownerNote) ?: return false
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法驳回草案"); return false }
        decideJob?.cancel()
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(drafts = it.teamCreateState.drafts.copy(busyDraftId = draft.id, busyAction = "reject", error = "")))
        }
        if (!sendWs("draft.reject", "", "", body)) { setError("主机未连接，驳回请求未发出"); return false }
        decideJob = scope.launch { delay(10_000L); uiState.update { DraftPlanReducer.applyTimeout(it, "reject") } }
        return true
    }

    private fun requestList(wsId: String, statusFilter: String): Boolean {
        val st = uiState.value
        listJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法加载草案计划"); return false }
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(drafts = it.teamCreateState.drafts.copy(workspaceId = wsId, loading = true, error = "")))
        }
        if (!sendWs("draft.list", "", "", DraftPlanReducer.buildListBody(wsId, statusFilter))) { setError("主机未连接，草案请求未发出"); return false }
        listJob = scope.launch { delay(10_000L); uiState.update { DraftPlanReducer.applyTimeout(it, "list") } }
        return true
    }

    private fun setError(msg: String) {
        uiState.update {
            it.copy(
                teamCreateState = it.teamCreateState.copy(
                    drafts = it.teamCreateState.drafts.copy(loading = false, creating = false, busyDraftId = "", busyAction = "", error = msg)
                ),
                toastMessage = msg
            )
        }
    }
}
