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
        val agents = parseAgents(body.optJSONArray("agents"))
        val adminAgentIds = agents.filter { it.isPlatformAdmin }.map { it.id }.toSet()
        val agentNames = agents.associate { it.id to it.name }
        val workspaces = parseWorkspaces(body.optJSONArray("workspaces"))
        val wsMap = workspaces.associateBy { it.id }
        val queuedByThread = parseQueuedMessagesMap(body.optJSONObject("queuedMessages"))
        val threads = parseThreads(body.optJSONArray("threads"), adminAgentIds)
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
        val arr = body.optJSONArray("messages")
        val msgs = parseMessages(arr, tid)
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

    fun parseMessages(arr: JSONArray?, threadId: String): List<ChatMessageItem> {
        if (arr == null) return emptyList()
        val out = ArrayList<ChatMessageItem>(arr.length())
        for (i in 0 until arr.length()) {
            val m = arr.optJSONObject(i) ?: continue
            val dbId = m.optLong("id", 0L)
            val cid = m.optString("clientMsgId", "").trim()
            val stableId = when {
                dbId > 0L -> "${threadId}_db_$dbId"
                cid.isNotEmpty() -> "uc_$cid"
                else -> "${threadId}_m_${i}_${m.optLong("ts", 0L)}"
            }
            val atts = mutableListOf<MessageAttachmentItem>()
            val attArr = m.optJSONArray("attachments")
            if (attArr != null) {
                for (j in 0 until attArr.length()) {
                    val a = attArr.optJSONObject(j) ?: continue
                    atts.add(
                        MessageAttachmentItem(
                            id = a.optString("id", "att_$j"),
                            name = a.optString("name", "file"),
                            mimeType = a.optString("mimeType", ""),
                            previewUrl = a.optString("previewUrl", "")
                        )
                    )
                }
            }
            val rawSteps = when {
                m.isNull("steps") -> ""
                m.optJSONArray("steps") != null -> m.optJSONArray("steps")?.toString().orEmpty()
                else -> m.optString("steps", "").trim()
            }
            val parsedStepsCount = m.optInt("stepsCount", 0).let { cnt ->
                if (cnt > 0) cnt else m.optJSONArray("steps")?.length() ?: 0
            }
            val hasStepsFlag = m.optBoolean("hasSteps", false) || parsedStepsCount > 0 || rawSteps.isNotBlank()
            out.add(
                ChatMessageItem(
                    id = stableId,
                    dbId = dbId,
                    from = m.optString("from", "system"),
                    text = m.optString("text", ""),
                    engine = m.optString("engine", ""),
                    ts = m.optLong("ts", 0L),
                    clientMsgId = cid,
                    senderUserId = m.optString("senderUserId", "").trim(),
                    senderName = m.optString("senderName", "").trim(),
                    senderRole = m.optString("senderRole", "").trim(),
                    textTruncated = m.optBoolean("textTruncated", false),
                    hasSteps = hasStepsFlag,
                    stepsCount = parsedStepsCount,
                    stepsRaw = rawSteps,
                    attachments = atts
                )
            )
        }
        return out
    }

    fun parseTeamAccess(root: JSONObject): Triple<List<TeamInviteItem>, List<TeamMemberItem>, Int> =
        ProtocolApprovalAndTeamParser.parseTeamAccess(root)

    internal fun parseSingleAgent(a: JSONObject?): AgentSummary? {
        if (a == null) return null
        val id = a.optString("id", "").trim()
        if (id.isEmpty()) return null
        val prof = a.optJSONObject("profile")
        return AgentSummary(
            id = id,
            name = a.optString("name", "AI 员工"),
            role = a.optString("role", ""),
            engine = a.optString("engine", ""),
            status = a.optString("status", "idle"),
            workspacePath = a.optString("workspacePath", ""),
            summary = prof?.optString("summary", "").orEmpty(),
            isPlatformAdmin = a.optBoolean("isPlatformAdmin", false),
            permissionMode = a.optString("permissionMode", "auto").trim().ifEmpty { "auto" }
        )
    }

    private fun parseAgents(arr: JSONArray?): List<AgentSummary> {
        if (arr == null) return emptyList()
        val out = ArrayList<AgentSummary>(arr.length())
        for (i in 0 until arr.length()) {
            parseSingleAgent(arr.optJSONObject(i))?.let { out.add(it) }
        }
        return out
    }

    internal fun parseWorkspaceSummary(w: JSONObject?): WorkspaceSummary? {
        if (w == null) return null
        val id = w.optString("id", "").trim()
        if (id.isEmpty()) return null
        val rootsArr = w.optJSONArray("allowedRoots")
        val roots = buildList {
            if (rootsArr != null) {
                for (i in 0 until rootsArr.length()) {
                    rootsArr.optString(i, "").trim().takeIf { it.isNotEmpty() }?.let(::add)
                }
            }
        }
        return WorkspaceSummary(
            id = id,
            name = w.optString("name", id).trim().ifEmpty { id },
            rootPath = w.optString("rootPath", ""),
            accentColor = w.optString("accentColor", "#007AFF").ifBlank { "#007AFF" },
            allowedRoots = roots,
            defaultEngine = w.optString("defaultEngine", "").trim(),
            gitAuthorName = w.optString("gitAuthorName", "").trim(),
            gitAuthorEmail = w.optString("gitAuthorEmail", "").trim()
        )
    }

    internal fun parseWorkspaces(arr: JSONArray?): List<WorkspaceSummary> {
        if (arr == null) return emptyList()
        val out = ArrayList<WorkspaceSummary>(arr.length())
        for (i in 0 until arr.length()) {
            parseWorkspaceSummary(arr.optJSONObject(i))?.let { out.add(it) }
        }
        return out
    }

    internal fun parseSingleThread(t: JSONObject?, adminAgentIds: Set<String> = emptySet()): ThreadSummary? {
        if (t == null) return null
        val id = t.optString("id", "").trim()
        if (id.isEmpty()) return null
        val type = t.optString("type", "dm")
        val agentId = t.optString("agentId", "")
        val membersArr = t.optJSONArray("members")
        val members = mutableListOf<String>()
        if (membersArr != null) {
            for (j in 0 until membersArr.length()) {
                val m = membersArr.optString(j, "").trim()
                if (m.isNotEmpty()) members.add(m)
            }
        }
        val msgs = parseMessages(t.optJSONArray("messages"), id)
        val lastMsg = msgs.lastOrNull()
        val wf = t.optJSONObject("workflow")
        val wfOverview = WorkflowParser.parseWorkflowOverview(wf)
        val cp = t.optJSONObject("relayCheckpoint")
        val wsId = t.optString("workspaceId", "").trim().ifEmpty { GENERAL_WORKSPACE_ID }
        return ThreadSummary(
            id = id,
            type = type,
            name = t.optString("name", id).trim().ifEmpty { id },
            agentId = agentId,
            leadAgentId = t.optString("leadAgentId", "").trim(),
            members = members,
            workspaceId = wsId,
            workspacePath = t.optString("workspacePath", ""),
            totalMessages = t.optInt("totalMessages", msgs.size),
            hasMoreBefore = t.optBoolean("hasMoreBefore", false),
            lastMessageId = t.optLong("lastMessageId", lastMsg?.dbId ?: 0L),
            lastMessageFrom = t.optString("lastMessageFrom", lastMsg?.from.orEmpty()),
            lastMessagePreview = t.optString("lastMessagePreview", lastMsg?.text.orEmpty()),
            lastMessageAt = t.optLong("lastMessageAt", lastMsg?.ts ?: 0L),
            runMode = t.optString("runMode", "").trim(),
            runStatus = t.optString("runStatus", "").trim(),
            runPausedReason = t.optString("runPausedReason", t.optString("pausedReason", "")).trim(),
            workflowStatus = wfOverview?.status ?: wf?.optString("status", "").orEmpty(),
            relayMaxTurns = WorkflowParser.normalizeRelayMaxTurns(t.optInt("relayMaxTurns", 15)),
            relayCheckpointPaused = cp?.optString("status", "") == "paused",
            relayCheckpoint = WorkflowParser.parseRelayCheckpoint(cp).takeIf { it?.status == "paused" },
            isPlatformSecretary = type == "dm" && adminAgentIds.contains(agentId),
            needsUser = t.optBoolean("needsUserAction", t.optBoolean("needsUser", false)),
            workflow = wfOverview,
            messages = msgs
        )
    }

    internal fun parseQueuedMessages(arr: JSONArray?): List<QueuedMessageItem> =
        if (arr == null) emptyList() else buildList {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val id = o.optString("id", "").trim(); if (id.isEmpty()) continue
                add(QueuedMessageItem(id, o.optString("clientMsgId", "").trim(), o.optString("text", ""), o.optInt("attachmentCount", 0), o.optLong("enqueuedAt", 0L)))
            }
        }

    private fun parseQueuedMessagesMap(obj: JSONObject?): Map<String, List<QueuedMessageItem>> {
        if (obj == null) return emptyMap()
        val out = LinkedHashMap<String, List<QueuedMessageItem>>()
        val keys = obj.keys()
        while (keys.hasNext()) { val tid = keys.next().trim(); if (tid.isNotEmpty()) out[tid] = parseQueuedMessages(obj.optJSONArray(tid)) }
        return out
    }

    private fun parseThreads(arr: JSONArray?, adminAgentIds: Set<String>): List<ThreadSummary> {
        if (arr == null) return emptyList()
        val out = ArrayList<ThreadSummary>(arr.length())
        for (i in 0 until arr.length()) {
            parseSingleThread(arr.optJSONObject(i), adminAgentIds)?.let { out.add(it) }
        }
        return out
    }
}
