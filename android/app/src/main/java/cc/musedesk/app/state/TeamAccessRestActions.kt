package cc.musedesk.app.state

import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.TeamManagementHelper
import cc.musedesk.app.data.MuseDeskApiClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal fun resolveChosenActiveHostId(hosts: List<HostSummary>, currentActiveHostId: String): String = when {
    hosts.any { it.id == currentActiveHostId } -> currentActiveHostId
    else -> hosts.firstOrNull { it.isOnline }?.id ?: hosts.firstOrNull()?.id.orEmpty()
}

internal fun validateTeamScopeUpdatePrecheck(
    isNonOwner: Boolean,
    authToken: String,
    memberId: String,
    scopeType: String,
    scopeId: String
): String? = when {
    isNonOwner -> "仅主机所有者可调整成员授权范围"
    authToken.isBlank() || memberId.isBlank() -> "当前会话无效，请重新登录后重试"
    else -> TeamManagementHelper.validateScopeTarget(scopeType, scopeId)
}

/**
 * Owner-only team collaboration REST actions extracted from [MuseDeskRestActions].
 */
internal class TeamAccessRestActions(
    private val scope: CoroutineScope,
    private val api: MuseDeskApiClient,
    private val uiState: MutableStateFlow<MuseDeskUiState>,
    private val onToast: (String) -> Unit
) {
    fun loadTeamAccess() {
        val s = uiState.value
        if (s.activeHostId.isBlank() || s.authToken.isBlank() || s.isNonOwner) return
        scope.launch {
            uiState.update { it.copy(teamLoading = true) }
            val res = api.listTeamAccess(s.serverUrl, s.authToken, s.activeHostId)
            if (res.ok && res.data != null) {
                val (invites, members, max) = res.data
                uiState.update {
                    it.copy(teamInvites = invites, teamMembers = members, teamMaxMembers = max, teamLoading = false)
                }
            } else {
                uiState.update { it.copy(teamLoading = false, toastMessage = res.error) }
            }
        }
    }

    fun createTeamInvite(
        scopeType: String,
        scopeId: String,
        scopeName: String,
        accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE
    ) {
        val s = uiState.value
        if (s.activeHostId.isBlank() || s.authToken.isBlank() || s.isNonOwner) return
        scope.launch {
            uiState.update { it.copy(teamLoading = true, lastCreatedInviteUrl = "") }
            val res = api.createTeamInvite(s.serverUrl, s.authToken, s.activeHostId, scopeType, scopeId, scopeName, accessMode = accessMode)
            if (res.ok && res.data != null) {
                uiState.update { it.copy(lastCreatedInviteUrl = res.data.inviteUrl, teamLoading = false, toastMessage = "已生成邀请链接") }
                loadTeamAccess()
            } else {
                uiState.update { it.copy(teamLoading = false, toastMessage = res.error) }
            }
        }
    }

    fun revokeTeamInvite(inviteId: String) {
        val s = uiState.value
        if (s.authToken.isBlank() || s.isNonOwner) return
        scope.launch {
            val res = api.revokeTeamInvite(s.serverUrl, s.authToken, inviteId)
            if (res.ok) {
                onToast("已撤销邀请链接")
                loadTeamAccess()
            } else {
                onToast(res.error)
            }
        }
    }

    fun removeTeamMember(memberId: String, wipeTenantData: Boolean = false) {
        val s = uiState.value
        if (s.authToken.isBlank() || s.isNonOwner) return
        scope.launch {
            val res = api.removeTeamMember(s.serverUrl, s.authToken, memberId, wipeTenantData)
            if (res.ok) {
                onToast(if (wipeTenantData) "已移出成员并触发清空其隔离区数据" else "已移出成员并即时断开连接")
                loadTeamAccess()
            } else {
                onToast(res.error)
            }
        }
    }

    fun updateTeamMemberScope(
        memberId: String,
        scopeType: String,
        scopeId: String,
        scopeName: String,
        onResult: (ok: Boolean, error: String) -> Unit = { _, _ -> }
    ) {
        val s = uiState.value
        val precheckErr = validateTeamScopeUpdatePrecheck(s.isNonOwner, s.authToken, memberId, scopeType, scopeId)
        if (precheckErr != null) {
            if (s.isNonOwner || (s.authToken.isNotBlank() && memberId.isNotBlank())) onToast(precheckErr)
            onResult(false, precheckErr)
            return
        }
        scope.launch {
            uiState.update { it.copy(teamLoading = true) }
            val res = api.updateTeamMemberScope(s.serverUrl, s.authToken, memberId, scopeType, scopeId, scopeName)
            if (res.ok) {
                onToast("已更新授权范围，对方将自动重连生效")
                onResult(true, "")
                loadTeamAccess()
            } else {
                val err = res.error.ifBlank { "更新授权范围失败，请稍后重试" }
                uiState.update { it.copy(teamLoading = false, toastMessage = err) }
                onResult(false, err)
            }
        }
    }
}
