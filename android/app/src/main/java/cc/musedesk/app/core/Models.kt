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
