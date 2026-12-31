package cc.musedesk.app.core

enum class MainTab {
    MESSAGES,
    TEAM,
    APPROVALS,
    PROFILE
}

enum class ThemeMode(val wireValue: String) {
    SYSTEM("system"),
    LIGHT("light"),
    DARK("dark");

    companion object {
        fun fromWire(raw: String?): ThemeMode =
            entries.firstOrNull { it.wireValue == raw } ?: SYSTEM
    }
}

enum class WsConnState {
    IDLE,
    CONNECTING,
    CONNECTED,
    RECONNECTING,
    DISCONNECTED,
    REVOKED
}

data class UserIdentity(
    val id: String,
    val email: String,
    val displayName: String
) {
    val label: String
        get() = displayName.ifBlank { email.substringBefore('@').ifBlank { "我" } }
}

data class SharedHostScope(
    val scopeType: String, // "workspace" | "group"
    val scopeId: String,
    val scopeName: String = ""
)

const val TEAM_ACCESS_MODE_SHARED_SCOPE = "shared_scope"
const val TEAM_ACCESS_MODE_ISOLATED_TENANT = "isolated_tenant"

data class HostSummary(
    val id: String,
    val name: String,
    val os: String = "",
    val status: String = "offline",
    val nodeVersion: String = "",
    val accessRole: String = "owner", // "owner" | "member"
    val accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE, // "shared_scope" | "isolated_tenant"
    val tenantId: String = "",
    val membershipId: String = "",
    val sharedScope: SharedHostScope? = null,
    val ownerName: String = ""
) {
    val isOnline: Boolean get() = status == "online"
    val isNonOwner: Boolean get() = accessRole == "member"
    val isIsolatedTenant: Boolean get() = isNonOwner && accessMode == TEAM_ACCESS_MODE_ISOLATED_TENANT
    val isSharedScopeMember: Boolean get() = isNonOwner && !isIsolatedTenant
    val isSharedMember: Boolean get() = isSharedScopeMember
}

data class WorkspaceSummary(
    val id: String,
    val name: String,
    val rootPath: String = "",
    val accentColor: String = "#007AFF",
    val allowedRoots: List<String> = emptyList(),
    val defaultEngine: String = "",
    val gitAuthorName: String = "",
    val gitAuthorEmail: String = ""
)

data class AgentSummary(
    val id: String,
    val name: String,
    val role: String = "",
    val engine: String = "",
    val status: String = "idle",
    val workspacePath: String = "",
    val summary: String = "",
    val isPlatformAdmin: Boolean = false,
    val permissionMode: String = "auto"
)

data class MessageAttachmentItem(
    val id: String,
    val name: String,
    val mimeType: String,
    val previewUrl: String = ""
)

data class ChatMessageItem(
    val id: String,
    val dbId: Long = 0L,
    val from: String, // "user" | "system" | "relay" | agentId
    val text: String,
    val engine: String = "",
    val ts: Long = 0L,
    val streaming: Boolean = false,
    val clientMsgId: String = "",
    val senderUserId: String = "",
    val senderName: String = "",
    val senderRole: String = "", // "owner" | "member" | ""
    val textTruncated: Boolean = false,
    val hasSteps: Boolean = false,
    val stepsCount: Int = 0,
    val stepsRaw: String = "",
    val attachments: List<MessageAttachmentItem> = emptyList()
)

data class QueuedMessageItem(
    val id: String,
    val clientMsgId: String = "",
    val text: String = "",
    val attachmentCount: Int = 0,
    val enqueuedAt: Long = 0L
)

data class ThreadSummary(
    val id: String,
    val type: String, // "dm" | "group"
    val name: String,
    val agentId: String = "",
    val leadAgentId: String = "",
    val members: List<String> = emptyList(),
    val workspaceId: String = "",
    val workspacePath: String = "",
    val totalMessages: Int = 0,
    val hasMoreBefore: Boolean = false,
    val lastMessageId: Long = 0L,
    val lastMessageFrom: String = "",
    val lastMessagePreview: String = "",
    val lastMessageAt: Long = 0L,
    val runMode: String = "",
    val runStatus: String = "",
    val runPausedReason: String = "",
    val workflowStatus: String = "",
    val relayMaxTurns: Int = 15,
    val relayCheckpointPaused: Boolean = false,
    val relayCheckpoint: RelayCheckpointSummary? = null,
    val isPlatformSecretary: Boolean = false,
    val needsUser: Boolean = false,
    val workflow: WorkflowOverview? = null,
    val messages: List<ChatMessageItem> = emptyList(),
    val typingAgentIds: List<String> = emptyList(),
    val queuedMessages: List<QueuedMessageItem> = emptyList()
)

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
