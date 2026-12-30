package cc.musedesk.app.state

import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.HostStateSnapshot
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.MessageDetailsParser
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ScheduleCrudHelper
import cc.musedesk.app.core.ScheduleUpsertDraft
import cc.musedesk.app.core.WorkspaceDocsState
import cc.musedesk.app.core.WorkspaceSearchState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.buildHubBundleImportBody
import cc.musedesk.app.core.searchMemberLocalMessages
import cc.musedesk.app.data.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.UUID

/**
 * Pure state-transition and cache-hydration helpers extracted from MuseDeskController
 * so the controller remains concise and strictly focused on side-effect orchestration.
 */
internal object ControllerActionHelpers {

    fun hydrateFromCache(prefs: AppPreferences): MuseDeskUiState {
        val server = prefs.getServerUrl()
        val token = prefs.getAuthToken()
        val user = ProtocolParser.parseUser(prefs.getCachedUserJson())
        val hosts = prefs.getCachedHostsJson()?.let { ProtocolParser.parseHostsList(it) }.orEmpty()
        val activeHostId = prefs.getActiveHostId().ifBlank { hosts.firstOrNull()?.id.orEmpty() }
        val activeHost = hosts.firstOrNull { it.id == activeHostId } ?: hosts.firstOrNull()
        val snap = prefs.getCachedHostStateJson(activeHostId)?.let { ProtocolParser.parseHostState(it) }
        val (savedIds, savedTs) = prefs.getReadCursors(activeHostId)
        val (mergedIds, mergedTs) = ReadSyncHelper.mergeReadCursors(savedIds, savedTs, snap?.readCursors.orEmpty())
        val hydratedRole = if (snap?.accessRole == "member" || activeHost?.isNonOwner == true) "member" else "owner"
        val hydratedMode = if (snap?.accessMode == cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT || activeHost?.isIsolatedTenant == true) {
            cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
        } else {
            cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
        }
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
            accessRole = hydratedRole,
            accessMode = hydratedMode,
            tenantId = snap?.tenantId?.ifBlank { activeHost?.tenantId.orEmpty() } ?: activeHost?.tenantId.orEmpty(),
            sharedScope = snap?.sharedScope ?: activeHost?.sharedScope,
            pinnedThreadIds = prefs.getPinnedThreadIds(),
            readWatermarks = mergedIds,
            readTimestamps = mergedTs,
            autoTtsEnabled = prefs.isAutoTtsEnabled(),
            themeMode = prefs.getThemeMode()
        )
    }

    fun applyHostSwitch(
        current: MuseDeskUiState,
        host: HostSummary,
        cachedSnap: HostStateSnapshot?,
        hostReadIds: Map<String, Long>,
        hostReadTs: Map<String, Long>
    ): MuseDeskUiState = ReadSyncHelper.clearReadStateForHostSwitch(current).copy(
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
        accessMode = host.accessMode,
        tenantId = host.tenantId,
        sharedScope = host.sharedScope,
        searchQuery = "",
        searchState = WorkspaceSearchState(),
        schedules = emptyList(),
        schedulesLoading = false,
        pendingScheduleIds = emptySet(),
        scheduleSaving = false,
        scheduleSaveError = "",
        hubImporting = false,
        hubImportFeedback = "",
        docsState = WorkspaceDocsState(),
        maintenanceState = HostMaintenanceUiState(),
        nodeUpgradeState = NodeUpgradeUiState(),
        teamCreateState = TeamCreateUiState(),
        threadMemory = ThreadMemoryHelper.clearAll(),
        diffState = WorkspaceDiffReducer.clearAll(),
        accountPool = AccountPoolReducer.clearAll(), archiveState = ArchiveSessionsReducer.clearAll(),
        channelsState = ChannelsControlReducer.clearAll(), skillsState = SkillsReducer.clearAll(), diagnosticsState = HostDiagnosticsReducer.clearAll(), syncVaultState = SyncVaultReducer.clearAll(), customEnginesState = CustomEnginesReducer.clearAll(),
        rulesState = WorkspaceRulesReducer.clearAll(),
        filesState = WorkspaceFilesReducer.clearAll(),
        workspaceConfigState = WorkspaceConfigReducer.clearAll(),
        availableEngines = emptyList()
    )

    fun applyWsStateChange(current: MuseDeskUiState, conn: WsConnState, notice: String?): MuseDeskUiState {
        val clearTransient = conn != WsConnState.CONNECTED
        return current.copy(
            wsState = conn,
            wsNotice = notice.orEmpty(),
            loadingThreadIds = if (clearTransient) emptySet() else current.loadingThreadIds,
            searchState = if (clearTransient) SearchAndSchedulesHelper.clearRemoteSearchOnDisconnect(current) else current.searchState,
            schedulesLoading = if (clearTransient) false else current.schedulesLoading,
            pendingScheduleIds = if (clearTransient) emptySet() else current.pendingScheduleIds,
            scheduleSaving = if (clearTransient) false else current.scheduleSaving,
            scheduleSaveError = if (clearTransient) "" else current.scheduleSaveError,
            hubImporting = if (clearTransient) false else current.hubImporting,
            docsState = if (clearTransient) WorkspaceDocsReducer.clearDocsOnDisconnect(current) else current.docsState,
            maintenanceState = if (clearTransient) HostMaintenanceHelper.clearPendingOnDisconnect(current) else current.maintenanceState,
            nodeUpgradeState = if (clearTransient) NodeUpgradeHelper.handleDisconnectPreservingRestart(current) else current.nodeUpgradeState,
            teamCreateState = if (clearTransient) TeamCreateHelper.clearPendingOnDisconnect(current) else current.teamCreateState,
            threadMemory = if (clearTransient) ThreadMemoryHelper.clearAll() else current.threadMemory,
            diffState = if (clearTransient) WorkspaceDiffReducer.clearOnDisconnect(current) else current.diffState,
            accountPool = if (clearTransient) AccountPoolReducer.clearOnDisconnect(current) else current.accountPool,
            archiveState = if (clearTransient) ArchiveSessionsReducer.clearOnDisconnect(current) else current.archiveState,
            channelsState = if (clearTransient) ChannelsControlReducer.clearOnDisconnect(current) else current.channelsState, diagnosticsState = if (clearTransient) HostDiagnosticsReducer.clearOnDisconnect(current) else current.diagnosticsState, syncVaultState = if (clearTransient) SyncVaultReducer.clearOnDisconnect(current) else current.syncVaultState, customEnginesState = if (clearTransient) CustomEnginesReducer.clearOnDisconnect(current) else current.customEnginesState,
            rulesState = if (clearTransient) WorkspaceRulesReducer.clearOnDisconnect(current) else current.rulesState,
            filesState = if (clearTransient) WorkspaceFilesReducer.clearOnDisconnect(current) else current.filesState,
            workspaceConfigState = if (clearTransient) WorkspaceConfigReducer.clearOnDisconnect(current) else current.workspaceConfigState,
            toastMessage = if (conn == WsConnState.REVOKED && !notice.isNullOrBlank()) notice else current.toastMessage
        )
    }

    fun appendOptimisticUserMessage(
        state: MuseDeskUiState,
        threadId: String,
        cleanText: String,
        attachmentCount: Int,
        clientMsgId: String,
        nowMs: Long
    ): MuseDeskUiState {
        val user = state.user
        val optimistic = ChatMessageItem(
            id = "uc_$clientMsgId",
            from = "user",
            text = cleanText.ifEmpty { "[已发送 $attachmentCount 张图片]" },
            ts = nowMs,
            clientMsgId = clientMsgId,
            senderUserId = user?.id.orEmpty(),
            senderName = user?.label.orEmpty(),
            senderRole = state.accessRole
        )
        return state.copy(
            threads = state.threads.map { th ->
                if (th.id != threadId) th
                else th.copy(
                    messages = WsEnvelopeReducer.mergeDedupMessages(th.messages, listOf(optimistic)),
                    needsUser = false,
                    lastMessageAt = optimistic.ts,
                    lastMessageFrom = "user",
                    lastMessagePreview = optimistic.text.take(160)
                )
            }
        )
    }

    fun removeResolvedApproval(state: MuseDeskUiState, card: ApprovalCardItem, approve: Boolean): MuseDeskUiState =
        state.copy(
            approvals = state.approvals.filterNot { it.id == card.id },
            toastMessage = if (approve) "已批准执行" else "已拒绝该请求"
        )

    fun extractAutoSpeakPayload(
        state: MuseDeskUiState,
        completed: Pair<String, ChatMessageItem>?
    ): Pair<String, String>? {
        if (completed == null || !state.autoTtsEnabled || state.openThreadId != completed.first) return null
        val spoken = MessageDetailsParser.extractSpokenSummary(completed.second.text)
        if (spoken.isBlank()) return null
        val agentName = state.agents.firstOrNull { it.id == completed.second.from }?.name ?: "AI 员工"
        return spoken to "$agentName 正在语音播报…"
    }
}

internal class SearchAndSchedulesActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>,
    private val onToast: (String) -> Unit
) {
    private var debounceJob: Job? = null
    private var timeoutJob: Job? = null
    private var hubImportTimeoutJob: Job? = null
    private var scheduleSaveTimeoutJob: Job? = null

    fun cancelSearchJobs() {
        debounceJob?.cancel(); timeoutJob?.cancel()
        debounceJob = null; timeoutJob = null
    }

    fun cancelAllJobs() {
        cancelSearchJobs()
        hubImportTimeoutJob?.cancel(); hubImportTimeoutJob = null
        scheduleSaveTimeoutJob?.cancel(); scheduleSaveTimeoutJob = null
    }

    fun onScheduleActionSettled() {
        scheduleSaveTimeoutJob?.cancel()
        scheduleSaveTimeoutJob = null
    }

    internal fun isHubImportTimeoutActive(): Boolean = hubImportTimeoutJob?.isActive == true
    internal fun isSearchJobActive(): Boolean = debounceJob?.isActive == true || timeoutJob?.isActive == true

    fun onSearchEnvelopeSettled(loading: Boolean) {
        if (!loading) { timeoutJob?.cancel(); timeoutJob = null }
    }

    fun onHubImportSettled() {
        hubImportTimeoutJob?.cancel()
        hubImportTimeoutJob = null
    }

    fun updateWorkspaceSearch(query: String) {
        cancelSearchJobs()
        val clean = query.trim()
        val st = uiState.value
        val wsId = SearchAndSchedulesHelper.effectiveSearchWorkspaceId(st.selectedWorkspaceId)
        if (clean.isEmpty()) {
            uiState.update { it.copy(searchState = WorkspaceSearchState()) }
            return
        }
        if (st.isSharedMember) {
            val hits = searchMemberLocalMessages(st.threads, st.selectedWorkspaceId, clean, 15)
            uiState.update { it.copy(searchState = WorkspaceSearchState(query = query, activeRequestId = "local", workspaceId = wsId, messages = hits)) }
            return
        }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(searchState = WorkspaceSearchState(query = query, workspaceId = wsId, error = "主机未连接，仅展示本地匹配会话")) }
            return
        }
        val reqId = "srch_${UUID.randomUUID().toString().take(10)}"
        uiState.update { it.copy(searchState = it.searchState.copy(query = query, activeRequestId = reqId, workspaceId = wsId, loading = true, error = "")) }
        debounceJob = scope.launch {
            delay(200L)
            val cur = uiState.value
            if (cur.isSharedMember || cur.wsState != WsConnState.CONNECTED || cur.searchState.activeRequestId != reqId) return@launch
            val sent = sendWs("workspace.search", "", "", SearchAndSchedulesHelper.buildWorkspaceSearchBody(reqId, wsId, clean, 15))
            if (!sent) {
                uiState.update { it.copy(searchState = it.searchState.copy(loading = false, error = "主机未连接")) }
                return@launch
            }
            timeoutJob = scope.launch { delay(6000L); uiState.update { SearchAndSchedulesHelper.applySearchTimeout(it, reqId) } }
        }
    }

    fun clearWorkspaceSearch() {
        cancelSearchJobs()
        uiState.update { it.copy(searchQuery = "", searchState = WorkspaceSearchState()) }
    }

    fun loadSchedules() {
        if (uiState.value.isSharedMember) return
        val sent = sendWs("schedules.list", "", "", JSONObject())
        uiState.update {
            it.copy(
                schedulesLoading = sent,
                pendingScheduleIds = if (sent) emptySet() else it.pendingScheduleIds,
                toastMessage = if (sent) it.toastMessage else "主机未连接，无法刷新定时任务"
            )
        }
    }

    fun toggleSchedule(id: String, enabled: Boolean) {
        if (uiState.value.isSharedMember || id.isBlank()) return
        val sent = sendWs("schedules.toggle", "", "", SearchAndSchedulesHelper.buildScheduleToggleBody(id, enabled))
        if (!sent) onToast("主机未连接，操作未发出") else uiState.update { it.copy(pendingScheduleIds = it.pendingScheduleIds + id) }
    }

    fun runScheduleNow(id: String) {
        val st = uiState.value
        if (st.isSharedMember || id.isBlank()) return
        val item = st.schedules.firstOrNull { it.id == id } ?: return
        if (!SearchAndSchedulesHelper.canRunScheduleNow(item, st.pendingScheduleIds)) {
            onToast("该任务正在执行中，请勿重复试跑")
            return
        }
        val sent = sendWs("schedules.runNow", "", "", SearchAndSchedulesHelper.buildScheduleRunNowBody(id))
        if (!sent) onToast("主机未连接，无法触发定时任务")
        else uiState.update { it.copy(pendingScheduleIds = it.pendingScheduleIds + id, toastMessage = "已触发试跑：${item.name}") }
    }

    fun clearScheduleSaveError() = uiState.update { it.copy(scheduleSaveError = "") }

    fun upsertSchedule(draft: ScheduleUpsertDraft): Boolean {
        val st = uiState.value
        if (st.isSharedMember || st.scheduleSaving) return false
        val validationErr = ScheduleCrudHelper.validateDraft(draft)
        if (validationErr != null) {
            uiState.update { it.copy(scheduleSaveError = validationErr) }
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            val msg = "主机未连接，无法保存定时任务"
            uiState.update { it.copy(scheduleSaveError = msg, toastMessage = msg) }
            return false
        }
        val sent = sendWs("schedules.upsert", "", "", ScheduleCrudHelper.buildUpsertBody(draft))
        if (!sent) {
            val msg = "主机未连接，保存请求未发出"
            uiState.update { it.copy(scheduleSaveError = msg, toastMessage = msg) }
            return false
        }
        scheduleSaveTimeoutJob?.cancel()
        uiState.update { it.copy(scheduleSaving = true, scheduleSaveError = "") }
        scheduleSaveTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { SearchAndSchedulesHelper.applyScheduleSaveTimeout(it) }
        }
        return true
    }

    fun deleteSchedule(id: String): Boolean {
        val cleanId = id.trim()
        val st = uiState.value
        if (st.isSharedMember || cleanId.isEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            onToast("主机未连接，无法删除定时任务")
            return false
        }
        val sent = sendWs("schedules.delete", "", "", ScheduleCrudHelper.buildDeleteBody(cleanId))
        if (!sent) onToast("主机未连接，删除请求未发出")
        else uiState.update { it.copy(pendingScheduleIds = it.pendingScheduleIds + cleanId, toastMessage = "正在删除定时任务…") }
        return sent
    }

    fun importHubBundle(bundleJson: JSONObject, workspaceId: String) {
        val st = uiState.value
        if (st.isSharedMember) {
            onToast("受邀协作模式不支持导入班底或雇佣员工")
            return
        }
        if (st.hubImporting) return
        if (st.wsState != WsConnState.CONNECTED) {
            val err = "主机未连接，无法导入班底"
            uiState.update { it.copy(hubImportFeedback = err, toastMessage = err) }
            return
        }
        val body = if (bundleJson.has("bundle") && bundleJson.has("workspaceId")) {
            buildHubBundleImportBody(bundleJson.getJSONObject("bundle"), workspaceId)
        } else {
            buildHubBundleImportBody(bundleJson, workspaceId)
        }
        val sent = sendWs("team.bundle.import", "", "", body)
        if (!sent) {
            val err = "主机未连接，导入请求未发出"
            uiState.update { it.copy(hubImportFeedback = err, toastMessage = err) }
            return
        }
        hubImportTimeoutJob?.cancel()
        uiState.update { it.copy(hubImporting = true, hubImportFeedback = "正在向主机导入班底…") }
        hubImportTimeoutJob = scope.launch {
            delay(15_000L)
            uiState.update { cur ->
                if (!cur.hubImporting) cur
                else cur.copy(hubImporting = false, hubImportFeedback = "导入超时，请检查主机状态后重试", toastMessage = "导入超时，请稍后重试")
            }
        }
    }
}
