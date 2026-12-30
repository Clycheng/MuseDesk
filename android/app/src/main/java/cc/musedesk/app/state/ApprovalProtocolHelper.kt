package cc.musedesk.app.state

import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkflowParser
import org.json.JSONObject

data class OutgoingWsCommand(
    val type: String,
    val threadId: String,
    val agentId: String,
    val body: JSONObject
)

/**
 * Pure reducer & command builder for approval-related Node WebSocket frames:
 * `draft.*`, `workflow.updated`, `workflow.action`, `relay.checkpoint.*`, and `permission.answer`.
 */
object ApprovalProtocolHelper {

    fun buildApprovalCommand(card: ApprovalCardItem, approve: Boolean): OutgoingWsCommand? {
        return when (card.kind) {
            ApprovalKind.PERMISSION -> OutgoingWsCommand(
                type = "permission.answer",
                threadId = card.threadId,
                agentId = card.agentId,
                body = JSONObject()
                    .put("requestId", card.id)
                    .put("allow", approve)
                    .put("trustTarget", false)
            )
            ApprovalKind.DRAFT -> {
                if (approve && card.payloadHash.isBlank()) return null
                val payload = JSONObject()
                    .put("draftId", card.id)
                    .put("workspaceId", card.workspaceId)
                if (approve) payload.put("payloadHash", card.payloadHash)
                OutgoingWsCommand(
                    type = if (approve) "draft.approve" else "draft.reject",
                    threadId = card.threadId,
                    agentId = "",
                    body = payload
                )
            }
            ApprovalKind.WORKFLOW_GATE -> {
                val action = when {
                    !approve -> "cancel"
                    card.workflowStatus == "blocked" -> "retry"
                    else -> "approve"
                }
                OutgoingWsCommand(
                    type = "workflow.action",
                    threadId = card.threadId,
                    agentId = "",
                    body = JSONObject().put("threadId", card.threadId).put("action", action)
                )
            }
            ApprovalKind.RELAY_CHECKPOINT -> OutgoingWsCommand(
                type = "relay.checkpoint.action",
                threadId = card.threadId,
                agentId = "",
                body = JSONObject()
                    .put("threadId", card.threadId)
                    .put("action", if (approve) "continue" else "stop")
            )
        }
    }

    fun reduceDraftCreated(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val d = body.optJSONObject("draft") ?: body
        val id = d.optString("id", "").trim()
        if (id.isEmpty()) return EnvelopeReduction(state)
        val tid = d.optString("sourceThreadId", "")
        val wsId = d.optString("workspaceId", ProtocolParser.GENERAL_WORKSPACE_ID)
            .ifBlank { ProtocolParser.GENERAL_WORKSPACE_ID }
        val title = d.optString("title", "")
            .ifBlank { d.optString("summary", "待确认团队草案") }
            .ifBlank { "待确认团队草案" }
        val kickoff = d.optString("kickoffPrompt", "").trim()
        val card = ApprovalCardItem(
            id = id,
            kind = ApprovalKind.DRAFT,
            threadId = tid,
            threadName = state.threads.firstOrNull { it.id == tid }?.name ?: "平台秘书提案",
            agentName = d.optString("sourceAgentName", "全局秘书"),
            workspaceId = wsId,
            workspaceName = state.workspaceName(wsId),
            workspaceColor = state.workspaceColor(wsId),
            title = title,
            summary = kickoff.ifBlank { "由 ${d.optString("sourceAgentName", "全局秘书")} 发起，确认后立即生效。" },
            payloadHash = d.optString("payloadHash", "").trim(),
            createdAt = d.optLong("createdAt", System.currentTimeMillis())
        )
        return EnvelopeReduction(
            state = state.copy(approvals = listOf(card) + state.approvals.filterNot { it.id == id }),
            notifyTitleBodyThread = Triple("新提案待拍板", card.title, tid)
        )
    }

    fun reduceDraftResolved(state: MuseDeskUiState, body: JSONObject, type: String): EnvelopeReduction {
        val ok = body.optBoolean("ok", true)
        if (!ok) {
            val err = body.optString("error", "草案处理失败")
            return EnvelopeReduction(state.copy(toastMessage = err), needsHostSync = true)
        }
        val resultObj = body.optJSONObject("result")
        val id = resultObj?.optString("draftId", "").orEmpty()
            .ifBlank { body.optString("draftId", body.optString("id", "")) }
            .trim()
        val toast = if (type == "draft.approve.result") "团队草案已批准生效" else "已拒绝该团队草案"
        return EnvelopeReduction(
            state = state.copy(
                approvals = state.approvals.filterNot { it.id == id },
                toastMessage = toast
            )
        )
    }

    fun reduceWorkflowUpdated(state: MuseDeskUiState, body: JSONObject, threadId: String): EnvelopeReduction {
        val wfObj = body.optJSONObject("workflow")
        val wfOverview = WorkflowParser.parseWorkflowOverview(wfObj)
        val wfStatus = wfOverview?.status
            ?: wfObj?.optString("status", "").orEmpty().ifBlank { body.optString("status", "") }.trim()
        val updated = patchThread(state.threads, threadId) {
            it.copy(
                workflowStatus = wfStatus,
                workflow = wfOverview ?: it.workflow?.copy(status = wfStatus.ifBlank { it.workflow.status })
            )
        }
        val th = updated.firstOrNull { it.id == threadId }
        val cardId = "wf:$threadId"
        val nextApprovals = if (wfStatus == "waiting_approval" || wfStatus == "blocked") {
            val reason = wfObj?.optString("blockedReason", "").orEmpty()
            val card = ApprovalCardItem(
                id = cardId,
                kind = ApprovalKind.WORKFLOW_GATE,
                threadId = threadId,
                threadName = th?.name ?: "项目流程",
                workspaceId = th?.workspaceId.orEmpty(),
                workspaceName = state.workspaceName(th?.workspaceId.orEmpty()),
                workspaceColor = state.workspaceColor(th?.workspaceId.orEmpty()),
                title = if (wfStatus == "blocked") "流程阻塞待重试：${th?.name ?: threadId}" else "阶段成果待拍板：${th?.name ?: threadId}",
                summary = reason.ifBlank { th?.lastMessagePreview.orEmpty() }.ifBlank { "等待你确认推进下一阶段。" },
                workflowStatus = wfStatus,
                createdAt = System.currentTimeMillis()
            )
            listOf(card) + state.approvals.filterNot { it.id == cardId }
        } else {
            state.approvals.filterNot { it.id == cardId }
        }
        return EnvelopeReduction(state.copy(threads = updated, approvals = nextApprovals))
    }

    fun reduceRelayCheckpoint(state: MuseDeskUiState, body: JSONObject, threadId: String): EnvelopeReduction {
        val cpObj = body.optJSONObject("checkpoint")
        val summary = WorkflowParser.parseRelayCheckpoint(cpObj)
        val paused = summary?.status == "paused"
        val updated = patchThread(state.threads, threadId) {
            it.copy(relayCheckpointPaused = paused, relayCheckpoint = if (paused) summary else null)
        }
        val th = updated.firstOrNull { it.id == threadId }
        val cardId = "cp:$threadId"
        val nextApprovals = if (paused) {
            val card = ApprovalCardItem(
                id = cardId,
                kind = ApprovalKind.RELAY_CHECKPOINT,
                threadId = threadId,
                threadName = th?.name ?: "群聊接力",
                workspaceId = th?.workspaceId.orEmpty(),
                workspaceName = state.workspaceName(th?.workspaceId.orEmpty()),
                workspaceColor = state.workspaceColor(th?.workspaceId.orEmpty()),
                title = "群聊接力已暂停：${th?.name ?: threadId}",
                summary = th?.lastMessagePreview.orEmpty().ifBlank { "已达本轮接力上限，点击批准继续推进。" },
                createdAt = System.currentTimeMillis()
            )
            listOf(card) + state.approvals.filterNot { it.id == cardId }
        } else {
            state.approvals.filterNot { it.id == cardId }
        }
        return EnvelopeReduction(state.copy(threads = updated, approvals = nextApprovals))
    }

    private fun patchThread(threads: List<ThreadSummary>, threadId: String, fn: (ThreadSummary) -> ThreadSummary): List<ThreadSummary> {
        if (threadId.isBlank()) return threads
        return threads.map { if (it.id == threadId) fn(it) else it }
    }
}
