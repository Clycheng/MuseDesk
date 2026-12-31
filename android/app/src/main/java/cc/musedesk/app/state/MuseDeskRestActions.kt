package cc.musedesk.app.state

import cc.musedesk.app.BuildConfig
import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.core.TeamManagementHelper
import cc.musedesk.app.core.UserIdentity
import cc.musedesk.app.data.AppPreferences
import cc.musedesk.app.data.MuseDeskApiClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Auth, host-list, version-check, and team-collaboration REST actions decoupled from [MuseDeskController].
 */
class MuseDeskRestActions(
    private val scope: CoroutineScope,
    private val api: MuseDeskApiClient,
    private val prefs: AppPreferences,
    private val uiState: MutableStateFlow<MuseDeskUiState>,
    private val onSelectHost: (String) -> Unit,
    private val onToast: (String) -> Unit,
    private val onClearActiveHost: () -> Unit = {}
) {

    val hostManage = HostManageActions(
        scope, uiState, api::createPairCode, api::listHosts, api::deleteHost,
        prefs::saveCachedHostsJson, prefs::clearHostCache, prefs::setActiveHostId,
        onSelectHost, onClearActiveHost, onToast,
        previewInviteCall = api::previewTeamInvite,
        acceptInviteCall = api::acceptTeamInvite
    )
    fun cancelHostManageJobs() = hostManage.cancelPairPolling()

    fun loginWithEmail(serverUrl: String, email: String, password: String) {
        val cleanUrl = ServerUrlValidator.toApiBaseUrl(serverUrl)
        if (cleanUrl == null) {
            uiState.update { it.copy(authError = "服务器地址不合法（公网仅支持 https://）") }
            return
        }
        scope.launch {
            uiState.update { it.copy(authLoading = true, authError = "") }
            val res = api.login(cleanUrl, email, password)
            if (res.ok && res.data != null) {
                prefs.setServerUrl(cleanUrl)
                prefs.setAuthToken(res.data.token)
                res.rawJson?.optJSONObject("user")?.let { prefs.saveCachedUserJson(it) }
                uiState.update {
                    it.copy(
                        serverUrl = cleanUrl,
                        authToken = res.data.token,
                        user = res.data.user,
                        authLoading = false,
                        authError = ""
                    )
                }
                refreshHosts(autoConnect = true)
            } else {
                uiState.update { it.copy(authLoading = false, authError = res.error.ifBlank { "登录失败" }) }
            }
        }
    }

    fun registerWithEmail(serverUrl: String, email: String, password: String, displayName: String) {
        val cleanUrl = ServerUrlValidator.toApiBaseUrl(serverUrl)
        if (cleanUrl == null) {
            uiState.update { it.copy(authError = "服务器地址不合法（公网仅支持 https://）") }
            return
        }
        scope.launch {
            uiState.update { it.copy(authLoading = true, authError = "") }
            val res = api.register(cleanUrl, email, password, displayName)
            if (res.ok && res.data != null) {
                prefs.setServerUrl(cleanUrl)
                prefs.setAuthToken(res.data.token)
                res.rawJson?.optJSONObject("user")?.let { prefs.saveCachedUserJson(it) }
                uiState.update {
                    it.copy(
                        serverUrl = cleanUrl,
                        authToken = res.data.token,
                        user = res.data.user,
                        authLoading = false,
                        authError = ""
                    )
                }
                refreshHosts(autoConnect = true)
            } else {
                uiState.update { it.copy(authLoading = false, authError = res.error.ifBlank { "注册失败" }) }
            }
        }
    }

    fun loginSelfHosted(serverUrl: String, accessToken: String) {
        val cleanUrl = ServerUrlValidator.toApiBaseUrl(serverUrl)
        if (cleanUrl == null) {
            uiState.update { it.copy(authError = "自托管地址不合法（公网须 https://，局域网可用 http://）") }
            return
        }
        scope.launch {
            uiState.update { it.copy(authLoading = true, authError = "") }
            val hostsRes = api.listHosts(cleanUrl, accessToken.trim())
            if (hostsRes.ok && hostsRes.data != null) {
                prefs.setServerUrl(cleanUrl)
                prefs.setAuthToken(accessToken.trim())
                hostsRes.rawJson?.let { prefs.saveCachedHostsJson(it) }
                uiState.update {
                    it.copy(
                        serverUrl = cleanUrl,
                        authToken = accessToken.trim(),
                        user = UserIdentity("self", "", "自托管用户"),
                        hosts = hostsRes.data,
                        authLoading = false,
                        authError = ""
                    )
                }
                val target = hostsRes.data.firstOrNull { it.isOnline } ?: hostsRes.data.firstOrNull()
                if (target != null) onSelectHost(target.id)
            } else {
                uiState.update { it.copy(authLoading = false, authError = hostsRes.error.ifBlank { "无法连接自托管节点" }) }
            }
        }
    }

    fun bootstrapSession() {
        val s = uiState.value
        if (s.authToken.isBlank()) return
        scope.launch {
            val meRes = api.fetchMe(s.serverUrl, s.authToken)
            if (meRes.ok && meRes.data != null) {
                meRes.rawJson?.let { prefs.saveCachedUserJson(it) }
                uiState.update { it.copy(user = meRes.data) }
            }
            refreshHosts(autoConnect = true)
        }
    }

    fun refreshHosts(autoConnect: Boolean = false) {
        val s = uiState.value
        if (s.authToken.isBlank()) return
        scope.launch {
            val res = api.listHosts(s.serverUrl, s.authToken)
            if (res.ok && res.data != null) {
                res.rawJson?.let { prefs.saveCachedHostsJson(it) }
                val hosts = res.data
                val chosenId = when {
                    hosts.any { it.id == s.activeHostId } -> s.activeHostId
                    else -> hosts.firstOrNull { it.isOnline }?.id ?: hosts.firstOrNull()?.id.orEmpty()
                }
                uiState.update { it.copy(hosts = hosts, activeHostId = chosenId) }
                if (autoConnect && chosenId.isNotBlank()) onSelectHost(chosenId)
            }
        }
    }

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
        accessMode: String = cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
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
        if (s.isNonOwner) {
            val err = "仅主机所有者可调整成员授权范围"
            onToast(err)
            onResult(false, err)
            return
        }
        if (s.authToken.isBlank() || memberId.isBlank()) {
            onResult(false, "当前会话无效，请重新登录后重试")
            return
        }
        val validationErr = TeamManagementHelper.validateScopeTarget(scopeType, scopeId)
        if (validationErr != null) {
            onToast(validationErr)
            onResult(false, validationErr)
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

    fun checkVersionUpdate(silent: Boolean = false) {
        val s = uiState.value
        scope.launch {
            val res = api.fetchLatestVersion(s.serverUrl)
            if (res.ok && !res.data.isNullOrBlank()) {
                uiState.update {
                    it.copy(
                        latestVersion = res.data,
                        toastMessage = if (silent) it.toastMessage else "云端最新版本：v${res.data}"
                    )
                }
            } else if (!silent) {
                onToast("当前原生版 v${BuildConfig.VERSION_NAME}")
            }
        }
    }
}
