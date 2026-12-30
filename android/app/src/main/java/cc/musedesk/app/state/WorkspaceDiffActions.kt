package cc.musedesk.app.state

import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only timeout-guarded coordinator for `workspace.diff` (10s) and `workspace.commit` (15s).
 */
class WorkspaceDiffActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var loadTimeoutJob: Job? = null
    private var commitTimeoutJob: Job? = null

    fun cancelAllJobs() {
        loadTimeoutJob?.cancel(); loadTimeoutJob = null
        commitTimeoutJob?.cancel(); commitTimeoutJob = null
    }

    fun onDiffSettled(envThreadId: String = "") {
        val tid = uiState.value.diffState.activeThreadId
        if (envThreadId.isNotBlank() && tid.isNotBlank() && envThreadId != tid) return
        loadTimeoutJob?.cancel(); loadTimeoutJob = null
    }

    fun onCommitSettled(ok: Boolean, envThreadId: String = "") {
        val tid = uiState.value.diffState.activeThreadId
        if (envThreadId.isNotBlank() && tid.isNotBlank() && envThreadId != tid) return
        commitTimeoutJob?.cancel(); commitTimeoutJob = null
        if (ok && tid.isNotBlank() && !uiState.value.isNonOwner) {
            loadDiff(tid)
        }
    }

    fun clearCommitError() {
        uiState.update { it.copy(diffState = it.diffState.copy(commitError = "")) }
    }

    fun loadDiff(threadId: String): Boolean {
        val cleanTid = threadId.trim()
        val st = uiState.value
        if (st.isNonOwner || cleanTid.isEmpty()) return false
        loadTimeoutJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update {
                it.copy(
                    diffState = it.diffState.copy(
                        activeThreadId = cleanTid,
                        loading = false,
                        error = "主机未连接，无法获取工作区代码改动"
                    )
                )
            }
            return false
        }
        val keepSummary = if (st.diffState.activeThreadId == cleanTid) st.diffState.summary else null
        uiState.update {
            it.copy(
                diffState = it.diffState.copy(
                    activeThreadId = cleanTid,
                    loading = true,
                    summary = keepSummary,
                    error = ""
                )
            )
        }
        val sent = sendWs("workspace.diff", cleanTid, "", JSONObject())
        if (!sent) {
            uiState.update {
                it.copy(diffState = it.diffState.copy(loading = false, error = "主机未连接，获取代码改动请求未发出"))
            }
            return false
        }
        loadTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { WorkspaceDiffReducer.applyLoadTimeout(it, cleanTid) }
        }
        return true
    }

    fun commitDiff(threadId: String, message: String): Boolean {
        val cleanTid = threadId.trim()
        val st = uiState.value
        if (st.isNonOwner || cleanTid.isEmpty() || st.diffState.committing || st.diffState.loading) return false
        if (!st.diffState.hasChanges) {
            uiState.update { it.copy(diffState = it.diffState.copy(commitError = "当前工作区无可提交改动")) }
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            val msg = "主机未连接，无法提交代码"
            uiState.update { it.copy(diffState = it.diffState.copy(commitError = msg), toastMessage = msg) }
            return false
        }
        val sent = sendWs("workspace.commit", cleanTid, "", WorkspaceDiffReducer.buildCommitBody(message))
        if (!sent) {
            val msg = "主机未连接，提交请求未发出"
            uiState.update { it.copy(diffState = it.diffState.copy(commitError = msg), toastMessage = msg) }
            return false
        }
        commitTimeoutJob?.cancel()
        uiState.update {
            it.copy(
                diffState = it.diffState.copy(
                    activeThreadId = cleanTid,
                    committing = true,
                    commitError = ""
                )
            )
        }
        commitTimeoutJob = scope.launch {
            delay(15_000L)
            uiState.update { WorkspaceDiffReducer.applyCommitTimeout(it, cleanTid) }
        }
        return true
    }

    fun closeDiff() {
        cancelAllJobs()
        uiState.update { it.copy(diffState = WorkspaceDiffReducer.clearAll()) }
    }
}
