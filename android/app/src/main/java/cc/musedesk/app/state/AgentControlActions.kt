package cc.musedesk.app.state

import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONObject

/**
 * Side-effect action handler for Wave 7A (`US-03A18`) controls:
 * `turn.interrupt`, `thread.clear`, `engines.list`, `agent.switchEngine`, `agent.setPermission`.
 * Enforces Layer-3 `!state.isSharedMember` and `isolated_tenant` built-in CLI rejection.
 */
class AgentControlActions(
    private val sendWs: (type: String, threadId: String, agentId: String, body: JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    val workflowRelay: WorkflowRelayActions = WorkflowRelayActions(sendWs, uiState)
    val adminAndStyle: AgentAdminStyleActions = AgentAdminStyleActions(sendWs, uiState)
    private var lastInterruptMs: Long = 0L
    private var lastInterruptThreadId: String = ""
    private var lastSteerMs: Long = 0L
    private var lastSteerThreadId: String = ""

    fun interruptThread(threadId: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isSharedMember || tid.isEmpty()) return false
        if (tid == lastInterruptThreadId && nowMs - lastInterruptMs < 1500L) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法停止生成") }
            return false
        }
        val sent = sendWs("turn.interrupt", tid, "", AgentControlHelper.buildInterruptBody(tid))
        if (sent) {
            lastInterruptThreadId = tid
            lastInterruptMs = nowMs
            uiState.update { it.copy(toastMessage = "已发送停止生成指令") }
        } else {
            uiState.update { it.copy(toastMessage = "主机未连接，停止请求未发出") }
        }
        return sent
    }

    fun clearThread(threadId: String): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isSharedMember || tid.isEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法清空对话") }
            return false
        }
        val sent = sendWs("thread.clear", tid, "", AgentControlHelper.buildClearThreadBody(tid))
        uiState.update { it.copy(toastMessage = if (sent) "正在清空当前对话…" else "主机未连接，清空请求未发出") }
        return sent
    }

    fun loadEngines(): Boolean {
        val st = uiState.value
        if (st.isSharedMember || st.wsState != WsConnState.CONNECTED) return false
        return sendWs("engines.list", "", "", JSONObject())
    }

    fun switchAgentEngine(agentId: String, engine: String): Boolean {
        val aid = agentId.trim()
        val eng = engine.trim()
        val st = uiState.value
        if (st.isSharedMember || aid.isEmpty() || eng.isEmpty()) return false
        if (st.isIsolatedTenant && AgentControlHelper.isBuiltinEngineId(eng)) {
            uiState.update { it.copy(toastMessage = "独立隔离区仅支持宿主代理 API 引擎") }
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法切换引擎") }
            return false
        }
        val sent = sendWs("agent.switchEngine", "", aid, AgentControlHelper.buildSwitchEngineBody(aid, eng))
        if (!sent) uiState.update { it.copy(toastMessage = "主机未连接，切换引擎未发出") }
        return sent
    }

    fun setAgentPermission(agentId: String, permissionMode: String): Boolean {
        val aid = agentId.trim()
        val mode = permissionMode.trim().lowercase()
        val st = uiState.value
        if (st.isSharedMember || aid.isEmpty()) return false
        if (!AgentControlHelper.isValidPermissionMode(mode)) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法修改执行权限") }
            return false
        }
        val sent = sendWs("agent.setPermission", "", aid, AgentControlHelper.buildSetPermissionBody(aid, mode))
        if (!sent) uiState.update { it.copy(toastMessage = "主机未连接，权限修改未发出") }
        return sent
    }

    fun steerQueueNow(threadId: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty()) return false
        if (tid == lastSteerThreadId && nowMs - lastSteerMs < 1500L) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法插队执行") }
            return false
        }
        val sent = sendWs("queue.steerNow", tid, "", AgentControlHelper.buildQueueSteerBody())
        if (sent) {
            lastSteerThreadId = tid; lastSteerMs = nowMs
            uiState.update { it.copy(toastMessage = "已插队执行队列消息") }
        } else {
            uiState.update { it.copy(toastMessage = "主机未连接，插队指令未发出") }
        }
        return sent
    }

    fun removeQueuedMessage(threadId: String, messageId: String): Boolean {
        val tid = threadId.trim(); val mid = messageId.trim()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty() || mid.isEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法移除排队消息") }
            return false
        }
        val sent = sendWs("queue.remove", tid, "", AgentControlHelper.buildQueueRemoveBody(mid))
        if (!sent) uiState.update { it.copy(toastMessage = "主机未连接，移除请求未发出") }
        return sent
    }

    fun clearThreadQueue(threadId: String): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法清空队列") }
            return false
        }
        val sent = sendWs("queue.clear", tid, "", AgentControlHelper.buildQueueClearBody())
        if (sent) uiState.update { it.copy(toastMessage = "已清空待发送队列") }
        else uiState.update { it.copy(toastMessage = "主机未连接，清空队列未发出") }
        return sent
    }
}
