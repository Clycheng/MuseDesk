package cc.musedesk.app.core

import cc.musedesk.app.state.ReadSyncHelper
import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure Kotlin JSON parser for MuseDesk Cloud REST and Node WebSocket (`paged_history_v1`) frames.
 */
object ProtocolParser {

    const val WS_CLOSE_MEMBERSHIP_REVOKED = 4003
    const val GENERAL_WORKSPACE_ID = "__general__"

    fun isMembershipRevokedClose(code: Int, reason: String?): Boolean {
        return code == WS_CLOSE_MEMBERSHIP_REVOKED ||
            reason?.contains("membership_revoked", ignoreCase = true) == true
    }

    fun parseUser(obj: JSONObject?): UserIdentity? {
        if (obj == null) return null
        val id = obj.optString("id", "").trim()
        val email = obj.optString("email", "").trim()
        val display = obj.optString("displayName", obj.optString("name", "")).trim()
        if (id.isEmpty() && email.isEmpty() && display.isEmpty()) return null
        return UserIdentity(id = id, email = email, displayName = display)
    }

    fun parseHostsList(root: JSONObject): List<HostSummary> {
        val seen = HashSet<String>()
        val result = mutableListOf<HostSummary>()
        fun appendArray(arr: JSONArray?, defaultRole: String) {
            if (arr == null) return
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                val id = item.optString("id", item.optString("hostId", "")).trim()
                if (id.isEmpty() || !seen.add(id)) continue
                val rawRole = item.optString("accessRole", defaultRole).trim().lowercase()
                val role = if (rawRole == "member" || defaultRole == "member") "member" else "owner"
                val scopeObj = item.optJSONObject("sharedScope")
                val scope = scopeObj?.let {
                    val sType = it.optString("scopeType", it.optString("type", "workspace")).trim()
                    val sId = it.optString("scopeId", it.optString("id", "")).trim()
                    val sName = it.optString("scopeName", it.optString("name", "")).trim()
                    if (sId.isNotEmpty() || sName.isNotEmpty()) SharedHostScope(sType, sId, sName) else null
                }
                result.add(
                    HostSummary(
                        id = id,
                        name = item.optString("name", id).trim().ifEmpty { id },
                        os = item.optString("os", "").trim(),
                        status = item.optString("status", "offline").trim(),
                        nodeVersion = item.optString("nodeVersion", "").trim(),
                        accessRole = role,
                        accessMode = TeamManagementHelper.normalizeAccessMode(item.optString("accessMode", ""), item.optBoolean("isIsolatedTenant", false)),
                        tenantId = item.optString("tenantId", "").trim(),
                        membershipId = item.optString("membershipId", "").trim(),
                        sharedScope = scope,
                        ownerName = item.optString("ownerDisplayName", item.optString("ownerName", "")).trim()
                    )
                )
            }
        }
        appendArray(root.optJSONArray("hosts"), "owner")
        appendArray(root.optJSONArray("sharedHosts"), "member")
        return result
    }

    fun parseHostState(body: JSONObject): HostStateSnapshot {
        val agents = ProtocolEntityParsers.parseAgents(body.optJSONArray("agents"))
        val adminAgentIds = agents.filter { it.isPlatformAdmin }.map { it.id }.toSet()
        val agentNames = agents.associate { it.id to it.name }
        val workspaces = ProtocolEntityParsers.parseWorkspaces(body.optJSONArray("workspaces"))
        val wsMap = workspaces.associateBy { it.id }
        val queuedByThread = ProtocolEntityParsers.parseQueuedMessagesMap(body.optJSONObject("queuedMessages"))
        val threads = ProtocolEntityParsers.parseThreads(body.optJSONArray("threads"), adminAgentIds)
            .map { th -> th.copy(queuedMessages = queuedByThread[th.id].orEmpty()) }
        val threadNames = threads.associate { it.id to it.name }

        val approvals = ProtocolApprovalAndTeamParser.collectApprovals(
            body = body,
            wsMap = wsMap,
            agentNames = agentNames,
            threadNames = threadNames,
            threads = threads
        )

        val scopeObj = body.optJSONObject("sharedScope")
        val sharedScope = scopeObj?.let {
            SharedHostScope(
                scopeType = it.optString("scopeType", "workspace"),
                scopeId = it.optString("scopeId", ""),
                scopeName = it.optString("scopeName", "")
            )
        }
        val accessMode = TeamManagementHelper.normalizeAccessMode(
            body.optString("accessMode", ""),
            body.optBoolean("isIsolatedTenant", false)
        )
        val tenantId = body.optString("tenantId", "").trim()
        val rawRole = body.optString("accessRole", "owner").trim().lowercase()
        val resolvedRole = if (rawRole == "member" || accessMode == TEAM_ACCESS_MODE_ISOLATED_TENANT) "member" else "owner"
        return HostStateSnapshot(
            agents = agents,
            threads = threads,
            workspaces = workspaces,
            pendingApprovals = approvals,
            readCursors = ReadSyncHelper.parseReadCursors(body.opt("readCursors")),
            accessRole = resolvedRole,
            accessMode = accessMode,
            tenantId = tenantId,
            sharedScope = sharedScope,
            historyPaged = body.optBoolean("historyPaged", true),
            skills = parseSkillsArray(body.optJSONArray("skills"))
        )
    }

    fun parseReadCursors(raw: Any?): Map<String, ReadCursorItem> = ReadSyncHelper.parseReadCursors(raw)

    fun parseMessagesPage(body: JSONObject, fallbackThreadId: String): PagedMessagesResult {
        val tid = body.optString("threadId", fallbackThreadId).trim()
        val msgs = parseMessages(body.optJSONArray("messages"), tid)
        return PagedMessagesResult(
            requestId = body.optString("requestId", ""),
            threadId = tid,
            mode = body.optString("mode", "initial"),
            messages = msgs,
            totalMessages = body.optInt("totalMessages", msgs.size),
            hasMoreBefore = body.optBoolean("hasMoreBefore", false),
            oldestId = body.optLong("oldestId", msgs.firstOrNull()?.dbId ?: 0L),
            newestId = body.optLong("newestId", msgs.lastOrNull()?.dbId ?: 0L)
        )
    }

    fun parseMessages(arr: JSONArray?, threadId: String): List<ChatMessageItem> =
        ProtocolEntityParsers.parseMessages(arr, threadId)

    fun parseTeamAccess(root: JSONObject): Triple<List<TeamInviteItem>, List<TeamMemberItem>, Int> =
        ProtocolApprovalAndTeamParser.parseTeamAccess(root)

    internal fun parseSingleAgent(a: JSONObject?): AgentSummary? =
        ProtocolEntityParsers.parseSingleAgent(a)

    internal fun parseWorkspaceSummary(w: JSONObject?): WorkspaceSummary? =
        ProtocolEntityParsers.parseWorkspaceSummary(w)

    internal fun parseWorkspaces(arr: JSONArray?): List<WorkspaceSummary> =
        ProtocolEntityParsers.parseWorkspaces(arr)

    internal fun parseSingleThread(t: JSONObject?, adminAgentIds: Set<String> = emptySet()): ThreadSummary? =
        ProtocolEntityParsers.parseSingleThread(t, adminAgentIds)

    internal fun parseQueuedMessages(arr: JSONArray?): List<QueuedMessageItem> =
        ProtocolEntityParsers.parseQueuedMessages(arr)
}
