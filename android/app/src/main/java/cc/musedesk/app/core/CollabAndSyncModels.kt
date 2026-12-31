package cc.musedesk.app.core

data class RelayCheckpointSummary(
    val status: String = "",
    val roundLimit: Int = 0,
    val executedTurns: Int = 0,
    val nextContinueBonus: Int = 10,
    val pendingAgentNames: List<String> = emptyList(),
    val pausedAt: Long = 0L
)

data class WorkflowStepSummary(
    val stepId: String,
    val title: String,
    val agentId: String = "",
    val status: String = "pending",
    val isReviewStep: Boolean = false,
    val bounceCount: Int = 0,
    val lastRejectReason: String = ""
)

data class WorkflowOverview(
    val status: String = "idle",
    val gateMode: String = "checkpoint",
    val goal: String = "",
    val currentStepIndex: Int = 0,
    val maxBounces: Int = 2,
    val blockedReason: String = "",
    val steps: List<WorkflowStepSummary> = emptyList()
)

data class ReadCursorItem(
    val threadId: String,
    val lastReadMsgId: Long = 0L,
    val lastReadTs: Long = 0L,
    val countableCount: Int = 0,
    val updatedAt: Long = 0L
)

enum class ApprovalKind {
    PERMISSION,
    DRAFT,
    WORKFLOW_GATE,
    RELAY_CHECKPOINT
}

data class ApprovalCardItem(
    val id: String,
    val kind: ApprovalKind,
    val threadId: String,
    val threadName: String,
    val agentId: String = "",
    val agentName: String = "",
    val workspaceId: String = "",
    val workspaceName: String = "",
    val workspaceColor: String = "#007AFF",
    val title: String,
    val summary: String,
    val riskLevel: String = "medium",
    val payloadHash: String = "",
    val workflowStatus: String = "",
    val createdAt: Long = 0L
)

data class TeamInviteItem(
    val id: String,
    val scopeType: String,
    val scopeId: String,
    val scopeName: String,
    val maxUses: Int,
    val usedCount: Int,
    val expiresAt: String,
    val status: String = "active",
    val accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE
) {
    val isIsolatedTenant: Boolean get() = accessMode == TEAM_ACCESS_MODE_ISOLATED_TENANT
}

data class TeamMemberItem(
    val id: String,
    val memberUserId: String,
    val memberName: String,
    val scopeType: String,
    val scopeId: String,
    val scopeName: String,
    val status: String = "active",
    val accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE,
    val tenantId: String = ""
) {
    val isIsolatedTenant: Boolean get() = accessMode == TEAM_ACCESS_MODE_ISOLATED_TENANT
}

data class HostStateSnapshot(
    val agents: List<AgentSummary>,
    val threads: List<ThreadSummary>,
    val workspaces: List<WorkspaceSummary>,
    val pendingApprovals: List<ApprovalCardItem>,
    val readCursors: Map<String, ReadCursorItem> = emptyMap(),
    val accessRole: String = "owner",
    val accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE,
    val tenantId: String = "",
    val sharedScope: SharedHostScope? = null,
    val historyPaged: Boolean = true,
    val skills: List<SkillItem> = emptyList()
)

data class PagedMessagesResult(
    val requestId: String,
    val threadId: String,
    val mode: String, // "initial" | "before" | "after"
    val messages: List<ChatMessageItem>,
    val totalMessages: Int,
    val hasMoreBefore: Boolean,
    val oldestId: Long,
    val newestId: Long
)

data class OutgoingImageAttachment(
    val name: String,
    val mimeType: String,
    val dataBase64: String
)
