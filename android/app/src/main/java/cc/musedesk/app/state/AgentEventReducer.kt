package cc.musedesk.app.state

import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.ThreadSummary
import org.json.JSONObject

/**
 * Pure reducer for `agent.event` WebSocket envelopes extracted from `WsEnvelopeReducer`.
 */
internal object AgentEventReducer {

    fun patchThread(threads: List<ThreadSummary>, threadId: String, fn: (ThreadSummary) -> ThreadSummary): List<ThreadSummary> {
        if (threadId.isBlank()) return threads
        return threads.map { if (it.id == threadId) fn(it) else it }
    }

    fun reduceAgentEvent(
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
}
