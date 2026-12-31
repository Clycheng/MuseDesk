package cc.musedesk.app.state

import cc.musedesk.app.core.ScheduleCrudHelper
import cc.musedesk.app.core.ScheduleUpsertDraft
import cc.musedesk.app.core.WorkspaceSearchState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.buildHubBundleImportBody
import cc.musedesk.app.core.searchMemberLocalMessages
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

internal class SearchAndSchedulesActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>,
    private val onToast: (String) -> Unit
) {
    private var debounceJob: Job? = null
    private var timeoutJob: Job? = null
    private var hubImportTimeoutJob: Job? = null
    private var scheduleSaveTimeoutJob: Job? = null

    fun cancelSearchJobs() {
        debounceJob?.cancel(); timeoutJob?.cancel()
        debounceJob = null; timeoutJob = null
    }

    fun cancelAllJobs() {
        cancelSearchJobs()
        hubImportTimeoutJob?.cancel(); hubImportTimeoutJob = null
        scheduleSaveTimeoutJob?.cancel(); scheduleSaveTimeoutJob = null
    }

    fun onScheduleActionSettled() {
        scheduleSaveTimeoutJob?.cancel()
        scheduleSaveTimeoutJob = null
    }

    internal fun isHubImportTimeoutActive(): Boolean = hubImportTimeoutJob?.isActive == true
    internal fun isSearchJobActive(): Boolean = debounceJob?.isActive == true || timeoutJob?.isActive == true

    fun onSearchEnvelopeSettled(loading: Boolean) {
        if (!loading) { timeoutJob?.cancel(); timeoutJob = null }
    }

    fun onHubImportSettled() {
        hubImportTimeoutJob?.cancel()
        hubImportTimeoutJob = null
    }

    fun updateWorkspaceSearch(query: String) {
        cancelSearchJobs()
        val clean = query.trim()
        val st = uiState.value
        val wsId = SearchAndSchedulesHelper.effectiveSearchWorkspaceId(st.selectedWorkspaceId)
        if (clean.isEmpty()) {
            uiState.update { it.copy(searchState = WorkspaceSearchState()) }
            return
        }
        if (st.isSharedMember) {
            val hits = searchMemberLocalMessages(st.threads, st.selectedWorkspaceId, clean, 15)
            uiState.update { it.copy(searchState = WorkspaceSearchState(query = query, activeRequestId = "local", workspaceId = wsId, messages = hits)) }
            return
        }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(searchState = WorkspaceSearchState(query = query, workspaceId = wsId, error = "主机未连接，仅展示本地匹配会话")) }
            return
        }
        val reqId = "srch_${UUID.randomUUID().toString().take(10)}"
        uiState.update { it.copy(searchState = it.searchState.copy(query = query, activeRequestId = reqId, workspaceId = wsId, loading = true, error = "")) }
        debounceJob = scope.launch {
            delay(200L)
            val cur = uiState.value
            if (cur.isSharedMember || cur.wsState != WsConnState.CONNECTED || cur.searchState.activeRequestId != reqId) return@launch
            val sent = sendWs("workspace.search", "", "", SearchAndSchedulesHelper.buildWorkspaceSearchBody(reqId, wsId, clean, 15))
            if (!sent) {
                uiState.update { it.copy(searchState = it.searchState.copy(loading = false, error = "主机未连接")) }
                return@launch
            }
            timeoutJob = scope.launch { delay(6000L); uiState.update { SearchAndSchedulesHelper.applySearchTimeout(it, reqId) } }
        }
    }

    fun clearWorkspaceSearch() {
        cancelSearchJobs()
        uiState.update { it.copy(searchQuery = "", searchState = WorkspaceSearchState()) }
    }

    fun loadSchedules() {
        if (uiState.value.isSharedMember) return
        val sent = sendWs("schedules.list", "", "", JSONObject())
        uiState.update {
            it.copy(
                schedulesLoading = sent,
                pendingScheduleIds = if (sent) emptySet() else it.pendingScheduleIds,
                toastMessage = if (sent) it.toastMessage else "主机未连接，无法刷新定时任务"
            )
        }
    }

    fun toggleSchedule(id: String, enabled: Boolean) {
        if (uiState.value.isSharedMember || id.isBlank()) return
        val sent = sendWs("schedules.toggle", "", "", SearchAndSchedulesHelper.buildScheduleToggleBody(id, enabled))
        if (!sent) onToast("主机未连接，操作未发出") else uiState.update { it.copy(pendingScheduleIds = it.pendingScheduleIds + id) }
    }

    fun runScheduleNow(id: String) {
        val st = uiState.value
        if (st.isSharedMember || id.isBlank()) return
        val item = st.schedules.firstOrNull { it.id == id } ?: return
        if (!SearchAndSchedulesHelper.canRunScheduleNow(item, st.pendingScheduleIds)) {
            onToast("该任务正在执行中，请勿重复试跑")
            return
        }
        val sent = sendWs("schedules.runNow", "", "", SearchAndSchedulesHelper.buildScheduleRunNowBody(id))
        if (!sent) onToast("主机未连接，无法触发定时任务")
        else uiState.update { it.copy(pendingScheduleIds = it.pendingScheduleIds + id, toastMessage = "已触发试跑：${item.name}") }
    }

    fun clearScheduleSaveError() = uiState.update { it.copy(scheduleSaveError = "") }

    fun upsertSchedule(draft: ScheduleUpsertDraft): Boolean {
        val st = uiState.value
        if (st.isSharedMember || st.scheduleSaving) return false
        val validationErr = ScheduleCrudHelper.validateDraft(draft)
        if (validationErr != null) {
            uiState.update { it.copy(scheduleSaveError = validationErr) }
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            val msg = "主机未连接，无法保存定时任务"
            uiState.update { it.copy(scheduleSaveError = msg, toastMessage = msg) }
            return false
        }
        val sent = sendWs("schedules.upsert", "", "", ScheduleCrudHelper.buildUpsertBody(draft))
        if (!sent) {
            val msg = "主机未连接，保存请求未发出"
            uiState.update { it.copy(scheduleSaveError = msg, toastMessage = msg) }
            return false
        }
        scheduleSaveTimeoutJob?.cancel()
        uiState.update { it.copy(scheduleSaving = true, scheduleSaveError = "") }
        scheduleSaveTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { SearchAndSchedulesHelper.applyScheduleSaveTimeout(it) }
        }
        return true
    }

    fun deleteSchedule(id: String): Boolean {
        val cleanId = id.trim()
        val st = uiState.value
        if (st.isSharedMember || cleanId.isEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            onToast("主机未连接，无法删除定时任务")
            return false
        }
        val sent = sendWs("schedules.delete", "", "", ScheduleCrudHelper.buildDeleteBody(cleanId))
        if (!sent) onToast("主机未连接，删除请求未发出")
        else uiState.update { it.copy(pendingScheduleIds = it.pendingScheduleIds + cleanId, toastMessage = "正在删除定时任务…") }
        return sent
    }

    fun importHubBundle(bundleJson: JSONObject, workspaceId: String) {
        val st = uiState.value
        if (st.isSharedMember) {
            onToast("受邀协作模式不支持导入班底或雇佣员工")
            return
        }
        if (st.hubImporting) return
        if (st.wsState != WsConnState.CONNECTED) {
            val err = "主机未连接，无法导入班底"
            uiState.update { it.copy(hubImportFeedback = err, toastMessage = err) }
            return
        }
        val body = if (bundleJson.has("bundle") && bundleJson.has("workspaceId")) {
            buildHubBundleImportBody(bundleJson.getJSONObject("bundle"), workspaceId)
        } else {
            buildHubBundleImportBody(bundleJson, workspaceId)
        }
        val sent = sendWs("team.bundle.import", "", "", body)
        if (!sent) {
            val err = "主机未连接，导入请求未发出"
            uiState.update { it.copy(hubImportFeedback = err, toastMessage = err) }
            return
        }
        hubImportTimeoutJob?.cancel()
        uiState.update { it.copy(hubImporting = true, hubImportFeedback = "正在向主机导入班底…") }
        hubImportTimeoutJob = scope.launch {
            delay(15_000L)
            uiState.update { cur ->
                if (!cur.hubImporting) cur
                else cur.copy(hubImporting = false, hubImportFeedback = "导入超时，请检查主机状态后重试", toastMessage = "导入超时，请稍后重试")
            }
        }
    }
}
