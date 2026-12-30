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
