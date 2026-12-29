package cc.musedesk.app.state

import android.content.Context
import cc.musedesk.app.MuseDeskNotificationHelper
import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.MainTab
import cc.musedesk.app.core.MessageDetailsParser
import cc.musedesk.app.core.OutgoingImageAttachment
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.data.AppPreferences
import cc.musedesk.app.data.MuseDeskApiClient
import cc.musedesk.app.data.MuseDeskWsClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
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

    private val _uiState = MutableStateFlow(hydrateFromCache())
    val uiState: StateFlow<MuseDeskUiState> = _uiState.asStateFlow()

    @Volatile
    var isAppInForeground: Boolean = true

    private val wsClient = MuseDeskWsClient(
        okHttpClient = api.okHttpClient,
        onEnvelope = { env -> scope.launch { handleEnvelope(env) } },
        onStateChanged = { conn, notice -> scope.launch { handleWsState(conn, notice) } }
    )

    private val rest = MuseDeskRestActions(
        scope = scope,
        api = api,
        prefs = prefs,
        uiState = _uiState,
        onSelectHost = ::selectHost,
        onToast = ::showToast
    )

    init {
        if (_uiState.value.isLoggedIn) rest.bootstrapSession()
    }

    private fun hydrateFromCache(): MuseDeskUiState {
        val server = prefs.getServerUrl()
        val token = prefs.getAuthToken()
        val user = ProtocolParser.parseUser(prefs.getCachedUserJson())
        val hosts = prefs.getCachedHostsJson()?.let { ProtocolParser.parseHostsList(it) }.orEmpty()
        val activeHostId = prefs.getActiveHostId().ifBlank { hosts.firstOrNull()?.id.orEmpty() }
        val snap = prefs.getCachedHostStateJson(activeHostId)?.let { ProtocolParser.parseHostState(it) }
        val (savedIds, savedTs) = prefs.getReadCursors(activeHostId)
        val (mergedIds, mergedTs) = ReadSyncHelper.mergeReadCursors(savedIds, savedTs, snap?.readCursors.orEmpty())
        return MuseDeskUiState(
            serverUrl = server,
            authToken = token,
            user = user,
            hosts = hosts,
            activeHostId = activeHostId,
            workspaces = snap?.workspaces.orEmpty(),
            selectedWorkspaceId = prefs.getSelectedWorkspaceId(),
            agents = snap?.agents.orEmpty(),
            threads = snap?.threads.orEmpty(),
            approvals = snap?.pendingApprovals.orEmpty(),
            accessRole = snap?.accessRole ?: "owner",
            sharedScope = snap?.sharedScope,
            pinnedThreadIds = prefs.getPinnedThreadIds(),
            readWatermarks = mergedIds,
            readTimestamps = mergedTs,
            autoTtsEnabled = prefs.isAutoTtsEnabled(),
            themeMode = prefs.getThemeMode()
        )
    }

    fun loginWithEmail(serverUrl: String, email: String, password: String) = rest.loginWithEmail(serverUrl, email, password)
    fun registerWithEmail(serverUrl: String, email: String, password: String, displayName: String) = rest.registerWithEmail(serverUrl, email, password, displayName)
    fun loginSelfHosted(serverUrl: String, accessToken: String) = rest.loginSelfHosted(serverUrl, accessToken)
    fun refreshHosts(autoConnect: Boolean = false) = rest.refreshHosts(autoConnect)
    fun loadTeamAccess() = rest.loadTeamAccess()
    fun createTeamInvite(scopeType: String, scopeId: String, scopeName: String) = rest.createTeamInvite(scopeType, scopeId, scopeName)
    fun revokeTeamInvite(inviteId: String) = rest.revokeTeamInvite(inviteId)
    fun removeTeamMember(memberId: String) = rest.removeTeamMember(memberId)
    fun checkVersionUpdate() = rest.checkVersionUpdate()

    fun selectHost(hostId: String) {
        val s = _uiState.value
        val host = s.hosts.firstOrNull { it.id == hostId } ?: return
        prefs.setActiveHostId(host.id)
        prefs.setSelectedWorkspaceId("all")
        readSyncTracker.reset()
        val cachedSnap = prefs.getCachedHostStateJson(host.id)?.let { ProtocolParser.parseHostState(it) }
        val (hostReadIds, hostReadTs) = ReadSyncHelper.mergeReadCursors(emptyMap(), emptyMap(), cachedSnap?.readCursors.orEmpty())
        _uiState.update { st ->
            ReadSyncHelper.clearReadStateForHostSwitch(st).copy(
                activeHostId = host.id,
                wsNotice = "",
                selectedWorkspaceId = "all",
                loadingThreadIds = emptySet(),
                agents = cachedSnap?.agents.orEmpty(),
                threads = cachedSnap?.threads.orEmpty(),
                workspaces = cachedSnap?.workspaces.orEmpty(),
                approvals = cachedSnap?.pendingApprovals.orEmpty(),
                readWatermarks = hostReadIds,
                readTimestamps = hostReadTs,
                accessRole = host.accessRole,
                sharedScope = host.sharedScope
            )
        }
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

    fun selectWorkspace(wsId: String) { prefs.setSelectedWorkspaceId(wsId); _uiState.update { it.copy(selectedWorkspaceId = wsId) } }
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
            val synced = wsClient.send(
                "host.sync",
                "",
                "",
                JSONObject().put("capabilities", JSONArray().put("paged_history_v1"))
            )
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

    fun sendMessage(
        threadId: String,
        text: String,
        voiceOrigin: Boolean,
        attachments: List<OutgoingImageAttachment> = emptyList()
    ) {
        val clean = text.trim()
        if (clean.isEmpty() && attachments.isEmpty()) return
        val clientMsgId = "mob_${UUID.randomUUID().toString().take(12)}"
        val sent = wsClient.sendThreadMessage(threadId, clean, clientMsgId, voiceOrigin, attachments)
        if (!sent) {
            showToast("当前未连接到主机，请稍后重试")
            return
        }
        val user = _uiState.value.user
        val optimistic = ChatMessageItem(
            id = "uc_$clientMsgId",
            from = "user",
            text = clean.ifEmpty { "[已发送 ${attachments.size} 张图片]" },
            ts = System.currentTimeMillis(),
            clientMsgId = clientMsgId,
            senderUserId = user?.id.orEmpty(),
            senderName = user?.label.orEmpty(),
            senderRole = _uiState.value.accessRole
        )
        _uiState.update { st ->
            st.copy(threads = st.threads.map { th ->
                if (th.id != threadId) th
                else th.copy(
                    messages = WsEnvelopeReducer.mergeDedupMessages(th.messages, listOf(optimistic)),
                    needsUser = false,
                    lastMessageAt = optimistic.ts,
                    lastMessageFrom = "user",
                    lastMessagePreview = optimistic.text.take(160)
                )
            })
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
            _uiState.update { st ->
                st.copy(
                    approvals = st.approvals.filterNot { it.id == card.id },
                    toastMessage = if (approve) "已批准执行" else "已拒绝该请求"
                )
            }
        }
    }

    fun logout() {
        wsClient.disconnect(emitIdle = true)
        readSyncTracker.reset()
        prefs.clearSession()
        _uiState.value = MuseDeskUiState(
            serverUrl = prefs.getServerUrl(),
            autoTtsEnabled = prefs.isAutoTtsEnabled(),
            themeMode = prefs.getThemeMode()
        )
    }

    fun destroy() {
        wsClient.disconnect(emitIdle = false)
        scope.cancel()
    }

    private fun requestHostSync() {
        wsClient.send("host.sync", "", "", JSONObject().put("capabilities", JSONArray().put("paged_history_v1")))
    }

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
        if (conn == WsConnState.CONNECTED) readSyncTracker.onConnected()
        _uiState.update { st ->
            val clearLoading = conn != WsConnState.CONNECTED
            st.copy(
                wsState = conn,
                wsNotice = notice.orEmpty(),
                loadingThreadIds = if (clearLoading) emptySet() else st.loadingThreadIds,
                toastMessage = if (conn == WsConnState.REVOKED && !notice.isNullOrBlank()) notice else st.toastMessage
            )
        }
    }

    private fun handleEnvelope(env: JSONObject) {
        val envType = env.optString("type")
        if (envType == "host.state") {
            env.optJSONObject("body")?.let { prefs.saveCachedHostStateJson(_uiState.value.activeHostId, it) }
        }
        val reduction = WsEnvelopeReducer.reduce(_uiState.value, env)
        _uiState.value = reduction.state
        if (envType == "host.state" || envType == "thread.read.updated" || reduction.markReadThreadId != null) {
            prefs.setReadCursors(reduction.state.activeHostId, reduction.state.readWatermarks, reduction.state.readTimestamps)
        }
        if (reduction.needsHostSync) requestHostSync()
        reduction.markReadThreadId?.let { emitMarkReadIfOwner(it) }
        reduction.catchUpThreadId?.let { sendCatchUpIfNeeded(it) }
        val completed = reduction.completedAiMessage
        if (completed != null && reduction.state.autoTtsEnabled && reduction.state.openThreadId == completed.first) {
            val spoken = MessageDetailsParser.extractSpokenSummary(completed.second.text)
            val agentName = reduction.state.agents.firstOrNull { it.id == completed.second.from }?.name ?: "AI 员工"
            if (spoken.isNotBlank()) onAutoSpeakSummary(spoken, "$agentName 正在语音播报…")
        }
        if (!isAppInForeground) {
            reduction.notifyTitleBodyThread?.let { (title, body, tid) ->
                notifications.showBackgroundNotification(title, body, tid)
            }
        }
    }
}
