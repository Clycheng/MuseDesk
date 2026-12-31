package cc.musedesk.app.state

import cc.musedesk.app.BuildConfig
import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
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
    private val teamAccess = TeamAccessRestActions(scope, api, uiState, onToast)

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
                    it.copy(serverUrl = cleanUrl, authToken = res.data.token, user = res.data.user, authLoading = false, authError = "")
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
                    it.copy(serverUrl = cleanUrl, authToken = res.data.token, user = res.data.user, authLoading = false, authError = "")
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
                        serverUrl = cleanUrl, authToken = accessToken.trim(),
                        user = UserIdentity("self", "", "自托管用户"), hosts = hostsRes.data,
                        authLoading = false, authError = ""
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
                val chosenId = resolveChosenActiveHostId(hosts, s.activeHostId)
                uiState.update { it.copy(hosts = hosts, activeHostId = chosenId) }
                if (autoConnect && chosenId.isNotBlank()) onSelectHost(chosenId)
            }
        }
    }

    fun loadTeamAccess() = teamAccess.loadTeamAccess()

    fun createTeamInvite(
        scopeType: String,
        scopeId: String,
        scopeName: String,
        accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE
    ) = teamAccess.createTeamInvite(scopeType, scopeId, scopeName, accessMode)

    fun revokeTeamInvite(inviteId: String) = teamAccess.revokeTeamInvite(inviteId)

    fun removeTeamMember(memberId: String, wipeTenantData: Boolean = false) =
        teamAccess.removeTeamMember(memberId, wipeTenantData)

    fun updateTeamMemberScope(
        memberId: String,
        scopeType: String,
        scopeId: String,
        scopeName: String,
        onResult: (ok: Boolean, error: String) -> Unit = { _, _ -> }
    ) = teamAccess.updateTeamMemberScope(memberId, scopeType, scopeId, scopeName, onResult)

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
