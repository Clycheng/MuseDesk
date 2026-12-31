package cc.musedesk.app.state

import cc.musedesk.app.core.EvalCenterUiState
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only coordinator for `eval.list` / `eval.get` / `eval.start` (`US-03A44`).
 * Uses a 15s acceptance timeout for `eval.start`; cancels immediately on `eval.started`.
 */
class EvalCenterActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var listJob: Job? = null
    private var detailJob: Job? = null
    private var startJob: Job? = null

    private fun updateEvals(toast: String? = null, block: (EvalCenterUiState) -> EvalCenterUiState) {
        uiState.update { st ->
            st.copy(
                teamCreateState = st.teamCreateState.copy(evals = block(st.teamCreateState.evals)),
                toastMessage = toast ?: st.toastMessage
            )
        }
    }

    fun cancelAllJobs() {
        listJob?.cancel(); listJob = null
        detailJob?.cancel(); detailJob = null
        startJob?.cancel(); startJob = null
    }

    fun onSettled(type: String) {
        when (type) {
            "eval.list.result" -> { listJob?.cancel(); listJob = null }
            "eval.get.result" -> { detailJob?.cancel(); detailJob = null }
            "eval.started", "eval.start.result" -> { startJob?.cancel(); startJob = null }
            "eval.completed" -> {
                startJob?.cancel(); startJob = null
                if (!uiState.value.teamCreateState.evals.detailLoading) { detailJob?.cancel(); detailJob = null }
            }
        }
    }

    fun openCenter(selectedWorkspaceId: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val wsId = WorkspaceTaskReducer.normalizeTaskWorkspaceId(selectedWorkspaceId)
        val switched = st.teamCreateState.evals.workspaceId != wsId
        if (switched) cancelAllJobs()
        updateEvals { cur ->
            cur.copy(
                sheetOpen = true,
                workspaceId = wsId,
                runs = if (switched) emptyList() else cur.runs,
                selectedRunId = if (switched) "" else cur.selectedRunId,
                selectedRun = if (switched) null else cur.selectedRun,
                detailLoading = if (switched) false else cur.detailLoading,
                error = ""
            )
        }
        return requestList(wsId)
    }

    fun closeCenter() {
        cancelAllJobs()
        updateEvals { it.copy(sheetOpen = false, loading = false, starting = false, detailLoading = false) }
    }

    fun refresh(): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val cur = st.teamCreateState.evals
        val wsId = cur.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        return if (cur.selectedRunId.isNotBlank()) loadRunDetail(cur.selectedRunId) else requestList(wsId)
    }

    fun loadRunDetail(evalRunId: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val cleanId = evalRunId.trim()
        val cur = st.teamCreateState.evals
        val wsId = cur.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        val body = EvalCenterReducer.buildGetBody(cleanId, wsId) ?: return false
        val existing = cur.runs.firstOrNull { it.id == cleanId } ?: cur.selectedRun?.takeIf { it.id == cleanId }
        detailJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) {
            val msg = "主机未连接，无法加载评估详情"
            updateEvals(msg) { it.copy(selectedRunId = cleanId, selectedRun = existing, detailLoading = false, error = msg) }
            return false
        }
        updateEvals { it.copy(selectedRunId = cleanId, selectedRun = existing, detailLoading = true, error = "") }
        if (!sendWs("eval.get", "", "", body)) { setError("主机未连接，详情请求未发出"); return false }
        detailJob = scope.launch { delay(10_000L); uiState.update { EvalCenterReducer.applyTimeout(it, "detail") } }
        return true
    }

    fun backToList() {
        detailJob?.cancel(); detailJob = null
        updateEvals { it.copy(selectedRunId = "", selectedRun = null, detailLoading = false, error = "") }
    }

    fun startEval(topic: String, preferredAgentIds: List<String> = emptyList()): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.teamCreateState.evals.starting) return false
        val wsId = st.teamCreateState.evals.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        val allowedIds = WorkspaceTaskReducer.filterAgentsForWorkspace(st, wsId).map { it.id }.toSet()
        val body = EvalCenterReducer.buildStartBody(wsId, topic, preferredAgentIds, allowedIds)
        if (body == null) { setError("请输入需要多员工评估的议题"); return false }
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法发起评估"); return false }
        startJob?.cancel()
        updateEvals { it.copy(starting = true, error = "") }
        if (!sendWs("eval.start", "", "", body)) { setError("主机未连接，评估请求未发出"); return false }
        startJob = scope.launch { delay(15_000L); uiState.update { EvalCenterReducer.applyTimeout(it, "start") } }
        return true
    }

    private fun requestList(wsId: String): Boolean {
        val st = uiState.value
        listJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法加载评估列表"); return false }
        updateEvals { it.copy(workspaceId = wsId, loading = true, error = "") }
        if (!sendWs("eval.list", "", "", EvalCenterReducer.buildListBody(wsId))) { setError("主机未连接，评估列表请求未发出"); return false }
        listJob = scope.launch { delay(10_000L); uiState.update { EvalCenterReducer.applyTimeout(it, "list") } }
        return true
    }

    private fun setError(msg: String) {
        updateEvals(msg) { it.copy(loading = false, detailLoading = false, starting = false, error = msg) }
    }
}
