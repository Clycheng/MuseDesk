package cc.musedesk.app.state

import cc.musedesk.app.core.MAX_WORKSPACE_ACTIVE_RULES
import cc.musedesk.app.core.WorkspaceRulesSheetActions
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.countActiveRulesExcluding
import cc.musedesk.app.core.effectiveRulesWorkspaceId
import cc.musedesk.app.core.validateRuleDraft
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Timeout-guarded coordinator for `workspace.rules.*` (Owner + `isolated_tenant`; Layer-3 blocks `shared_scope`).
 */
class WorkspaceRulesActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var loadTimeoutJob: Job? = null
    private var saveTimeoutJob: Job? = null

    fun cancelAllJobs() {
        loadTimeoutJob?.cancel(); loadTimeoutJob = null
        saveTimeoutJob?.cancel(); saveTimeoutJob = null
    }

    fun onSettled(type: String, stillLoading: Boolean, stillSaving: Boolean) {
        if (type == "workspace.rules.list.result" && !stillLoading) { loadTimeoutJob?.cancel(); loadTimeoutJob = null }
        if (type == "workspace.rules.upsert.result" && !stillSaving) { saveTimeoutJob?.cancel(); saveTimeoutJob = null }
    }

    fun clearSaveError() = uiState.update { it.copy(rulesState = it.rulesState.copy(saveError = "")) }

    fun loadRules(selectedWorkspaceId: String): Boolean {
        val st = uiState.value
        if (st.isSharedMember) return false
        val wsId = effectiveRulesWorkspaceId(selectedWorkspaceId)
        loadTimeoutJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(rulesState = it.rulesState.copy(activeWorkspaceId = wsId, loading = false, error = "主机未连接，无法获取空间规矩")) }
            return false
        }
        val keepItems = if (st.rulesState.activeWorkspaceId == wsId) st.rulesState.items else emptyList()
        uiState.update { it.copy(rulesState = it.rulesState.copy(activeWorkspaceId = wsId, loading = true, items = keepItems, error = "")) }
        val sent = sendWs("workspace.rules.list", "", "", WorkspaceRulesReducer.buildListBody(wsId))
        if (!sent) {
            uiState.update { it.copy(rulesState = it.rulesState.copy(loading = false, error = "主机未连接，请求未发出")) }
            return false
        }
        loadTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { WorkspaceRulesReducer.applyLoadTimeout(it, wsId) }
        }
        return true
    }

    fun upsertRule(editingId: String, content: String): Boolean {
        val st = uiState.value
        if (st.isSharedMember || st.rulesState.saving) return false
        val wsId = effectiveRulesWorkspaceId(st.rulesState.activeWorkspaceId.ifBlank { st.selectedWorkspaceId })
        val validationErr = validateRuleDraft(content, editingId, st.rulesState.items)
        if (validationErr != null) {
            uiState.update { it.copy(rulesState = it.rulesState.copy(saveError = validationErr)) }
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            val msg = "主机未连接，无法保存规矩"
            uiState.update { it.copy(rulesState = it.rulesState.copy(saveError = msg), toastMessage = msg) }
            return false
        }
        val sent = sendWs("workspace.rules.upsert", "", "", WorkspaceRulesReducer.buildUpsertBody(wsId, editingId, content))
        if (!sent) {
            val msg = "主机未连接，保存请求未发出"
            uiState.update { it.copy(rulesState = it.rulesState.copy(saveError = msg), toastMessage = msg) }
            return false
        }
        saveTimeoutJob?.cancel()
        uiState.update { it.copy(rulesState = it.rulesState.copy(activeWorkspaceId = wsId, saving = true, saveError = "")) }
        saveTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { WorkspaceRulesReducer.applySaveTimeout(it, wsId) }
        }
        return true
    }

    fun setRuleStatus(ruleId: String, status: String): Boolean {
        val cleanId = ruleId.trim()
        val cleanStatus = status.trim().lowercase()
        val st = uiState.value
        if (st.isSharedMember || cleanId.isEmpty() || st.rulesState.pendingRuleIds.contains(cleanId)) return false
        if (cleanStatus != "active" && cleanStatus != "archived") return false
        if (cleanStatus == "active" && countActiveRulesExcluding(st.rulesState.items, cleanId, "") >= MAX_WORKSPACE_ACTIVE_RULES) {
            val msg = "当前空间已有 $MAX_WORKSPACE_ACTIVE_RULES 条活跃规矩，请先停用部分旧规矩再启用"
            uiState.update { it.copy(rulesState = it.rulesState.copy(error = msg), toastMessage = msg) }
            return false
        }
        val wsId = effectiveRulesWorkspaceId(st.rulesState.activeWorkspaceId.ifBlank { st.selectedWorkspaceId })
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法修改规矩状态") }
            return false
        }
        val sent = sendWs("workspace.rules.setStatus", "", "", WorkspaceRulesReducer.buildSetStatusBody(wsId, cleanId, cleanStatus))
        if (!sent) { uiState.update { it.copy(toastMessage = "主机未连接，操作未发出") }; return false }
        markPendingWithFallback(wsId, cleanId)
        return true
    }

    fun deleteRule(ruleId: String): Boolean {
        val cleanId = ruleId.trim()
        val st = uiState.value
        if (st.isSharedMember || cleanId.isEmpty() || st.rulesState.pendingRuleIds.contains(cleanId)) return false
        val wsId = effectiveRulesWorkspaceId(st.rulesState.activeWorkspaceId.ifBlank { st.selectedWorkspaceId })
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法删除规矩") }
            return false
        }
        val sent = sendWs("workspace.rules.delete", "", "", WorkspaceRulesReducer.buildDeleteBody(wsId, cleanId))
        if (!sent) { uiState.update { it.copy(toastMessage = "主机未连接，删除请求未发出") }; return false }
        markPendingWithFallback(wsId, cleanId)
        return true
    }

    fun closeRules() {
        cancelAllJobs()
        uiState.update { it.copy(rulesState = WorkspaceRulesReducer.clearAll()) }
    }

    private fun markPendingWithFallback(wsId: String, cleanId: String) {
        uiState.update {
            it.copy(rulesState = it.rulesState.copy(activeWorkspaceId = wsId, pendingRuleIds = it.rulesState.pendingRuleIds + cleanId, error = ""))
        }
        scope.launch {
            delay(6_000L)
            uiState.update { cur ->
                if (!cur.rulesState.pendingRuleIds.contains(cleanId)) cur
                else cur.copy(rulesState = cur.rulesState.copy(pendingRuleIds = cur.rulesState.pendingRuleIds - cleanId))
            }
        }
    }

    fun asSheetActions(): WorkspaceRulesSheetActions = WorkspaceRulesSheetActions(
        onLoad = { loadRules(it) },
        onUpsert = { id, content -> upsertRule(id, content) },
        onSetStatus = { id, status -> setRuleStatus(id, status) },
        onDelete = { deleteRule(it) },
        onClearSaveError = ::clearSaveError,
        onClose = ::closeRules
    )
}
