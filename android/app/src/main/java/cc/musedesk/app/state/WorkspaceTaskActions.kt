package cc.musedesk.app.state

import cc.musedesk.app.core.TaskRunItem
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only coordinator for `task.list` and `task.upsert` (`US-03A42`).
 */
class WorkspaceTaskActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var listTimeoutJob: Job? = null
    private var saveTimeoutJob: Job? = null

    fun cancelAllJobs() {
        listTimeoutJob?.cancel(); listTimeoutJob = null
        saveTimeoutJob?.cancel(); saveTimeoutJob = null
    }

    fun onSettled(type: String) {
        if (type == "task.list.result") { listTimeoutJob?.cancel(); listTimeoutJob = null }
        if (type == "task.upsert.result") { saveTimeoutJob?.cancel(); saveTimeoutJob = null }
    }

    fun openBoard(selectedWorkspaceId: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val wsId = WorkspaceTaskReducer.normalizeTaskWorkspaceId(selectedWorkspaceId)
        val switchedWs = st.teamCreateState.tasks.workspaceId != wsId
        uiState.update {
            val cur = it.teamCreateState.tasks
            it.copy(
                teamCreateState = it.teamCreateState.copy(
                    tasks = cur.copy(
                        sheetOpen = true,
                        workspaceId = wsId,
                        tasks = if (switchedWs) emptyList() else cur.tasks,
                        error = ""
                    )
                )
            )
        }
        return requestList(wsId, uiState.value.teamCreateState.tasks.statusFilter)
    }

    fun closeBoard() {
        cancelAllJobs()
        uiState.update {
            it.copy(
                teamCreateState = it.teamCreateState.copy(
                    tasks = it.teamCreateState.tasks.copy(sheetOpen = false, loading = false, saving = false)
                )
            )
        }
    }

    fun changeStatusFilter(status: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val clean = status.trim().lowercase()
        val wsId = st.teamCreateState.tasks.workspaceId.ifBlank {
            WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId)
        }
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(tasks = it.teamCreateState.tasks.copy(statusFilter = clean, error = "")))
        }
        return requestList(wsId, clean)
    }

    fun refresh(): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val cur = st.teamCreateState.tasks
        val wsId = cur.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        return requestList(wsId, cur.statusFilter)
    }

    fun upsertTask(
        id: String,
        threadId: String,
        title: String,
        stage: String,
        ownerAgentId: String,
        status: String,
        summary: String,
        existing: TaskRunItem? = null
    ): Boolean {
        val st = uiState.value
        val cur = st.teamCreateState.tasks
        if (st.isNonOwner || cur.saving) return false
        val wsId = cur.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        val resolvedExisting = existing ?: id.trim().takeIf { it.isNotEmpty() }?.let { tid -> cur.tasks.firstOrNull { it.id == tid } }
        val body = WorkspaceTaskReducer.buildUpsertBody(id, wsId, threadId, title, stage, ownerAgentId, status, summary, resolvedExisting)
        if (body == null) {
            setError("请填写任务标题并选择所属会话")
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            setError("主机未连接，无法保存任务")
            return false
        }
        saveTimeoutJob?.cancel()
        uiState.update { it.copy(teamCreateState = it.teamCreateState.copy(tasks = it.teamCreateState.tasks.copy(saving = true, error = ""))) }
        if (!sendWs("task.upsert", threadId.trim(), "", body)) {
            setError("主机未连接，保存请求未发出")
            return false
        }
        saveTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { WorkspaceTaskReducer.applyTimeout(it, isSave = true) }
        }
        return true
    }

    private fun requestList(wsId: String, statusFilter: String): Boolean {
        val st = uiState.value
        listTimeoutJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) {
            setError("主机未连接，无法加载任务看板")
            return false
        }
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(tasks = it.teamCreateState.tasks.copy(workspaceId = wsId, loading = true, error = "")))
        }
        if (!sendWs("task.list", "", "", WorkspaceTaskReducer.buildListBody(wsId, statusFilter))) {
            setError("主机未连接，任务请求未发出")
            return false
        }
        listTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { WorkspaceTaskReducer.applyTimeout(it, isSave = false) }
        }
        return true
    }

    private fun setError(msg: String) {
        uiState.update {
            it.copy(
                teamCreateState = it.teamCreateState.copy(
                    tasks = it.teamCreateState.tasks.copy(loading = false, saving = false, error = msg)
                ),
                toastMessage = msg
            )
        }
    }
}
