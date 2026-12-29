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
        val threads = parseThreads(body.optJSONArray("threads"), adminAgentIds)
        val threadNames = threads.associate { it.id to it.name }

        val approvals = mutableListOf<ApprovalCardItem>()
        parsePendingDrafts(body.optJSONArray("pendingDrafts"), wsMap, threadNames, approvals)
        parseActiveAdminPermissions(body.optJSONArray("activeAdminPermissions"), agentNames, threadNames, approvals)
        for (th in threads) {
            val ws = wsMap[th.workspaceId]
            val wsName = ws?.name ?: "通用空间"
            val wsColor = ws?.accentColor ?: "#007AFF"
            if (th.workflowStatus == "waiting_approval" || th.workflowStatus == "blocked") {
                approvals.add(
                    ApprovalCardItem(
                        id = "wf:${th.id}", kind = ApprovalKind.WORKFLOW_GATE,
                        threadId = th.id, threadName = th.name, workspaceId = th.workspaceId,
                        workspaceName = wsName, workspaceColor = wsColor,
                        title = if (th.workflowStatus == "blocked") "流程阻塞待处理：${th.name}" else "阶段成果待拍板：${th.name}",
                        summary = th.lastMessagePreview.ifBlank { "AI 团队已完成当前阶段，等待你确认推进。" },
                        workflowStatus = th.workflowStatus,
                        createdAt = th.lastMessageAt
                    )
                )
            }
            if (th.relayCheckpointPaused) {
                approvals.add(
                    ApprovalCardItem(
                        id = "cp:${th.id}", kind = ApprovalKind.RELAY_CHECKPOINT,
                        threadId = th.id, threadName = th.name, workspaceId = th.workspaceId,
                        workspaceName = wsName, workspaceColor = wsColor,
                        title = "群聊接力已暂停：${th.name}",
                        summary = th.lastMessagePreview.ifBlank { "已达本轮接力上限，点击批准继续推进。" },
                        createdAt = th.lastMessageAt
                    )
                )
            }
        }

        val scopeObj = body.optJSONObject("sharedScope")
        val sharedScope = scopeObj?.let {
            SharedHostScope(
                scopeType = it.optString("scopeType", "workspace"),
                scopeId = it.optString("scopeId", ""),
                scopeName = it.optString("scopeName", "")
            )
        }
        return HostStateSnapshot(
            agents = agents,
            threads = threads,
            workspaces = workspaces,
            pendingApprovals = approvals,
            readCursors = ReadSyncHelper.parseReadCursors(body.opt("readCursors")),
            accessRole = body.optString("accessRole", "owner"),
            sharedScope = sharedScope,
            historyPaged = body.optBoolean("historyPaged", true)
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
                    attachments = atts
                )
            )
        }
        return out
    }

    fun parseTeamAccess(root: JSONObject): Triple<List<TeamInviteItem>, List<TeamMemberItem>, Int> {
        val invites = mutableListOf<TeamInviteItem>()
        val invArr = root.optJSONArray("invites")
        if (invArr != null) {
            for (i in 0 until invArr.length()) {
                val o = invArr.optJSONObject(i) ?: continue
                val status = o.optString("status", "active").trim()
                if (status != "active") continue
                invites.add(
                    TeamInviteItem(
                        id = o.optString("id", ""),
                        scopeType = o.optString("scopeType", "workspace"),
                        scopeId = o.optString("scopeId", ""),
                        scopeName = o.optString("scopeName", o.optString("scopeId", "")),
                        maxUses = o.optInt("maxUses", 1),
                        usedCount = o.optInt("usedCount", 0),
                        expiresAt = o.optString("expiresAt", ""),
                        status = status
                    )
                )
            }
        }
        val members = mutableListOf<TeamMemberItem>()
        val memArr = root.optJSONArray("members")
        if (memArr != null) {
            for (i in 0 until memArr.length()) {
                val o = memArr.optJSONObject(i) ?: continue
                if (o.optString("status", "active") == "revoked") continue
                members.add(
                    TeamMemberItem(
                        id = o.optString("id", ""),
                        memberUserId = o.optString("memberUserId", ""),
                        memberName = o.optString("memberDisplayName", o.optString("memberName", o.optString("memberEmail", "协作成员"))),
                        scopeType = o.optString("scopeType", "workspace"),
                        scopeId = o.optString("scopeId", ""),
                        scopeName = o.optString("scopeName", o.optString("scopeId", "")),
                        status = o.optString("status", "active")
                    )
                )
            }
        }
        return Triple(invites, members, root.optInt("maxMembers", 10))
    }

    private fun parseAgents(arr: JSONArray?): List<AgentSummary> {
        if (arr == null) return emptyList()
        val out = ArrayList<AgentSummary>(arr.length())
        for (i in 0 until arr.length()) {
            val a = arr.optJSONObject(i) ?: continue
            val prof = a.optJSONObject("profile")
            out.add(
                AgentSummary(
                    id = a.optString("id", ""),
                    name = a.optString("name", "AI 员工"),
                    role = a.optString("role", ""),
                    engine = a.optString("engine", ""),
                    status = a.optString("status", "idle"),
                    workspacePath = a.optString("workspacePath", ""),
                    summary = prof?.optString("summary", "").orEmpty(),
                    isPlatformAdmin = a.optBoolean("isPlatformAdmin", false)
                )
            )
        }
        return out
    }

    private fun parseWorkspaces(arr: JSONArray?): List<WorkspaceSummary> {
        if (arr == null) return emptyList()
        val out = ArrayList<WorkspaceSummary>(arr.length())
        for (i in 0 until arr.length()) {
            val w = arr.optJSONObject(i) ?: continue
            val id = w.optString("id", "").trim()
            if (id.isEmpty()) continue
            out.add(
                WorkspaceSummary(
                    id = id,
                    name = w.optString("name", id).trim().ifEmpty { id },
                    rootPath = w.optString("rootPath", ""),
                    accentColor = w.optString("accentColor", "#007AFF").ifBlank { "#007AFF" }
                )
            )
        }
        return out
    }

    private fun parseThreads(arr: JSONArray?, adminAgentIds: Set<String>): List<ThreadSummary> {
        if (arr == null) return emptyList()
        val out = ArrayList<ThreadSummary>(arr.length())
        for (i in 0 until arr.length()) {
            val t = arr.optJSONObject(i) ?: continue
            val id = t.optString("id", "").trim()
            if (id.isEmpty()) continue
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
            val cp = t.optJSONObject("relayCheckpoint")
            val wsId = t.optString("workspaceId", "").trim().ifEmpty { GENERAL_WORKSPACE_ID }
            out.add(
                ThreadSummary(
                    id = id,
                    type = type,
                    name = t.optString("name", id).trim().ifEmpty { id },
                    agentId = agentId,
                    members = members,
                    workspaceId = wsId,
                    workspacePath = t.optString("workspacePath", ""),
                    totalMessages = t.optInt("totalMessages", msgs.size),
                    hasMoreBefore = t.optBoolean("hasMoreBefore", false),
                    lastMessageId = t.optLong("lastMessageId", lastMsg?.dbId ?: 0L),
                    lastMessageFrom = t.optString("lastMessageFrom", lastMsg?.from.orEmpty()),
                    lastMessagePreview = t.optString("lastMessagePreview", lastMsg?.text.orEmpty()),
                    lastMessageAt = t.optLong("lastMessageAt", lastMsg?.ts ?: 0L),
                    runStatus = t.optString("runStatus", ""),
                    workflowStatus = wf?.optString("status", "").orEmpty(),
                    relayCheckpointPaused = cp?.optString("status", "") == "paused",
                    isPlatformSecretary = type == "dm" && adminAgentIds.contains(agentId),
                    needsUser = t.optBoolean("needsUserAction", t.optBoolean("needsUser", false)),
                    messages = msgs
                )
            )
        }
        return out
    }

    private fun parsePendingDrafts(
        arr: JSONArray?,
        wsMap: Map<String, WorkspaceSummary>,
        threadNames: Map<String, String>,
        out: MutableList<ApprovalCardItem>
    ) {
        if (arr == null) return
        for (i in 0 until arr.length()) {
            val d = arr.optJSONObject(i) ?: continue
            if (d.optString("status", "pending") != "pending") continue
            val draftId = d.optString("id", "").trim()
            if (draftId.isEmpty()) continue
            val tid = d.optString("sourceThreadId", "")
            val wsId = d.optString("workspaceId", GENERAL_WORKSPACE_ID).ifBlank { GENERAL_WORKSPACE_ID }
            val ws = wsMap[wsId]
            val title = d.optString("title", "").ifBlank { d.optString("summary", "待确认团队草案") }.ifBlank { "待确认团队草案" }
            val kickoff = d.optString("kickoffPrompt", "").trim()
            out.add(ApprovalCardItem(
                id = draftId, kind = ApprovalKind.DRAFT, threadId = tid,
                threadName = threadNames[tid] ?: "平台秘书提案",
                agentName = d.optString("sourceAgentName", "全局秘书"),
                workspaceId = wsId, workspaceName = ws?.name ?: "通用空间",
                workspaceColor = ws?.accentColor ?: "#007AFF", title = title,
                summary = kickoff.ifBlank { "由 ${d.optString("sourceAgentName", "全局秘书")} 发起，确认后将立即生效。" },
                payloadHash = d.optString("payloadHash", "").trim(),
                createdAt = d.optLong("createdAt", 0L)
            ))
        }
    }

    private fun parseActiveAdminPermissions(
        arr: JSONArray?,
        agentNames: Map<String, String>,
        threadNames: Map<String, String>,
        out: MutableList<ApprovalCardItem>
    ) {
        if (arr == null) return
        for (i in 0 until arr.length()) {
            val p = arr.optJSONObject(i) ?: continue
            val reqId = p.optString("requestId", "").trim()
            if (reqId.isEmpty()) continue
            val tid = p.optString("threadId", "")
            val aid = p.optString("agentId", "")
            val preview = p.optJSONObject("adminPlanPreview")
            out.add(ApprovalCardItem(
                id = reqId, kind = ApprovalKind.PERMISSION, threadId = tid,
                threadName = threadNames[tid] ?: "待确认操作", agentId = aid,
                agentName = agentNames[aid] ?: "AI 员工",
                title = preview?.optString("summary", "").orEmpty().ifBlank { p.optString("action", "高危操作待确认") },
                summary = p.optString("command", "").ifBlank { "需要主机 Owner 明确点击批准后才会执行。" },
                riskLevel = p.optString("riskLevel", "high"),
                createdAt = p.optLong("createdAt", System.currentTimeMillis())
            ))
        }
    }
}
