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
 * Side-effect action handler for thread working memory (`US-03A16`).
 * Enforces Layer-3 `!state.isSharedMember` send guard and 15s handoff timeout.
 */
class ThreadMemoryActions(
    private val scope: CoroutineScope,
    private val sendWs: (type: String, threadId: String, agentId: String, body: JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var handoffTimeoutJob: Job? = null

    fun cancelJobs() {
        handoffTimeoutJob?.cancel()
        handoffTimeoutJob = null
    }

    fun onHandoffSettled() = cancelJobs()

    private fun sendGuarded(threadId: String, type: String, body: JSONObject, offlineMsg: String): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isSharedMember || tid.isEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = offlineMsg) }
            return false
        }
        val sent = sendWs(type, tid, "", body)
        if (!sent) uiState.update { it.copy(toastMessage = "主机未连接，请求未发出") }
        return sent
    }

    fun loadMemory(threadId: String): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isSharedMember || tid.isEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法刷新对话记忆") }
            return false
        }
        uiState.update {
            it.copy(threadMemory = it.threadMemory.copy(loading = true, loadingThreadId = tid, error = ""))
        }
        val sent = sendWs("memory.get", tid, "", ThreadMemoryHelper.buildGetBody(tid))
        if (!sent) {
            uiState.update {
                it.copy(
                    threadMemory = it.threadMemory.copy(loading = false, loadingThreadId = ""),
                    toastMessage = "主机未连接，刷新请求未发出"
                )
            }
        }
        return sent
    }

    fun upsertMemory(threadId: String, slot: String, content: String, locked: Boolean): Boolean {
        val cleanContent = content.trim()
        if (cleanContent.isEmpty()) return false
        return sendGuarded(
            threadId, "memory.upsert",
            ThreadMemoryHelper.buildUpsertBody(threadId, slot, cleanContent, locked),
            "主机未连接，无法添加记忆"
        )
    }

    fun deleteMemory(threadId: String, id: String): Boolean {
        val cleanId = id.trim()
        if (cleanId.isEmpty()) return false
        return sendGuarded(threadId, "memory.delete", ThreadMemoryHelper.buildDeleteBody(threadId, cleanId), "主机未连接，无法删除记忆")
    }

    fun toggleLock(threadId: String, id: String, locked: Boolean): Boolean {
        val cleanId = id.trim()
        if (cleanId.isEmpty()) return false
        return sendGuarded(threadId, "memory.toggleLock", ThreadMemoryHelper.buildToggleLockBody(threadId, cleanId, locked), "主机未连接，无法修改锁定状态")
    }

    fun setStatus(threadId: String, id: String, status: String): Boolean {
        val cleanId = id.trim()
        if (cleanId.isEmpty()) return false
        return sendGuarded(threadId, "memory.setStatus", ThreadMemoryHelper.buildSetStatusBody(threadId, cleanId, status), "主机未连接，无法修改状态")
    }

    fun setAutoHandoff(threadId: String, enabled: Boolean): Boolean =
        sendGuarded(threadId, "memory.setAutoHandoff", ThreadMemoryHelper.buildSetAutoHandoffBody(threadId, enabled), "主机未连接，无法切换自动整理")

    fun triggerHandoff(threadId: String): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isSharedMember || tid.isEmpty() || st.threadMemory.handoffLoading) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法新开一轮") }
            return false
        }
        cancelJobs()
        uiState.update {
            it.copy(threadMemory = it.threadMemory.copy(handoffLoading = true, handoffThreadId = tid, error = ""))
        }
        val sent = sendWs("memory.handoff", tid, "", ThreadMemoryHelper.buildHandoffBody(tid))
        if (!sent) {
            uiState.update {
                it.copy(
                    threadMemory = it.threadMemory.copy(handoffLoading = false, handoffThreadId = ""),
                    toastMessage = "主机未连接，请求未发出"
                )
            }
            return false
        }
        handoffTimeoutJob = scope.launch {
            delay(15_000L)
            uiState.update { ThreadMemoryHelper.applyHandoffTimeout(it, tid) }
        }
        return true
    }
}
