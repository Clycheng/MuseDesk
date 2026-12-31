package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject

internal object ProtocolEntityParsers {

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
                    atts.add(MessageAttachmentItem(a.optString("id", "att_$j"), a.optString("name", "file"), a.optString("mimeType", ""), a.optString("previewUrl", "")))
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

    fun parseSingleAgent(a: JSONObject?): AgentSummary? {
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

    fun parseAgents(arr: JSONArray?): List<AgentSummary> {
        if (arr == null) return emptyList()
        val out = ArrayList<AgentSummary>(arr.length())
        for (i in 0 until arr.length()) parseSingleAgent(arr.optJSONObject(i))?.let { out.add(it) }
        return out
    }

    fun parseWorkspaceSummary(w: JSONObject?): WorkspaceSummary? {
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

    fun parseWorkspaces(arr: JSONArray?): List<WorkspaceSummary> {
        if (arr == null) return emptyList()
        val out = ArrayList<WorkspaceSummary>(arr.length())
        for (i in 0 until arr.length()) parseWorkspaceSummary(arr.optJSONObject(i))?.let { out.add(it) }
        return out
    }

    fun parseSingleThread(t: JSONObject?, adminAgentIds: Set<String> = emptySet()): ThreadSummary? {
        if (t == null) return null
        val id = t.optString("id", "").trim()
        if (id.isEmpty()) return null
        val type = t.optString("type", "dm")
        val agentId = t.optString("agentId", "")
        val membersArr = t.optJSONArray("members")
        val members = mutableListOf<String>()
        if (membersArr != null) {
            for (j in 0 until membersArr.length()) {
                membersArr.optString(j, "").trim().takeIf { it.isNotEmpty() }?.let { members.add(it) }
            }
        }
        val msgs = parseMessages(t.optJSONArray("messages"), id)
        val lastMsg = msgs.lastOrNull()
        val wf = t.optJSONObject("workflow")
        val wfOverview = WorkflowParser.parseWorkflowOverview(wf)
        val cp = t.optJSONObject("relayCheckpoint")
        val wsId = t.optString("workspaceId", "").trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID }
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

    fun parseQueuedMessages(arr: JSONArray?): List<QueuedMessageItem> =
        if (arr == null) emptyList() else buildList {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val id = o.optString("id", "").trim(); if (id.isEmpty()) continue
                add(QueuedMessageItem(id, o.optString("clientMsgId", "").trim(), o.optString("text", ""), o.optInt("attachmentCount", 0), o.optLong("enqueuedAt", 0L)))
            }
        }

    fun parseQueuedMessagesMap(obj: JSONObject?): Map<String, List<QueuedMessageItem>> {
        if (obj == null) return emptyMap()
        val out = LinkedHashMap<String, List<QueuedMessageItem>>()
        val keys = obj.keys()
        while (keys.hasNext()) { val tid = keys.next().trim(); if (tid.isNotEmpty()) out[tid] = parseQueuedMessages(obj.optJSONArray(tid)) }
        return out
    }

    fun parseThreads(arr: JSONArray?, adminAgentIds: Set<String>): List<ThreadSummary> {
        if (arr == null) return emptyList()
        val out = ArrayList<ThreadSummary>(arr.length())
        for (i in 0 until arr.length()) parseSingleThread(arr.optJSONObject(i), adminAgentIds)?.let { out.add(it) }
        return out
    }
}
