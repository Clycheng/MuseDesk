package cc.musedesk.app.state

import android.content.Context
import cc.musedesk.app.MuseDeskNotificationHelper
import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.MainTab
import cc.musedesk.app.core.OutgoingImageAttachment
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ScheduleSheetActions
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
import org.json.JSONArray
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

    private val wsClient = MuseDeskWsClient(
        okHttpClient = api.okHttpClient,
        onEnvelope = { env -> scope.launch { handleEnvelope(env) } },
        onStateChanged = { conn, notice -> scope.launch { handleWsState(conn, notice) } }
    )

    internal val rest = MuseDeskRestActions(
        scope = scope,
        api = api,
        prefs = prefs,
        uiState = _uiState,
        onSelectHost = ::selectHost,
        onToast = ::showToast,
        onClearActiveHost = ::clearActiveHostConnection
    )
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

    init {
        if (_uiState.value.isLoggedIn) rest.bootstrapSession()
    }

    fun loginWithEmail(serverUrl: String, email: String, password: String) = rest.loginWithEmail(serverUrl, email, password)
    fun registerWithEmail(serverUrl: String, email: String, password: String, displayName: String) = rest.registerWithEmail(serverUrl, email, password, displayName)
    fun loginSelfHosted(serverUrl: String, accessToken: String) = rest.loginSelfHosted(serverUrl, accessToken)
    fun refreshHosts(autoConnect: Boolean = false) = rest.refreshHosts(autoConnect)
    fun loadTeamAccess() = rest.loadTeamAccess()
    fun createTeamInvite(scopeType: String, scopeId: String, scopeName: String, accessMode: String = cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE) = rest.createTeamInvite(scopeType, scopeId, scopeName, accessMode)
    fun revokeTeamInvite(inviteId: String) = rest.revokeTeamInvite(inviteId)
    fun removeTeamMember(memberId: String, wipeTenantData: Boolean = false) = rest.removeTeamMember(memberId, wipeTenantData)
    fun updateTeamMemberScope(memberId: String, scopeType: String, scopeId: String, scopeName: String, onResult: (Boolean, String) -> Unit = { _, _ -> }) = rest.updateTeamMemberScope(memberId, scopeType, scopeId, scopeName, onResult)
    fun checkVersionUpdate(silent: Boolean = false) = rest.checkVersionUpdate(silent)

    fun selectHost(hostId: String) {
        val s = _uiState.value
        val host = s.hosts.firstOrNull { it.id == hostId } ?: return
        prefs.setActiveHostId(host.id)
        prefs.setSelectedWorkspaceId("all")
        cancelAllActionJobs(includeNodeUpgrade = true)
        readSyncTracker.reset()
        val cachedSnap = prefs.getCachedHostStateJson(host.id)?.let { ProtocolParser.parseHostState(it) }
        val (hostReadIds, hostReadTs) = ReadSyncHelper.mergeReadCursors(emptyMap(), emptyMap(), cachedSnap?.readCursors.orEmpty())
        _uiState.update { st -> ControllerActionHelpers.applyHostSwitch(st, host, cachedSnap, hostReadIds, hostReadTs) }
        prefs.setReadCursors(host.id, hostReadIds, hostReadTs)
        wsClient.connect(s.serverUrl, host.id, s.authToken, host.membershipId)
    }

    fun reconnectWs() {
        val s = _uiState.value
        val host = s.activeHost ?: return
        if (s.wsState == WsConnState.REVOKED) {
            rest.refreshHosts(autoConnect = true)
            return
        }
        wsClient.connect(s.serverUrl, host.id, s.authToken, host.membershipId)
    }

    fun onForegroundChanged(foreground: Boolean) {
        isAppInForeground = foreground
        val s = _uiState.value
        if (foreground && s.isLoggedIn && s.wsState != WsConnState.REVOKED) {
            wsClient.reconnectIfNeeded()
            if (s.wsState == WsConnState.CONNECTED) {
                s.openThreadId?.let { sendCatchUpIfNeeded(it) }
            }
        }
    }

    fun selectTab(tab: MainTab) = _uiState.update { it.copy(activeTab = tab) }
    fun setSearchQuery(q: String) = _uiState.update { it.copy(searchQuery = q) }
    fun clearToast() = _uiState.update { it.copy(toastMessage = "") }
    fun showToast(msg: String) = _uiState.update { it.copy(toastMessage = msg) }

    fun selectWorkspace(wsId: String) {
        searchSchedules.cancelSearchJobs(); docsActions.cancelAllJobs(); rulesActions.cancelAllJobs()
        prefs.setSelectedWorkspaceId(wsId)
        _uiState.update { it.copy(selectedWorkspaceId = wsId, searchQuery = "", searchState = WorkspaceSearchState(), docsState = WorkspaceDocsState(), rulesState = WorkspaceRulesState()) }
    }

    fun createWorkspace(name: String, switchActive: Boolean = true): String? {
        val st = _uiState.value
        val cleanName = name.trim()
        val fail: (String) -> String? = { msg -> _uiState.update { it.copy(workspaceCreating = false, workspaceCreateError = msg, pendingWorkspaceCreateReqId = "") }; showToast(msg); null }
        if (st.isSharedMember) return fail("仅主机所有者可新建工作区")
        if (cleanName.isEmpty()) return fail("请输入空间名称")
        if (st.wsState != WsConnState.CONNECTED) return fail("主机未连接，无法创建空间")
        val reqId = "wsc_${UUID.randomUUID().toString().take(12)}"
        cancelWsCreateJob()
        _uiState.update { it.copy(workspaceCreating = true, workspaceCreateError = "", pendingWorkspaceCreateReqId = reqId, pendingWorkspaceCreateSwitchActive = switchActive) }
        val sent = wsClient.send("workspace.create", "", "", WorkspaceCreateHelper.buildCreateWorkspaceBody(reqId, cleanName))
        if (!sent) return fail("主机未连接，创建请求未发出")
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
        val current = _uiState.value.pinnedThreadIds
        val next = if (current.contains(threadId)) current - threadId else current + threadId
        prefs.setPinnedThreadIds(next)
        _uiState.update { it.copy(pinnedThreadIds = next) }
    }

    fun markThreadRead(threadId: String) {
        val st = _uiState.value
        if (st.threads.none { it.id == threadId }) return
        val (nextIds, nextTs) = ReadSyncHelper.markThreadReadLocal(st, threadId, System.currentTimeMillis())
        prefs.setReadCursors(st.activeHostId, nextIds, nextTs)
        _uiState.update { it.copy(readWatermarks = nextIds, readTimestamps = nextTs) }
        emitMarkReadIfOwner(threadId)
    }

    fun openThread(threadId: String) {
        val st = _uiState.value
        val th = st.threads.firstOrNull { it.id == threadId }
        val (nextIds, nextTs) = ReadSyncHelper.markThreadReadLocal(st, threadId)
        prefs.setReadCursors(st.activeHostId, nextIds, nextTs)
        val fetchBody = th?.let { ReadSyncHelper.buildCatchUpFetchBody(it).second }
            ?: JSONObject().put("threadId", threadId).put("limit", 40)
        val sent = wsClient.send("thread.messages.fetch", threadId, "", fetchBody)
        _uiState.update {
            it.copy(
                openThreadId = threadId,
                readWatermarks = nextIds,
                readTimestamps = nextTs,
                loadingThreadIds = if (sent) it.loadingThreadIds + threadId else it.loadingThreadIds - threadId
            )
        }
        emitMarkReadIfOwner(threadId)
    }

    fun openOrStartDmWithAgent(agentId: String) {
        if (_uiState.value.isSharedMember) {
            showToast("受邀协作模式仅支持在授权群聊中 @该员工")
            return
        }
        val existing = _uiState.value.threads.firstOrNull {
            it.id == "dm-$agentId" || (it.type == "dm" && it.agentId == agentId)
        }
        if (existing != null) {
            openThread(existing.id)
        } else {
            val synced = wsClient.send("host.sync", "", "", JSONObject().put("capabilities", JSONArray().put("paged_history_v1")))
            showToast(if (synced) "正在同步该成员私聊会话，请稍候重试" else "主机未连接，无法同步会话")
        }
    }

    fun closeThread() = _uiState.update { it.copy(openThreadId = null) }

    fun loadOlderMessages(threadId: String) {
        val th = _uiState.value.threads.firstOrNull { it.id == threadId } ?: return
        val oldest = th.messages.firstOrNull { it.dbId > 0L }?.dbId ?: return
        if (_uiState.value.loadingThreadIds.contains(threadId)) return
        val sent = wsClient.send(
            "thread.messages.fetch",
            threadId,
            "",
            JSONObject().put("threadId", threadId).put("beforeId", oldest).put("limit", 40)
        )
        if (sent) {
            _uiState.update { it.copy(loadingThreadIds = it.loadingThreadIds + threadId) }
        } else {
            showToast("当前未连接到主机，无法加载更早消息")
        }
    }

    fun requestFullMessageBody(threadId: String, dbId: Long) {
        if (dbId <= 0L) return
        wsClient.send("message.body.fetch", threadId, "", JSONObject().put("threadId", threadId).put("messageId", dbId))
    }

    fun sendMessage(threadId: String, text: String, voiceOrigin: Boolean, attachments: List<OutgoingImageAttachment> = emptyList()) {
        val clean = text.trim()
        if (clean.isEmpty() && attachments.isEmpty()) return
        val clientMsgId = "mob_${UUID.randomUUID().toString().take(12)}"
        val sent = wsClient.sendThreadMessage(threadId, clean, clientMsgId, voiceOrigin, attachments)
        if (!sent) {
            showToast("当前未连接到主机，请稍后重试")
            return
        }
        val nowMs = System.currentTimeMillis()
        _uiState.update { st ->
            ControllerActionHelpers.appendOptimisticUserMessage(st, threadId, clean, attachments.size, clientMsgId, nowMs)
        }
    }

    fun answerApproval(card: ApprovalCardItem, approve: Boolean) {
        if (_uiState.value.isSharedMember) {
            showToast("仅主机所有者可执行审批操作")
            return
        }
        val cmd = ApprovalProtocolHelper.buildApprovalCommand(card, approve)
        if (cmd == null) {
            showToast("草案校验摘要缺失，正在重新同步…")
            requestHostSync()
            return
        }
        val ok = wsClient.send(cmd.type, cmd.threadId, cmd.agentId, cmd.body)
        if (!ok) {
            showToast("主机未连接，操作未发出")
            return
        }
        if (card.kind == ApprovalKind.DRAFT) {
            showToast(if (approve) "已提交草案批准请求…" else "已提交拒绝草案请求…")
        } else {
            _uiState.update { st -> ControllerActionHelpers.removeResolvedApproval(st, card, approve) }
        }
    }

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
    private fun requestHostSync() { wsClient.send("host.sync", "", "", JSONObject().put("capabilities", JSONArray().put("paged_history_v1"))) }

    private fun emitMarkReadIfOwner(threadId: String) {
        val st = _uiState.value
        if (st.isSharedMember) return
        val cmd = ReadSyncHelper.buildMarkReadCommand(st, threadId, readSyncTracker.snapshotLastSent()) ?: return
        if (wsClient.send(cmd.type, cmd.threadId, "", cmd.body)) readSyncTracker.recordMarkReadSent(cmd)
    }

    private fun sendCatchUpIfNeeded(threadId: String) {
        val th = _uiState.value.threads.firstOrNull { it.id == threadId } ?: return
        val (afterId, body) = ReadSyncHelper.buildCatchUpFetchBody(th)
        if (!readSyncTracker.shouldSendCatchUp(threadId, afterId)) return
        wsClient.send("thread.messages.fetch", threadId, "", body)
    }

    private fun handleWsState(conn: WsConnState, notice: String?) {
        if (conn == WsConnState.CONNECTED) readSyncTracker.onConnected() else cancelAllActionJobs(includeNodeUpgrade = false)
        _uiState.update { st ->
            val next = ControllerActionHelpers.applyWsStateChange(st, conn, notice)
            if (conn != WsConnState.CONNECTED) WorkspaceCreateHelper.clearPendingOnDisconnect(next) else next
        }
    }

    private fun handleEnvelope(env: JSONObject) {
        val envType = env.optString("type")
        if (envType == "host.state") {
            env.optJSONObject("body")?.let { prefs.saveCachedHostStateJson(_uiState.value.activeHostId, it) }
        }
        val prevSelectedWsId = _uiState.value.selectedWorkspaceId
        val reduction = WsEnvelopeReducer.reduce(_uiState.value, env)
        _uiState.value = reduction.state
        if (envType == "workspace.search.result") searchSchedules.onSearchEnvelopeSettled(reduction.state.searchState.loading)
        if (envType == "schedules.action.result") searchSchedules.onScheduleActionSettled()
        if (envType == "team.bundle.import.result") searchSchedules.onHubImportSettled()
        if (envType == "doc.list.result") docsActions.onDocListSettled()
        if (envType == "doc.read.result") docsActions.onDocReadSettled(reduction.state.docsState.reading)
        if (envType == "doc.save.result") docsActions.onDocSaveSettled()
        if (HostMaintenanceHelper.isMaintenanceEnvelope(envType)) maintenanceActions.onSettled()
        if (envType == "node.upgrade.progress") nodeUpgradeActions.onProgressReceived(reduction.state.nodeUpgradeState.phase)
        if (envType == "host.state" && nodeUpgradeActions.completeAfterReconnectIfRestarting()) rest.refreshHosts(autoConnect = false)
        if (TeamCreateHelper.isTeamCreateEnvelope(envType)) teamCreateActions.onSettled()
        if (envType == "memory.handoff.result") memoryActions.onHandoffSettled()
        if (envType == "workspace.diff.result") diffActions.onDiffSettled(env.optString("threadId").trim()) else if (envType == "workspace.commit.result") diffActions.onCommitSettled(env.optJSONObject("body")?.optBoolean("ok", false) == true, env.optString("threadId").trim())
        if (envType == "accounts.state") accountPoolActions.onAccountsStateSettled() else if (envType == "accounts.action.result") accountPoolActions.onActionResultSettled()
        if (WorkspaceRulesReducer.isRulesEnvelope(envType)) rulesActions.onSettled(envType, reduction.state.rulesState.loading, reduction.state.rulesState.saving)
        if (WorkspaceFilesReducer.isFilesEnvelope(envType)) filesActions.onSettled(envType, reduction.state.filesState.loading, reduction.state.filesState.reading)
        if (envType == "workspace.updateConfig.result") workspaceConfigActions.onSettled(reduction.state.workspaceConfigState.saving)
        if (envType == "error") teamCreateActions.onGlobalError(reduction.state.toastMessage)
        if (envType == "workspace.create.result") {
            if (!reduction.state.workspaceCreating) cancelWsCreateJob()
            if (reduction.state.selectedWorkspaceId != prevSelectedWsId) prefs.setSelectedWorkspaceId(reduction.state.selectedWorkspaceId)
        }
        if (envType == "host.state" || envType == "thread.read.updated" || reduction.markReadThreadId != null) {
            prefs.setReadCursors(reduction.state.activeHostId, reduction.state.readWatermarks, reduction.state.readTimestamps)
        }
        if (reduction.needsHostSync) requestHostSync()
        reduction.markReadThreadId?.let { emitMarkReadIfOwner(it) }
        reduction.catchUpThreadId?.let { sendCatchUpIfNeeded(it) }
        ControllerActionHelpers.extractAutoSpeakPayload(reduction.state, reduction.completedAiMessage)?.let { (spoken, hint) ->
            onAutoSpeakSummary(spoken, hint)
        }
        if (!isAppInForeground) {
            reduction.notifyTitleBodyThread?.let { (title, body, tid) ->
                notifications.showBackgroundNotification(title, body, tid)
            }
        }
    }
}
