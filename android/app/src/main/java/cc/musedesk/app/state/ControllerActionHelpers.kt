package cc.musedesk.app.state

import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.HostStateSnapshot
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.MessageDetailsParser
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WorkspaceDocsState
import cc.musedesk.app.core.WorkspaceSearchState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.data.AppPreferences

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
