package cc.musedesk.app.state

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

val WORKSPACE_ACCENT_PRESETS: List<String> = listOf("#007AFF", "#5856D6", "#34C759", "#FF9500", "#FF3B30", "#AF52DE")

private val BASIC_EMAIL_RE = Regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")

data class WorkspaceConfigEditState(val editingWorkspaceId: String = "", val saving: Boolean = false, val error: String = "", val saveSuccessNonce: Int = 0)

data class WorkspaceConfigDraft(
    val workspaceId: String,
    val name: String,
    val accentColor: String,
    val defaultEngine: String,
    val gitAuthorName: String,
    val gitAuthorEmail: String,
    val allowedRoots: List<String> = emptyList()
)

data class WorkspaceConfigSheetActions(
    val onOpenEdit: (workspaceId: String) -> Unit,
    val onSave: (draft: WorkspaceConfigDraft) -> Unit,
    val onClearError: () -> Unit,
    val onClose: () -> Unit
)

/**
 * Pure protocol builders, validators, and state reducers for `workspace.updateConfig` (`US-03A24`).
 * Preserves Owner `allowedRoots` to avoid wiping `allowed_roots_json`, strips `allowedRoots` and
 * blocks built-in CLI engines for `isolated_tenant`, and enforces Layer-4 `!state.isSharedMember`.
 */
object WorkspaceConfigReducer {

    fun isEditableWorkspace(workspaceId: String): Boolean {
        val clean = workspaceId.trim()
        return clean.isNotEmpty() && clean != "all" && clean != ProtocolParser.GENERAL_WORKSPACE_ID
    }

    fun validateDraft(draft: WorkspaceConfigDraft, isIsolatedTenant: Boolean): String? {
        if (!isEditableWorkspace(draft.workspaceId)) return "通用空间或汇总视图不支持修改配置"
        if (draft.name.trim().isEmpty()) return "工作区名称不能为空"
        val email = draft.gitAuthorEmail.trim()
        if (email.isNotEmpty() && !BASIC_EMAIL_RE.matches(email)) return "Git 提交邮箱格式不正确（留空可清除）"
        val eng = draft.defaultEngine.trim()
        if (isIsolatedTenant && eng.isNotEmpty() && AgentControlHelper.isBuiltinEngineId(eng)) {
            return "独立隔离区仅支持主机代理 API 引擎"
        }
        return null
    }

    fun buildUpdateConfigBody(draft: WorkspaceConfigDraft, isIsolatedTenant: Boolean): JSONObject = JSONObject()
        .put("workspaceId", draft.workspaceId.trim())
        .put("name", draft.name.trim())
        .put("defaultEngine", draft.defaultEngine.trim())
        .put("gitAuthorName", draft.gitAuthorName.trim())
        .put("gitAuthorEmail", draft.gitAuthorEmail.trim())
        .put("accentColor", draft.accentColor.trim().ifEmpty { "#007AFF" })
        .apply {
            if (!isIsolatedTenant) {
                put("allowedRoots", JSONArray().apply { draft.allowedRoots.forEach { put(it) } })
            }
        }

    fun reduceUpdateConfigResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isSharedMember) return EnvelopeReduction(state)
        val cur = state.workspaceConfigState
        if (cur.editingWorkspaceId.isBlank()) return EnvelopeReduction(state)
        val ok = body.optBoolean("ok", false)
        if (!ok) {
            val msg = body.optString("error", "").trim().ifBlank { "保存工作区配置失败，请稍后重试" }
            return EnvelopeReduction(
                state.copy(workspaceConfigState = cur.copy(saving = false, error = msg), toastMessage = msg)
            )
        }
        val updated = ProtocolParser.parseWorkspaceSummary(body.optJSONObject("workspace"))
        if (updated != null && updated.id != cur.editingWorkspaceId) return EnvelopeReduction(state)
        val nextWorkspaces = if (updated != null) WorkspaceCreateHelper.mergeWorkspace(state.workspaces, updated) else state.workspaces
        val label = updated?.name?.ifBlank { null } ?: state.workspaceName(cur.editingWorkspaceId)
        return EnvelopeReduction(
            state.copy(
                workspaces = nextWorkspaces,
                workspaceConfigState = cur.copy(saving = false, error = "", saveSuccessNonce = cur.saveSuccessNonce + 1),
                toastMessage = "已保存「$label」工作区配置"
            )
        )
    }

    fun applySaveTimeout(state: MuseDeskUiState, expectedWsId: String): MuseDeskUiState {
        val cur = state.workspaceConfigState
        if (!cur.saving || cur.editingWorkspaceId != expectedWsId) return state
        val msg = "保存工作区配置超时，请检查主机连接后重试"
        return state.copy(workspaceConfigState = cur.copy(saving = false, error = msg), toastMessage = msg)
    }

    fun clearAll(): WorkspaceConfigEditState = WorkspaceConfigEditState()

    fun clearOnDisconnect(state: MuseDeskUiState): WorkspaceConfigEditState {
        val cur = state.workspaceConfigState
        if (cur.editingWorkspaceId.isBlank() && !cur.saving) return cur
        return WorkspaceConfigEditState()
    }
}

class WorkspaceConfigActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val onLoadEngines: () -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var saveTimeoutJob: Job? = null

    fun cancelAllJobs() { saveTimeoutJob?.cancel(); saveTimeoutJob = null }

    fun onSettled(stillSaving: Boolean) {
        if (!stillSaving) { saveTimeoutJob?.cancel(); saveTimeoutJob = null }
    }

    fun clearError() = uiState.update { it.copy(workspaceConfigState = it.workspaceConfigState.copy(error = "")) }

    fun openEdit(workspaceId: String): Boolean {
        val st = uiState.value
        val cleanId = workspaceId.trim()
        if (st.isSharedMember || !WorkspaceConfigReducer.isEditableWorkspace(cleanId)) return false
        cancelAllJobs()
        uiState.update {
            it.copy(workspaceConfigState = it.workspaceConfigState.copy(editingWorkspaceId = cleanId, saving = false, error = ""))
        }
        if (st.wsState == WsConnState.CONNECTED) onLoadEngines()
        return true
    }

    fun saveConfig(draft: WorkspaceConfigDraft): Boolean {
        val st = uiState.value
        if (st.isSharedMember || st.workspaceConfigState.saving) return false
        val err = WorkspaceConfigReducer.validateDraft(draft, st.isIsolatedTenant)
        if (err != null) {
            uiState.update { it.copy(workspaceConfigState = it.workspaceConfigState.copy(error = err)) }
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            val msg = "主机未连接，无法保存工作区配置"
            uiState.update { it.copy(workspaceConfigState = it.workspaceConfigState.copy(error = msg), toastMessage = msg) }
            return false
        }
        val cleanId = draft.workspaceId.trim()
        val body = WorkspaceConfigReducer.buildUpdateConfigBody(draft, st.isIsolatedTenant)
        val sent = sendWs("workspace.updateConfig", "", "", body)
        if (!sent) {
            val msg = "主机未连接，配置保存请求未发出"
            uiState.update { it.copy(workspaceConfigState = it.workspaceConfigState.copy(error = msg), toastMessage = msg) }
            return false
        }
        saveTimeoutJob?.cancel()
        uiState.update {
            it.copy(workspaceConfigState = it.workspaceConfigState.copy(editingWorkspaceId = cleanId, saving = true, error = ""))
        }
        saveTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { WorkspaceConfigReducer.applySaveTimeout(it, cleanId) }
        }
        return true
    }

    fun closeEdit() {
        cancelAllJobs()
        uiState.update { it.copy(workspaceConfigState = WorkspaceConfigReducer.clearAll()) }
    }

    fun asSheetActions(): WorkspaceConfigSheetActions = WorkspaceConfigSheetActions(
        onOpenEdit = { openEdit(it) }, onSave = { saveConfig(it) }, onClearError = ::clearError, onClose = ::closeEdit
    )
}
