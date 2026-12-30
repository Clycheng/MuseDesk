package cc.musedesk.app.state

import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONObject

/**
 * Side-effect action handler for Wave 7P (`US-03A33`):
 * - `agent.setWorkspace`: `!state.isSharedMember` (Owner + isolated_tenant).
 * - `agent.setPlatformAdmin` / `workspace.copyStyle`: strict Owner-only (`!state.isNonOwner`).
 */
class AgentAdminStyleActions(
    private val sendWs: (type: String, threadId: String, agentId: String, body: JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var lastKey: String = ""
    private var lastMs: Long = 0L

    private fun isThrottled(key: String, nowMs: Long): Boolean =
        key == lastKey && nowMs - lastMs < THROTTLE_MS

    private fun markSent(key: String, nowMs: Long) {
        lastKey = key; lastMs = nowMs
    }

    private fun failOffline(msg: String): Boolean {
        uiState.update { it.copy(toastMessage = msg) }
        return false
    }

    fun setAgentWorkspace(
        agentId: String,
        workspacePath: String,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val aid = agentId.trim(); val wsPath = workspacePath.trim()
        val st = uiState.value
        if (st.isSharedMember || aid.isEmpty() || wsPath.isEmpty()) return false
        if (st.agents.none { it.id == aid }) return false
        val key = "ws:$aid:$wsPath"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，无法切换员工所属空间")
        val sent = sendWs("agent.setWorkspace", "", aid, AgentAdminStyleHelper.buildSetWorkspaceBody(aid, wsPath))
        if (!sent) return failOffline("主机未连接，空间调岗指令未发出")
        markSent(key, nowMs)
        uiState.update {
            AgentAdminStyleHelper.applyOptimisticWorkspace(it, aid, wsPath)
                .copy(toastMessage = "已提交空间调岗，活跃 CLI 会话将重置")
        }
        return true
    }

    fun setAgentPlatformAdmin(
        agentId: String,
        enabled: Boolean,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val aid = agentId.trim()
        val st = uiState.value
        if (st.isNonOwner || aid.isEmpty()) return false
        if (st.agents.none { it.id == aid }) return false
        val key = "admin:$aid:$enabled"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，无法变更平台秘书")
        val sent = sendWs("agent.setPlatformAdmin", "", aid, AgentAdminStyleHelper.buildSetPlatformAdminBody(aid, enabled))
        if (!sent) return failOffline("主机未连接，平台秘书指令未发出")
        markSent(key, nowMs)
        val toast = if (enabled) "已任命为平台秘书" else "已撤销平台秘书权限"
        uiState.update { AgentAdminStyleHelper.applyOptimisticPlatformAdmin(it, aid, enabled).copy(toastMessage = toast) }
        return true
    }

    fun copyWorkspaceStyle(
        sourceWorkspaceId: String,
        targetWorkspaceId: String,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val src = sourceWorkspaceId.trim(); val dst = targetWorkspaceId.trim()
        val st = uiState.value
        if (st.isNonOwner || src.isEmpty() || dst.isEmpty() || src == dst) return false
        val key = "style:$src:$dst"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，无法复制风格记忆")
        val sent = sendWs("workspace.copyStyle", "", "", AgentAdminStyleHelper.buildCopyStyleBody(src, dst))
        if (!sent) return failOffline("主机未连接，复制风格指令未发出")
        markSent(key, nowMs)
        uiState.update { it.copy(toastMessage = "正在从所选空间复制风格记忆…") }
        return true
    }

    companion object {
        const val THROTTLE_MS = 1500L
    }
}
