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
 * WebSocket coordinator for creating custom AI agents (`agent.create`) and group chats (`group.create`)
 * on Android (`US-03A14`). Allowed for Owner and `isolated_tenant` members; blocked for `shared_scope`.
 */
internal class TeamCreateActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var timeoutJob: Job? = null

    fun cancelJob() {
        timeoutJob?.cancel()
        timeoutJob = null
    }

    fun onSettled() = cancelJob()

    fun clearError() {
        uiState.update { it.copy(teamCreateState = it.teamCreateState.copy(error = "")) }
    }

    fun onGlobalError(message: String) {
        val cur = uiState.value.teamCreateState
        if (!cur.isBusy) return
        cancelJob()
        val clean = message.trim().ifBlank { "操作被宿主机拒绝，请检查权限或代理 API 引擎" }
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(creatingAgent = false, creatingGroup = false, error = clean))
        }
    }

    fun updateAgent(agentId: String, name: String, role: String) {
        val st = uiState.value
        if (st.isSharedScopeMember) return
        val cleanName = name.trim()
        if (agentId.isBlank() || cleanName.isEmpty()) return
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法保存员工修改") }
            return
        }
        val sent = sendWs("agent.update", "", agentId, TeamCreateHelper.buildUpdateAgentBody(agentId, cleanName, role))
        uiState.update { it.copy(toastMessage = if (sent) "已更新员工「$cleanName」" else "主机未连接，更新未发出") }
    }

    fun deleteAgent(agentId: String) {
        val st = uiState.value
        if (st.isSharedScopeMember) return
        val ag = st.agents.firstOrNull { it.id == agentId } ?: return
        if (ag.isPlatformAdmin) {
            uiState.update { it.copy(toastMessage = "平台秘书为系统常驻角色，不可删除") }
            return
        }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法删除员工") }
            return
        }
        val sent = sendWs("agent.delete", "", agentId, TeamCreateHelper.buildDeleteAgentBody(agentId))
        uiState.update { it.copy(toastMessage = if (sent) "已删除员工「${ag.name}」" else "主机未连接，删除未发出") }
    }

    fun renameGroup(threadId: String, newName: String) {
        val st = uiState.value
        if (st.isSharedScopeMember) return
        val clean = newName.trim()
        if (threadId.isBlank() || clean.isEmpty()) return
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法修改群名") }
            return
        }
        val sent = sendWs("group.update", threadId, "", TeamCreateHelper.buildUpdateGroupBody("rename", clean))
        uiState.update { it.copy(toastMessage = if (sent) "已修改群名为「$clean」" else "主机未连接，改名未发出") }
    }

    fun updateGroupMember(threadId: String, action: String, agentId: String) {
        val st = uiState.value
        if (st.isSharedScopeMember) return
        if (threadId.isBlank() || agentId.isBlank()) return
        val group = st.threads.firstOrNull { it.id == threadId }
        if (action == "remove" && group != null && agentId == group.leadAgentId) {
            uiState.update { it.copy(toastMessage = "不可直接移出当前组长，请先转移组长") }
            return
        }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，群成员变更未发出") }
            return
        }
        val sent = sendWs("group.update", threadId, "", TeamCreateHelper.buildUpdateGroupBody(action, agentId))
        if (!sent) uiState.update { it.copy(toastMessage = "主机未连接，群成员变更未发出") }
    }

    fun deleteGroup(threadId: String) {
        val st = uiState.value
        if (st.isSharedScopeMember || threadId.isBlank()) return
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法解散群聊") }
            return
        }
        val sent = sendWs("group.delete", threadId, "", JSONObject())
        uiState.update { it.copy(toastMessage = if (sent) "已解散协作群聊" else "主机未连接，解散未发出") }
    }

    fun createAgent(name: String, role: String) {
        val st = uiState.value
        if (st.isSharedScopeMember) return
        if (st.teamCreateState.isBusy) return
        val cleanName = name.trim()
        if (cleanName.isEmpty()) {
            setError("请输入 AI 员工名称")
            return
        }
        if (st.wsState != WsConnState.CONNECTED) {
            setError("主机未连接，无法雇佣 AI 员工")
            return
        }
        val wsPath = TeamCreateHelper.resolveTargetWorkspacePath(st.selectedWorkspaceId, st.workspaces)
        val body = TeamCreateHelper.buildCreateAgentBody(cleanName, role.trim().ifBlank { "全能助手" }, wsPath, engine = "")
        cancelJob()
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(creatingAgent = true, error = ""))
        }
        val sent = sendWs("agent.create", "", "", body)
        if (!sent) {
            uiState.update {
                it.copy(teamCreateState = it.teamCreateState.copy(creatingAgent = false, error = "主机未连接，创建请求未发出"))
            }
            return
        }
        timeoutJob = scope.launch {
            delay(12_000L)
            uiState.update { TeamCreateHelper.applyTimeout(it, isAgent = true) }
        }
    }

    fun createGroup(name: String, memberIds: List<String>) {
        val st = uiState.value
        if (st.isSharedScopeMember) return
        if (st.teamCreateState.isBusy) return
        val cleanName = name.trim()
        val cleanMembers = memberIds.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        if (cleanName.isEmpty()) {
            setError("请输入协作群名称")
            return
        }
        if (cleanMembers.size < 2) {
            setError("请至少选择 2 位 AI 员工建群")
            return
        }
        if (st.wsState != WsConnState.CONNECTED) {
            setError("主机未连接，无法创建协作群")
            return
        }
        val wsPath = TeamCreateHelper.resolveTargetWorkspacePath(st.selectedWorkspaceId, st.workspaces)
        val body = TeamCreateHelper.buildCreateGroupBody(cleanName, cleanMembers, cleanMembers.first(), wsPath)
        cancelJob()
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(creatingGroup = true, error = ""))
        }
        val sent = sendWs("group.create", "", "", body)
        if (!sent) {
            uiState.update {
                it.copy(teamCreateState = it.teamCreateState.copy(creatingGroup = false, error = "主机未连接，建群请求未发出"))
            }
            return
        }
        timeoutJob = scope.launch {
            delay(12_000L)
            uiState.update { TeamCreateHelper.applyTimeout(it, isAgent = false) }
        }
    }

    private fun setError(msg: String) {
        uiState.update { it.copy(teamCreateState = it.teamCreateState.copy(error = msg)) }
    }
}
