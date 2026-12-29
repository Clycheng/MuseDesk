package cc.musedesk.app.state

import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.HostStateSnapshot
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.MessageDetailsParser
import cc.musedesk.app.core.ProtocolParser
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
        sharedScope = host.sharedScope
    )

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
