package cc.musedesk.app.state

import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.core.AccountPoolUiState
import cc.musedesk.app.core.ArchiveSessionsState
import cc.musedesk.app.core.ChannelsControlState
import cc.musedesk.app.core.CustomEnginesUiState
import cc.musedesk.app.core.HostDiagnosticsState
import cc.musedesk.app.core.SkillsLibraryState
import cc.musedesk.app.core.SyncVaultState
import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.MainTab
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ScheduleItem
import cc.musedesk.app.core.SharedHostScope
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.TeamInviteItem
import cc.musedesk.app.core.TeamMemberItem
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.core.ThreadMemoryUiState
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.UserIdentity
import cc.musedesk.app.core.WorkspaceDiffState
import cc.musedesk.app.core.WorkspaceDocsState
import cc.musedesk.app.core.WorkspaceFilesState
import cc.musedesk.app.core.WorkspaceRulesState
import cc.musedesk.app.core.WorkspaceSearchState
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState

data class MuseDeskUiState(
    val serverUrl: String = ServerUrlValidator.DEFAULT_SERVER_URL,
    val authToken: String = "",
    val user: UserIdentity? = null,
    val authLoading: Boolean = false,
    val authError: String = "",
    val hosts: List<HostSummary> = emptyList(),
    val activeHostId: String = "",
    val wsState: WsConnState = WsConnState.IDLE,
    val wsNotice: String = "",
    val accessRole: String = "owner",
    val accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE,
    val tenantId: String = "",
    val sharedScope: SharedHostScope? = null,
    val workspaces: List<WorkspaceSummary> = emptyList(),
    val selectedWorkspaceId: String = "all",
    val agents: List<AgentSummary> = emptyList(),
    val threads: List<ThreadSummary> = emptyList(),
    val approvals: List<ApprovalCardItem> = emptyList(),
    val pinnedThreadIds: Set<String> = emptySet(),
    val readWatermarks: Map<String, Long> = emptyMap(),
    val readTimestamps: Map<String, Long> = emptyMap(),
    val activeTab: MainTab = MainTab.MESSAGES,
    val openThreadId: String? = null,
    val loadingThreadIds: Set<String> = emptySet(),
    val searchQuery: String = "",
    val autoTtsEnabled: Boolean = false,
    val themeMode: ThemeMode = ThemeMode.SYSTEM,
    val toastMessage: String = "",
    val latestVersion: String = "",
    val teamInvites: List<TeamInviteItem> = emptyList(),
    val teamMembers: List<TeamMemberItem> = emptyList(),
    val teamMaxMembers: Int = 10,
    val teamLoading: Boolean = false,
    val lastCreatedInviteUrl: String = "",
    val searchState: WorkspaceSearchState = WorkspaceSearchState(),
    val schedules: List<ScheduleItem> = emptyList(),
    val schedulesLoading: Boolean = false,
    val pendingScheduleIds: Set<String> = emptySet(),
    val scheduleSaving: Boolean = false,
    val scheduleSaveError: String = "",
    val scheduleSaveSuccessNonce: Int = 0,
    val hubImporting: Boolean = false,
    val hubImportFeedback: String = "",
    val docsState: WorkspaceDocsState = WorkspaceDocsState(),
    val maintenanceState: HostMaintenanceUiState = HostMaintenanceUiState(),
    val nodeUpgradeState: NodeUpgradeUiState = NodeUpgradeUiState(),
    val teamCreateState: TeamCreateUiState = TeamCreateUiState(),
    val threadMemory: ThreadMemoryUiState = ThreadMemoryUiState(),
    val diffState: WorkspaceDiffState = WorkspaceDiffState(),
    val accountPool: AccountPoolUiState = AccountPoolUiState(),
    val archiveState: ArchiveSessionsState = ArchiveSessionsState(),
    val channelsState: ChannelsControlState = ChannelsControlState(),
    val skillsState: SkillsLibraryState = SkillsLibraryState(),
    val diagnosticsState: HostDiagnosticsState = HostDiagnosticsState(),
    val syncVaultState: SyncVaultState = SyncVaultState(),
    val customEnginesState: CustomEnginesUiState = CustomEnginesUiState(),
    val rulesState: WorkspaceRulesState = WorkspaceRulesState(),
    val filesState: WorkspaceFilesState = WorkspaceFilesState(),
    val workspaceConfigState: WorkspaceConfigEditState = WorkspaceConfigEditState(),
    val availableEngines: List<EngineOption> = emptyList(),
    val workspaceCreating: Boolean = false,
    val workspaceCreateError: String = "",
    val pendingWorkspaceCreateReqId: String = "",
    val pendingWorkspaceCreateSwitchActive: Boolean = true,
    val lastCreatedWorkspaceId: String = "",
    val lastCreatedWorkspaceReqId: String = ""
) {
    val isLoggedIn: Boolean get() = authToken.isNotBlank() || user != null

    val activeHost: HostSummary?
        get() = hosts.firstOrNull { it.id == activeHostId } ?: hosts.firstOrNull()

    val isNonOwner: Boolean
        get() = accessRole == "member" || activeHost?.isNonOwner == true

    val isIsolatedTenant: Boolean
        get() = isNonOwner && (accessMode == TEAM_ACCESS_MODE_ISOLATED_TENANT || activeHost?.isIsolatedTenant == true)

    val isSharedScopeMember: Boolean
        get() = isNonOwner && !isIsolatedTenant

    val isSharedMember: Boolean
        get() = isSharedScopeMember

    val openThread: ThreadSummary?
        get() = openThreadId?.let { id -> threads.firstOrNull { it.id == id } }

    fun workspaceName(wsId: String): String {
        if (wsId.isBlank() || wsId == "all") return "全部空间"
        if (wsId == ProtocolParser.GENERAL_WORKSPACE_ID) return "通用空间"
        return workspaces.firstOrNull { it.id == wsId }?.name ?: "通用空间"
    }

    fun workspaceColor(wsId: String): String {
        return workspaces.firstOrNull { it.id == wsId }?.accentColor ?: "#007AFF"
    }

    fun isThreadPinned(thread: ThreadSummary): Boolean =
        thread.isPlatformSecretary || pinnedThreadIds.contains(thread.id)

    fun isThreadUnread(thread: ThreadSummary): Boolean {
        if (thread.id == openThreadId) return false
        if (thread.lastMessageFrom == "user") return false
        val watermarkId = readWatermarks[thread.id] ?: 0L
        val watermarkTs = readTimestamps[thread.id] ?: 0L
        if (thread.lastMessageId > 0L) {
            if (watermarkId > 0L && thread.lastMessageId <= watermarkId) return false
            if (watermarkTs > 0L && thread.lastMessageAt > 0L && thread.lastMessageAt <= watermarkTs) return false
            return true
        }
        if (thread.lastMessageAt > 0L) {
            return thread.lastMessageAt > watermarkTs
        }
        return false
    }

    fun hasPendingApproval(threadId: String): Boolean =
        approvals.any { it.threadId == threadId }

    fun scopedThreads(): List<ThreadSummary> {
        val ws = selectedWorkspaceId
        val q = searchQuery.trim().lowercase()
        val filtered = threads.filter { t ->
            val wsOk = ws == "all" || t.isPlatformSecretary || t.workspaceId == ws
            val qOk = q.isEmpty() ||
                t.name.lowercase().contains(q) ||
                t.lastMessagePreview.lowercase().contains(q)
            wsOk && qOk
        }
        return filtered.sortedWith(
            compareByDescending<ThreadSummary> { it.isPlatformSecretary }
                .thenByDescending { pinnedThreadIds.contains(it.id) }
                .thenByDescending { it.lastMessageAt }
        )
    }

    fun scopedGroupThreads(): List<ThreadSummary> {
        val ws = selectedWorkspaceId
        return threads.filter { t ->
            t.type == "group" && (ws == "all" || t.workspaceId == ws)
        }.sortedByDescending { it.lastMessageAt }
    }

    fun scopedAgents(): List<AgentSummary> {
        val ws = selectedWorkspaceId
        if (ws == "all") return agents
        val wsRoot = workspaces.firstOrNull { it.id == ws }?.rootPath
            ?.trim()?.trimEnd('/', '\\').orEmpty()
        val dmWsByAgent = threads
            .filter { it.type == "dm" && it.agentId.isNotBlank() }
            .associate { it.agentId to it.workspaceId }
        return agents.filter { a ->
            val aPath = a.workspacePath.trim().trimEnd('/', '\\')
            a.isPlatformAdmin ||
                dmWsByAgent[a.id] == ws ||
                (ws == ProtocolParser.GENERAL_WORKSPACE_ID && aPath.isBlank()) ||
                (wsRoot.isNotBlank() && (aPath == wsRoot || aPath.startsWith("$wsRoot/") || aPath.startsWith("$wsRoot\\")))
        }
    }

    fun scopedSchedules(): List<ScheduleItem> =
        SearchAndSchedulesHelper.filterSchedulesByWorkspace(schedules, threads, selectedWorkspaceId)

    fun totalUnreadCount(): Int = threads.count { isThreadUnread(it) }

    fun approvalBadgeCount(): Int = approvals.size
}
