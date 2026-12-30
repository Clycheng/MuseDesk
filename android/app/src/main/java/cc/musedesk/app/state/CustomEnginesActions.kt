package cc.musedesk.app.state

import cc.musedesk.app.core.ApiEngineDraft
import cc.musedesk.app.core.CustomEngineItem
import cc.musedesk.app.core.CustomEnginesSheetActions
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.validateApiEngineDraft
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only (`!state.isNonOwner`) coordinator for `engines.list`, `engines.upsert`,
 * `engines.delete`, and `engines.test` with 15s timeout recovery (`US-03A31`).
 */
class CustomEnginesActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var timeoutJob: Job? = null

    fun cancelAllJobs() {
        timeoutJob?.cancel()
        timeoutJob = null
    }

    fun resetState() {
        cancelAllJobs()
        uiState.update { it.copy(customEnginesState = CustomEnginesReducer.clearAll()) }
    }

    fun refreshList(): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.customEnginesState.isBusy) return false
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法获取引擎列表"); return false }
        if (!sendWs("engines.list", "", "", JSONObject())) { setError("主机未连接，引擎查询未发出"); return false }
        uiState.update { it.copy(customEnginesState = it.customEnginesState.copy(loading = true, notice = "", error = "")) }
        armTimeout("获取引擎列表")
        return true
    }

    fun upsertApiEngine(draft: ApiEngineDraft): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.customEnginesState.isBusy) return false
        val err = validateApiEngineDraft(draft, forTest = false)
        if (err != null) { setError(err); return false }
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法保存引擎配置"); return false }
        if (!sendWs("engines.upsert", "", "", CustomEnginesReducer.buildUpsertBody(draft))) {
            setError("主机未连接，保存请求未发出")
            return false
        }
        uiState.update { it.copy(customEnginesState = it.customEnginesState.copy(saving = true, notice = "", error = "")) }
        armTimeout("保存引擎配置")
        return true
    }

    fun deleteEngine(id: String): Boolean {
        val st = uiState.value
        val cleanId = id.trim().lowercase()
        if (st.isNonOwner || st.customEnginesState.isBusy || cleanId.isEmpty()) return false
        if (AgentControlHelper.isBuiltinEngineId(cleanId)) { setError("内置 CLI 引擎不可删除"); return false }
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法删除引擎"); return false }
        if (!sendWs("engines.delete", "", "", CustomEnginesReducer.buildDeleteBody(cleanId))) {
            setError("主机未连接，删除请求未发出")
            return false
        }
        uiState.update { it.copy(customEnginesState = it.customEnginesState.copy(deletingId = cleanId, notice = "", error = "")) }
        armTimeout("删除引擎")
        return true
    }

    fun testExistingEngine(item: CustomEngineItem): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.customEnginesState.isBusy) return false
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法测试连通性"); return false }
        if (!sendWs("engines.test", "", "", CustomEnginesReducer.buildTestExistingBody(item))) {
            setError("主机未连接，连通测试未发出")
            return false
        }
        uiState.update { it.copy(customEnginesState = it.customEnginesState.copy(testingId = item.id, error = "")) }
        armTimeout("引擎连通性测试")
        return true
    }

    fun testDraftEngine(draft: ApiEngineDraft): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.customEnginesState.isBusy) return false
        val err = validateApiEngineDraft(draft, forTest = true)
        if (err != null) { setError(err); return false }
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法测试连通性"); return false }
        if (!sendWs("engines.test", "", "", CustomEnginesReducer.buildTestDraftBody(draft))) {
            setError("主机未连接，连通测试未发出")
            return false
        }
        val tag = draft.editingId.trim().lowercase().ifEmpty { "__draft__" }
        uiState.update { it.copy(customEnginesState = it.customEnginesState.copy(testingId = tag, formTestResult = null, error = "")) }
        armTimeout("引擎连通性测试")
        return true
    }

    fun closeSheet() {
        cancelAllJobs()
        uiState.update { it.copy(customEnginesState = CustomEnginesReducer.clearPendingOnClose(it.customEnginesState)) }
    }

    private fun setError(msg: String) {
        uiState.update {
            it.copy(customEnginesState = it.customEnginesState.copy(loading = false, saving = false, deletingId = "", testingId = "", notice = "", error = msg))
        }
    }

    private fun armTimeout(label: String) {
        timeoutJob?.cancel()
        timeoutJob = scope.launch {
            delay(15_000L)
            uiState.update { CustomEnginesReducer.applyTimeout(it, label) }
        }
    }

    fun asSheetActions(): CustomEnginesSheetActions = CustomEnginesSheetActions(
        onRefresh = { refreshList() },
        onUpsert = { draft -> upsertApiEngine(draft) },
        onDelete = { id -> deleteEngine(id) },
        onTestExisting = { item -> testExistingEngine(item) },
        onTestDraft = { draft -> testDraftEngine(draft) },
        onCloseSheet = { closeSheet() }
    )
}
