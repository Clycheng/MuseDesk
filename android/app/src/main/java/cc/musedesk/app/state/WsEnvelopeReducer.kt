package cc.musedesk.app.state

import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ThreadSummary
import org.json.JSONObject

data class EnvelopeReduction(
    val state: MuseDeskUiState,
    val completedAiMessage: Pair<String, ChatMessageItem>? = null,
    val notifyTitleBodyThread: Triple<String, String, String>? = null,
    val needsHostSync: Boolean = false,
    val markReadThreadId: String? = null,
    val catchUpThreadId: String? = null
)

/**
 * Pure state reducer for MuseDesk Node WebSocket envelopes (`paged_history_v1`).
 * Aligned strictly with `node/internal/protocol/types.go`, `workflow.go`, `draft_plans_approve.go`,
 * and `relay_checkpoint.go`. Free of Android framework dependencies for direct JVM testing.
 */
object WsEnvelopeReducer {

    fun reduce(state: MuseDeskUiState, env: JSONObject): EnvelopeReduction {
        val type = env.optString("type", "").trim()
        val body = env.optJSONObject("body") ?: JSONObject()
        val threadId = env.optString("threadId", body.optString("threadId", "")).trim()
        return when (type) {
            "host.state" -> reduceHostState(state, body)
            "host.status" -> reduceHostStatus(state, env, body)
            "error" -> reduceGlobalError(state, body)
            "thread.messages.page" -> reduceMessagesPage(state, body, threadId)
            "thread.read.updated" -> ReadSyncHelper.reduceThreadReadUpdated(state, body)
            "thread.userMessages.committed" -> reduceCommittedUserMessages(state, body, threadId)
            "agent.event" -> reduceAgentEvent(state, env, body, threadId)
            "message.body.result" -> reduceFullMessageBody(state, body, threadId)
            "draft.created" -> ApprovalProtocolHelper.reduceDraftCreated(state, body)
            "draft.approve.result", "draft.reject.result" -> ApprovalProtocolHelper.reduceDraftResolved(state, body, type)
            "workflow.updated", "workflow.action.result" -> ApprovalProtocolHelper.reduceWorkflowUpdated(state, body, threadId)
            "relay.checkpoint.updated" -> ApprovalProtocolHelper.reduceRelayCheckpoint(state, body, threadId)
            else -> SearchAndSchedulesHelper.reduceAuxEnvelope(state, type, body, threadId) ?: EnvelopeReduction(state)
        }
    }

    private fun reduceHostState(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val snap = ProtocolParser.parseHostState(body)
        val existingById = state.threads.associateBy { it.id }
        val mergedThreads = snap.threads.map { incoming ->
            val prev = existingById[incoming.id]
            incoming.copy(
                needsUser = ReadSyncHelper.preserveNeedsUser(prev, incoming),
                messages = if (incoming.messages.isNotEmpty()) incoming.messages else prev?.messages.orEmpty(),
                typingAgentIds = prev?.typingAgentIds.orEmpty()
            )
        }
        val selectedWs = if (
            state.selectedWorkspaceId != "all" &&
            state.selectedWorkspaceId != ProtocolParser.GENERAL_WORKSPACE_ID &&
            snap.workspaces.none { it.id == state.selectedWorkspaceId }
        ) "all" else state.selectedWorkspaceId
        val nextIsNonOwner = snap.accessRole == "member" || state.activeHost?.isNonOwner == true
        val nextMode = if (snap.accessMode == cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT || state.activeHost?.isIsolatedTenant == true) cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT else cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
        val nextIsSharedScope = nextIsNonOwner && nextMode != cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
        val readSync = ReadSyncHelper.reconcileHostStateReadSync(state, mergedThreads, snap.readCursors, nextIsSharedScope)
        return EnvelopeReduction(
            state = state.copy(
                agents = snap.agents, threads = mergedThreads, workspaces = snap.workspaces, approvals = snap.pendingApprovals,
                accessRole = if (nextIsNonOwner) "member" else snap.accessRole, accessMode = nextMode,
                tenantId = snap.tenantId.ifBlank { state.activeHost?.tenantId.orEmpty() }, sharedScope = snap.sharedScope,
                selectedWorkspaceId = selectedWs, readWatermarks = readSync.readWatermarks, readTimestamps = readSync.readTimestamps, skillsState = SkillsReducer.reduceHostStateSkills(state.skillsState, snap.skills, nextIsNonOwner)
            ),
            markReadThreadId = readSync.markReadThreadId,
            catchUpThreadId = readSync.catchUpThreadId
        )
    }

    private fun reduceHostStatus(state: MuseDeskUiState, env: JSONObject, body: JSONObject): EnvelopeReduction {
        val hostId = env.optString("hostId", body.optString("hostId", "")).trim()
        val status = when {
            body.has("online") -> if (body.optBoolean("online", false)) "online" else "offline"
            else -> body.optString("status", "").trim().lowercase()
        }
        if (hostId.isEmpty() || status.isEmpty()) return EnvelopeReduction(state)
        val updatedHosts = state.hosts.map { if (it.id == hostId) it.copy(status = status) else it }
        val offlineReason = body.optString("disconnectReason", "").trim().ifBlank { "目标主机当前离线" }
        val notice = when {
            hostId == state.activeHostId && status == "offline" -> offlineReason
            hostId == state.activeHostId && status == "online" -> ""
            else -> state.wsNotice
        }
        return EnvelopeReduction(state.copy(hosts = updatedHosts, wsNotice = notice))
    }

    private fun reduceGlobalError(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val rawMsg = body.optString("message", "").ifBlank { body.optString("error", "") }
        val msg = cc.musedesk.app.core.TeamManagementHelper.formatTenantWsError(body.optString("code", ""), rawMsg)
        return EnvelopeReduction(state.copy(toastMessage = msg, loadingThreadIds = emptySet()))
    }

    private fun reduceMessagesPage(state: MuseDeskUiState, body: JSONObject, fallbackThreadId: String): EnvelopeReduction {
        val page = ProtocolParser.parseMessagesPage(body, fallbackThreadId)
        if (page.threadId.isEmpty()) return EnvelopeReduction(state)
        val updatedThreads = state.threads.map { th ->
            if (th.id != page.threadId) return@map th
            val merged = when (page.mode) {
                "before" -> mergeDedupMessages(page.messages, th.messages)
                "after" -> mergeDedupMessages(th.messages, page.messages)
                else -> page.messages
            }
            val last = merged.lastOrNull()
            th.copy(
                messages = merged,
                totalMessages = page.totalMessages.coerceAtLeast(merged.size),
                hasMoreBefore = if (page.mode == "after") th.hasMoreBefore else page.hasMoreBefore,
                lastMessageId = maxOf(th.lastMessageId, page.newestId, last?.dbId ?: 0L),
                lastMessageAt = maxOf(th.lastMessageAt, last?.ts ?: 0L),
                lastMessageFrom = last?.from ?: th.lastMessageFrom,
                lastMessagePreview = last?.text?.take(160) ?: th.lastMessagePreview
            )
        }
        val target = updatedThreads.firstOrNull { it.id == page.threadId }
        val isOpen = state.openThreadId == page.threadId
        val (nextReadIds, nextReadTs) = if (isOpen && target != null) {
            val maxId = maxOf(page.newestId, target.lastMessageId, target.messages.maxOfOrNull { it.dbId } ?: 0L)
            val maxTs = maxOf(target.lastMessageAt, target.messages.maxOfOrNull { it.ts } ?: 0L)
            ReadSyncHelper.advanceLocalReadState(state, page.threadId, maxId, maxTs)
        } else {
            state.readWatermarks to state.readTimestamps
        }
        val nextState = state.copy(
            threads = updatedThreads,
            loadingThreadIds = state.loadingThreadIds - page.threadId,
            readWatermarks = nextReadIds,
            readTimestamps = nextReadTs
        )
        return EnvelopeReduction(
            state = nextState,
            markReadThreadId = if (isOpen && !nextState.isSharedMember) page.threadId else null
        )
    }

    private fun reduceCommittedUserMessages(state: MuseDeskUiState, body: JSONObject, threadId: String): EnvelopeReduction {
        val committed = ProtocolParser.parseMessages(body.optJSONArray("messages"), threadId)
        if (committed.isEmpty()) return EnvelopeReduction(state)
        val hasUserReply = committed.any { it.from == "user" }
        val updated = patchThread(state.threads, threadId) { th ->
            val merged = mergeDedupMessages(th.messages, committed)
            val last = merged.lastOrNull()
            th.copy(
                messages = merged,
                needsUser = if (hasUserReply) false else th.needsUser,
                lastMessageId = maxOf(th.lastMessageId, last?.dbId ?: 0L),
                lastMessageAt = maxOf(th.lastMessageAt, last?.ts ?: 0L),
                lastMessageFrom = last?.from ?: th.lastMessageFrom,
                lastMessagePreview = last?.text?.take(160) ?: th.lastMessagePreview
            )
        }
        return EnvelopeReduction(state.copy(threads = updated))
    }

    private fun reduceAgentEvent(
        state: MuseDeskUiState,
        env: JSONObject,
        body: JSONObject,
        threadId: String
    ): EnvelopeReduction {
        val eventKind = body.optString("kind", "").ifBlank { body.optString("type", "") }.trim()
        val agentId = env.optString("agentId", body.optString("agentId", "")).trim()
        val now = env.optLong("ts", System.currentTimeMillis())
        return when (eventKind) {
            "turn.started" -> {
                val updated = patchThread(state.threads, threadId) { th ->
                    val typing = (th.typingAgentIds + agentId).filter { it.isNotBlank() }.distinct()
                    th.copy(typingAgentIds = typing, runStatus = "running", needsUser = false)
                }
                EnvelopeReduction(state.copy(threads = updated))
            }

            "text.delta" -> {
                val delta = body.optString("delta", "").ifBlank { body.optString("text", "") }
                if (delta.isEmpty()) return EnvelopeReduction(state)
                val updated = patchThread(state.threads, threadId) { th ->
                    val msgs = th.messages.toMutableList()
                    val lastIdx = msgs.indexOfLast { it.streaming && it.from == agentId }
                    if (lastIdx >= 0) {
                        val cur = msgs[lastIdx]
                        msgs[lastIdx] = cur.copy(text = cur.text + delta, ts = now)
                    } else {
                        msgs.add(
                            ChatMessageItem(
                                id = "stream_${threadId}_${agentId}_$now",
                                from = agentId.ifBlank { "assistant" },
                                text = delta,
                                ts = now,
                                streaming = true
                            )
                        )
                    }
                    th.copy(
                        messages = msgs,
                        lastMessageAt = now,
                        lastMessageFrom = agentId,
                        lastMessagePreview = msgs.lastOrNull()?.text?.take(160) ?: th.lastMessagePreview
                    )
                }
                EnvelopeReduction(state.copy(threads = updated))
            }

            "error" -> {
                val errMsg = body.optString("message", "").ifBlank { body.optString("error", "AI 执行异常") }
                val updated = patchThread(state.threads, threadId) { th ->
                    val remaining = th.typingAgentIds.filterNot { it == agentId }
                    th.copy(typingAgentIds = remaining, runStatus = if (remaining.isEmpty()) "idle" else th.runStatus)
                }
                EnvelopeReduction(state.copy(threads = updated, toastMessage = errMsg))
            }

            "turn.completed", "turn.failed", "turn.cancelled" -> {
                var finishedMsg: ChatMessageItem? = null
                val status = body.optString("status", "").lowercase()
                val finalText = body.optString("delta", "").ifBlank { body.optString("text", "") }
                val errText = body.optString("message", "").ifBlank { body.optString("error", "") }
                val failed = eventKind == "turn.failed" || status == "failed"
                val interrupted = eventKind == "turn.cancelled" || status == "interrupted"
                val needsUser = if (failed || interrupted) {
                    false
                } else if (body.has("needsUserAction")) {
                    body.optBoolean("needsUserAction", false)
                } else {
                    body.optBoolean("needsUser", false)
                }
                val updated = patchThread(state.threads, threadId) { th ->
                    val msgs = th.messages.toMutableList()
                    val lastIdx = msgs.indexOfLast { it.streaming && (agentId.isEmpty() || it.from == agentId) }
                    if (lastIdx >= 0) {
                        val cur = msgs[lastIdx]
                        val resolved = when {
                            finalText.isNotBlank() -> finalText
                            failed && cur.text.isBlank() -> "执行失败：${errText.ifBlank { "请稍后重试" }}"
                            else -> cur.text
                        }
                        finishedMsg = cur.copy(text = resolved, streaming = false, ts = now)
                        msgs[lastIdx] = finishedMsg!!
                    } else if (finalText.isNotBlank() || errText.isNotBlank() || failed) {
                        val text = finalText.ifBlank { "执行失败：${errText.ifBlank { "请稍后重试" }}" }
                        finishedMsg = ChatMessageItem(
                            id = "fin_${threadId}_${agentId}_$now",
                            from = agentId.ifBlank { "assistant" },
                            text = text,
                            ts = now,
                            streaming = false
                        )
                        msgs.add(finishedMsg!!)
                    }
                    val remaining = th.typingAgentIds.filterNot { it == agentId }
                    val last = msgs.lastOrNull()
                    th.copy(
                        messages = msgs,
                        typingAgentIds = remaining,
                        runStatus = if (remaining.isEmpty()) "idle" else th.runStatus,
                        needsUser = needsUser,
                        lastMessageAt = maxOf(th.lastMessageAt, last?.ts ?: now),
                        lastMessageFrom = last?.from ?: th.lastMessageFrom,
                        lastMessagePreview = last?.text?.take(160) ?: th.lastMessagePreview
                    )
                }
                val targetTh = updated.firstOrNull { it.id == threadId }
                val isOpen = state.openThreadId == threadId && threadId.isNotBlank()
                val (nextIds, nextTs) = if (isOpen && targetTh != null) {
                    ReadSyncHelper.advanceLocalReadState(state, threadId, targetTh.lastMessageId, targetTh.lastMessageAt)
                } else {
                    state.readWatermarks to state.readTimestamps
                }
                val nextState = state.copy(threads = updated, readWatermarks = nextIds, readTimestamps = nextTs)
                val threadName = targetTh?.name ?: "MuseDesk"
                val notif = finishedMsg?.let { Triple(threadName, it.text.take(160), threadId) }
                EnvelopeReduction(
                    state = nextState,
                    completedAiMessage = if (!failed) finishedMsg?.let { threadId to it } else null,
                    notifyTitleBodyThread = notif,
                    markReadThreadId = if (isOpen && !nextState.isSharedMember) threadId else null
                )
            }

            "permission.requested" -> {
                val reqId = body.optString("requestId", "").trim()
                if (reqId.isEmpty()) return EnvelopeReduction(state)
                val agentName = state.agents.firstOrNull { it.id == agentId }?.name ?: "AI 员工"
                val th = state.threads.firstOrNull { it.id == threadId }
                val preview = body.optJSONObject("adminPlanPreview")
                val title = preview?.optString("summary", "").orEmpty()
                    .ifBlank { body.optString("action", "高危操作待确认") }
                    .ifBlank { "高危操作待确认" }
                val summary = body.optString("command", "")
                    .ifBlank { body.optString("summary", "需要你手动点击批准后执行") }
                val card = ApprovalCardItem(
                    id = reqId,
                    kind = ApprovalKind.PERMISSION,
                    threadId = threadId,
                    threadName = th?.name ?: "待确认操作",
                    agentId = agentId,
                    agentName = agentName,
                    workspaceId = th?.workspaceId.orEmpty(),
                    workspaceName = state.workspaceName(th?.workspaceId.orEmpty()),
                    workspaceColor = state.workspaceColor(th?.workspaceId.orEmpty()),
                    title = title,
                    summary = summary,
                    riskLevel = body.optString("riskLevel", "high"),
                    createdAt = now
                )
                EnvelopeReduction(
                    state = state.copy(approvals = listOf(card) + state.approvals.filterNot { it.id == reqId }),
                    notifyTitleBodyThread = Triple("待拍板：${card.title}", card.summary, threadId)
                )
            }

            "permission.resolved" -> {
                val reqId = body.optString("requestId", "").trim()
                EnvelopeReduction(state.copy(approvals = state.approvals.filterNot { it.id == reqId }))
            }

            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceFullMessageBody(state: MuseDeskUiState, body: JSONObject, threadId: String): EnvelopeReduction {
        val dbId = body.optLong("messageId", 0L)
        val fullText = body.optString("text", "")
        if (dbId <= 0L || fullText.isEmpty()) return EnvelopeReduction(state)
        val updated = patchThread(state.threads, threadId) { th ->
            th.copy(messages = th.messages.map { m ->
                if (m.dbId == dbId) m.copy(text = fullText, textTruncated = false) else m
            })
        }
        return EnvelopeReduction(state.copy(threads = updated))
    }

    private fun patchThread(threads: List<ThreadSummary>, threadId: String, fn: (ThreadSummary) -> ThreadSummary): List<ThreadSummary> {
        if (threadId.isBlank()) return threads
        return threads.map { if (it.id == threadId) fn(it) else it }
    }

    fun mergeDedupMessages(first: List<ChatMessageItem>, second: List<ChatMessageItem>): List<ChatMessageItem> {
        val result = ArrayList<ChatMessageItem>(first.size + second.size)
        val byDbId = HashMap<Long, Int>()
        val byClientId = HashMap<String, Int>()
        val byId = HashMap<String, Int>()
        fun upsert(msg: ChatMessageItem) {
            val existingIdx = when {
                msg.dbId > 0L && byDbId.containsKey(msg.dbId) -> byDbId[msg.dbId]
                msg.clientMsgId.isNotEmpty() && byClientId.containsKey(msg.clientMsgId) -> byClientId[msg.clientMsgId]
                byId.containsKey(msg.id) -> byId[msg.id]
                else -> null
            }
            if (existingIdx != null) {
                result[existingIdx] = msg
                if (msg.dbId > 0L) byDbId[msg.dbId] = existingIdx
                if (msg.clientMsgId.isNotEmpty()) byClientId[msg.clientMsgId] = existingIdx
                byId[msg.id] = existingIdx
            } else {
                val idx = result.size
                result.add(msg)
                if (msg.dbId > 0L) byDbId[msg.dbId] = idx
                if (msg.clientMsgId.isNotEmpty()) byClientId[msg.clientMsgId] = idx
                byId[msg.id] = idx
            }
        }
        first.forEach(::upsert)
        second.forEach(::upsert)
        return result
    }
}
