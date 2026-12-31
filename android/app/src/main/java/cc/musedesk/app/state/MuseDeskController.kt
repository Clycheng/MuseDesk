package cc.musedesk.app.state

import android.content.Context
import cc.musedesk.app.MuseDeskNotificationHelper
import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.MainTab
import cc.musedesk.app.core.OutgoingImageAttachment
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ScheduleSheetActions
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.core.WorkspaceDocsSheetActions
import cc.musedesk.app.core.WorkspaceDocsState
import cc.musedesk.app.core.WorkspaceRulesState
import cc.musedesk.app.core.WorkspaceSearchState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.data.AppPreferences
import cc.musedesk.app.data.MuseDeskApiClient
import cc.musedesk.app.data.MuseDeskWsClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.UUID

/**
 * Central state coordinator bridging REST actions, OkHttp WebSocket, cache, TTS hook, and notifications.
 */
class MuseDeskController(
    context: Context,
    private val onAutoSpeakSummary: (String, String) -> Unit
) {

    private val appContext = context.applicationContext
    private val prefs = AppPreferences(appContext)
    private val api = MuseDeskApiClient()
    private val notifications = MuseDeskNotificationHelper(appContext)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val readSyncTracker = ReadSyncTracker()

    private val _uiState = MutableStateFlow(ControllerActionHelpers.hydrateFromCache(prefs))
    val uiState: StateFlow<MuseDeskUiState> = _uiState.asStateFlow()

    @Volatile
    var isAppInForeground: Boolean = true

    private val wsClient: MuseDeskWsClient = MuseDeskWsClient(
        okHttpClient = api.okHttpClient,
        onEnvelope = { env -> scope.launch { coordinator.handleEnvelope(env, isAppInForeground) } },
        onStateChanged = { conn, notice -> scope.launch { handleWsState(conn, notice) } }
    )
    internal val rest = MuseDeskRestActions(scope, api, prefs, _uiState, ::selectHost, ::showToast, ::clearActiveHostConnection)
    private val searchSchedules = SearchAndSchedulesActions(scope, wsClient::send, _uiState, ::showToast)
    private val docsActions = WorkspaceDocsActions(scope, wsClient::send, _uiState)
    private val maintenanceActions = HostMaintenanceActions(scope, wsClient::send, _uiState)
    private val nodeUpgradeActions = NodeUpgradeActions(scope, wsClient::send, _uiState)
    private val teamCreateActions = TeamCreateActions(scope, wsClient::send, _uiState)
    val memoryActions = ThreadMemoryActions(scope, wsClient::send, _uiState)
    val agentControl = AgentControlActions(wsClient::send, _uiState)
    val diffActions = WorkspaceDiffActions(scope, wsClient::send, _uiState)
    val accountPoolActions = AccountPoolActions(scope, wsClient::send, _uiState)
    val rulesActions = WorkspaceRulesActions(scope, wsClient::send, _uiState)
    val filesActions = WorkspaceFilesActions(scope, wsClient::send, _uiState)
    val workspaceConfigActions = WorkspaceConfigActions(scope, wsClient::send, agentControl::loadEngines, _uiState)
    private var wsCreateTimeoutJob: Job? = null

    private val coordinator: ControllerEnvelopeAndThreadCoordinator = ControllerEnvelopeAndThreadCoordinator(
        _uiState, readSyncTracker, wsClient::send, wsClient::sendThreadMessage,
        prefs::saveCachedHostStateJson, prefs::setReadCursors, prefs::setSelectedWorkspaceId,
        ::showToast, onAutoSpeakSummary, notifications::showBackgroundNotification,
        EnvelopeSettledCallbacks(
            searchSchedules::onSearchEnvelopeSettled, searchSchedules::onScheduleActionSettled, searchSchedules::onHubImportSettled,
            docsActions::onDocListSettled, docsActions::onDocReadSettled, docsActions::onDocSaveSettled,
            maintenanceActions::onSettled, nodeUpgradeActions::onProgressReceived,
            { if (nodeUpgradeActions.completeAfterReconnectIfRestarting()) rest.refreshHosts(autoConnect = false) },
            teamCreateActions::onSettled, memoryActions::onHandoffSettled, diffActions::onDiffSettled, diffActions::onCommitSettled,
            accountPoolActions::onAccountsStateSettled, accountPoolActions::onActionResultSettled,
            rulesActions::onSettled, filesActions::onSettled, workspaceConfigActions::onSettled,
            teamCreateActions::onGlobalError, ::cancelWsCreateJob
        )
    )

    init {
        if (_uiState.value.isLoggedIn) rest.bootstrapSession()
    }

    fun loginWithEmail(serverUrl: String, email: String, password: String) = rest.loginWithEmail(serverUrl, email, password)
    fun registerWithEmail(serverUrl: String, email: String, password: String, displayName: String) = rest.registerWithEmail(serverUrl, email, password, displayName)
    fun loginSelfHosted(serverUrl: String, accessToken: String) = rest.loginSelfHosted(serverUrl, accessToken)
    fun refreshHosts(autoConnect: Boolean = false) = rest.refreshHosts(autoConnect)
    fun loadTeamAccess() = rest.loadTeamAccess()
    fun createTeamInvite(scopeType: String, scopeId: String, scopeName: String, accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE) = rest.createTeamInvite(scopeType, scopeId, scopeName, accessMode)
    fun revokeTeamInvite(inviteId: String) = rest.revokeTeamInvite(inviteId)
    fun removeTeamMember(memberId: String, wipeTenantData: Boolean = false) = rest.removeTeamMember(memberId, wipeTenantData)
    fun updateTeamMemberScope(memberId: String, scopeType: String, scopeId: String, scopeName: String, onResult: (Boolean, String) -> Unit = { _, _ -> }) = rest.updateTeamMemberScope(memberId, scopeType, scopeId, scopeName, onResult)
    fun checkVersionUpdate(silent: Boolean = false) = rest.checkVersionUpdate(silent)

    fun selectHost(hostId: String) {
        val s = _uiState.value
        val host = s.hosts.firstOrNull { it.id == hostId } ?: return
        prefs.setActiveHostId(host.id); prefs.setSelectedWorkspaceId("all")
        cancelAllActionJobs(includeNodeUpgrade = true); readSyncTracker.reset()
        val cachedSnap = prefs.getCachedHostStateJson(host.id)?.let { ProtocolParser.parseHostState(it) }
        val (hostReadIds, hostReadTs) = ReadSyncHelper.mergeReadCursors(emptyMap(), emptyMap(), cachedSnap?.readCursors.orEmpty())
        _uiState.update { st -> ControllerActionHelpers.applyHostSwitch(st, host, cachedSnap, hostReadIds, hostReadTs) }
        prefs.setReadCursors(host.id, hostReadIds, hostReadTs)
        wsClient.connect(s.serverUrl, host.id, s.authToken, host.membershipId)
    }

    fun reconnectWs() {
        val s = _uiState.value
        val host = s.activeHost ?: return
        if (s.wsState == WsConnState.REVOKED) { rest.refreshHosts(autoConnect = true); return }
        wsClient.connect(s.serverUrl, host.id, s.authToken, host.membershipId)
    }

    fun onForegroundChanged(foreground: Boolean) {
        isAppInForeground = foreground
        val s = _uiState.value
        if (foreground && s.isLoggedIn && s.wsState != WsConnState.REVOKED) {
            wsClient.reconnectIfNeeded()
            if (s.wsState == WsConnState.CONNECTED) s.openThreadId?.let { coordinator.sendCatchUpIfNeeded(it) }
        }
    }

    fun selectTab(tab: MainTab) = _uiState.update { it.copy(activeTab = tab) }
    fun setSearchQuery(q: String) = _uiState.update { it.copy(searchQuery = q) }
    fun clearToast() = _uiState.update { it.copy(toastMessage = "") }
    fun showToast(msg: String) = _uiState.update { it.copy(toastMessage = msg) }

    fun selectWorkspace(wsId: String) {
        searchSchedules.cancelSearchJobs(); docsActions.cancelAllJobs(); rulesActions.cancelAllJobs(); prefs.setSelectedWorkspaceId(wsId)
        _uiState.update { it.copy(selectedWorkspaceId = wsId, searchQuery = "", searchState = WorkspaceSearchState(), docsState = WorkspaceDocsState(), rulesState = WorkspaceRulesState()) }
    }

    fun createWorkspace(name: String, switchActive: Boolean = true): String? {
        val st = _uiState.value; val cleanName = name.trim()
        val fail: (String) -> String? = { msg -> _uiState.update { it.copy(workspaceCreating = false, workspaceCreateError = msg, pendingWorkspaceCreateReqId = "") }; showToast(msg); null }
        if (st.isSharedMember) return fail("仅主机所有者可新建工作区")
        if (cleanName.isEmpty()) return fail("请输入空间名称")
        if (st.wsState != WsConnState.CONNECTED) return fail("主机未连接，无法创建空间")
        val reqId = "wsc_${UUID.randomUUID().toString().take(12)}"; cancelWsCreateJob()
        _uiState.update { it.copy(workspaceCreating = true, workspaceCreateError = "", pendingWorkspaceCreateReqId = reqId, pendingWorkspaceCreateSwitchActive = switchActive) }
        if (!wsClient.send("workspace.create", "", "", WorkspaceCreateHelper.buildCreateWorkspaceBody(reqId, cleanName))) return fail("主机未连接，创建请求未发出")
        wsCreateTimeoutJob = scope.launch { delay(10_000L); _uiState.update { WorkspaceCreateHelper.applyWorkspaceCreateTimeout(it, reqId) } }
        return reqId
    }
    private fun cancelWsCreateJob() { wsCreateTimeoutJob?.cancel(); wsCreateTimeoutJob = null }
    fun workspaceDocsSheetActions() = WorkspaceDocsSheetActions(docsActions::loadWorkspaceDocs, docsActions::readWorkspaceDoc, docsActions::closeWorkspaceDoc, { t, c, p -> docsActions.saveWorkspaceDoc(t, c, p) }, { id, p -> docsActions.pinWorkspaceDoc(id, p) }, docsActions::clearSaveError)
    fun updateWorkspaceSearch(query: String) = searchSchedules.updateWorkspaceSearch(query)
    fun clearWorkspaceSearch() = searchSchedules.clearWorkspaceSearch()
    fun scheduleSheetActions() = ScheduleSheetActions(searchSchedules::loadSchedules, searchSchedules::toggleSchedule, searchSchedules::runScheduleNow, { searchSchedules.upsertSchedule(it) }, { searchSchedules.deleteSchedule(it) }, searchSchedules::clearScheduleSaveError)
    fun importHubBundle(bundleJson: JSONObject, workspaceId: String) = searchSchedules.importHubBundle(bundleJson, workspaceId)
    fun requestMaintenanceStatus() = maintenanceActions.requestStatus()
    fun runMaintenanceDryRun(includeDevCaches: Boolean = false) = maintenanceActions.runDryRun(includeDevCaches)
    fun runMaintenanceClean() = maintenanceActions.runClean()
    fun updateMaintenanceAutoEnabled(enabled: Boolean) = maintenanceActions.updateAutoEnabled(enabled)
    fun triggerNodeUpgrade() = nodeUpgradeActions.triggerUpgrade()
    fun resetNodeUpgrade() = nodeUpgradeActions.reset()
    fun createAgent(name: String, role: String) = teamCreateActions.createAgent(name, role)
    fun createGroup(name: String, memberIds: List<String>) = teamCreateActions.createGroup(name, memberIds)
    fun clearTeamCreateError() = teamCreateActions.clearError()
    fun updateAgent(agentId: String, name: String, role: String) = teamCreateActions.updateAgent(agentId, name, role)
    fun deleteAgent(agentId: String) = teamCreateActions.deleteAgent(agentId)
    fun renameGroup(threadId: String, newName: String) = teamCreateActions.renameGroup(threadId, newName)
    fun updateGroupMember(threadId: String, action: String, agentId: String) = teamCreateActions.updateGroupMember(threadId, action, agentId)
    fun deleteGroup(threadId: String) = teamCreateActions.deleteGroup(threadId)
    fun setAutoTtsEnabled(enabled: Boolean) { prefs.setAutoTtsEnabled(enabled); _uiState.update { it.copy(autoTtsEnabled = enabled) } }
    fun setThemeMode(mode: ThemeMode) { prefs.setThemeMode(mode); _uiState.update { it.copy(themeMode = mode) } }
    fun togglePinThread(threadId: String) {
        val next = _uiState.value.pinnedThreadIds.let { if (it.contains(threadId)) it - threadId else it + threadId }
        prefs.setPinnedThreadIds(next); _uiState.update { it.copy(pinnedThreadIds = next) }
    }

    fun markThreadRead(threadId: String) = coordinator.markThreadRead(threadId)
    fun openThread(threadId: String) = coordinator.openThread(threadId)
    fun openOrStartDmWithAgent(agentId: String) = coordinator.openOrStartDmWithAgent(agentId)
    fun closeThread() = _uiState.update { it.copy(openThreadId = null) }
    fun loadOlderMessages(threadId: String) = coordinator.loadOlderMessages(threadId)
    fun requestFullMessageBody(threadId: String, dbId: Long) = coordinator.requestFullMessageBody(threadId, dbId)
    fun sendMessage(threadId: String, text: String, voiceOrigin: Boolean, attachments: List<OutgoingImageAttachment> = emptyList()) = coordinator.sendMessage(threadId, text, voiceOrigin, attachments)
    fun answerApproval(card: ApprovalCardItem, approve: Boolean) = coordinator.answerApproval(card, approve)

    fun logout() {
        cancelAllActionJobs(includeNodeUpgrade = true); wsClient.disconnect(emitIdle = true); readSyncTracker.reset(); prefs.clearSession()
        _uiState.value = MuseDeskUiState(serverUrl = prefs.getServerUrl(), autoTtsEnabled = prefs.isAutoTtsEnabled(), themeMode = prefs.getThemeMode())
    }
    fun destroy() { cancelAllActionJobs(includeNodeUpgrade = true); wsClient.disconnect(emitIdle = false); scope.cancel() }

    private fun cancelAllActionJobs(includeNodeUpgrade: Boolean) {
        searchSchedules.cancelAllJobs(); docsActions.cancelAllJobs(); maintenanceActions.cancelJob(); teamCreateActions.cancelJob(); memoryActions.cancelJobs(); diffActions.cancelAllJobs(); accountPoolActions.cancelAllJobs(); rulesActions.cancelAllJobs(); filesActions.cancelAllJobs(); workspaceConfigActions.cancelAllJobs(); cancelWsCreateJob()
        if (includeNodeUpgrade) { nodeUpgradeActions.cancelJobs(); rest.cancelHostManageJobs() } else nodeUpgradeActions.cancelResponseTimeoutOnly()
    }
    private fun clearActiveHostConnection() { cancelAllActionJobs(true); wsClient.disconnect(emitIdle = true); readSyncTracker.reset() }
    private fun handleWsState(conn: WsConnState, notice: String?) {
        if (conn == WsConnState.CONNECTED) readSyncTracker.onConnected() else cancelAllActionJobs(includeNodeUpgrade = false)
        _uiState.update { st ->
            val next = ControllerActionHelpers.applyWsStateChange(st, conn, notice)
            if (conn != WsConnState.CONNECTED) WorkspaceCreateHelper.clearPendingOnDisconnect(next) else next
        }
    }
}
