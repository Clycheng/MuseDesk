package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject

/**
 * Cohesive parsing helpers for pending approvals (drafts, admin permissions, workflow gates,
 * relay checkpoints) and Cloud team access payloads.
 */
internal object ProtocolApprovalAndTeamParser {

    fun collectApprovals(
        body: JSONObject,
        wsMap: Map<String, WorkspaceSummary>,
        agentNames: Map<String, String>,
        threadNames: Map<String, String>,
        threads: List<ThreadSummary>
    ): List<ApprovalCardItem> {
        val approvals = mutableListOf<ApprovalCardItem>()
        parsePendingDrafts(body.optJSONArray("pendingDrafts"), wsMap, threadNames, approvals)
        parseActiveAdminPermissions(body.optJSONArray("activeAdminPermissions"), agentNames, threadNames, approvals)
        for (th in threads) {
            val ws = wsMap[th.workspaceId]
            val wsName = ws?.name ?: "通用空间"
            val wsColor = ws?.accentColor ?: "#007AFF"
            if (th.workflowStatus == "waiting_approval" || th.workflowStatus == "blocked") {
                approvals.add(ApprovalCardItem(
                    id = "wf:${th.id}", kind = ApprovalKind.WORKFLOW_GATE,
                    threadId = th.id, threadName = th.name, workspaceId = th.workspaceId,
                    workspaceName = wsName, workspaceColor = wsColor,
                    title = if (th.workflowStatus == "blocked") "流程阻塞待处理：${th.name}" else "阶段成果待拍板：${th.name}",
                    summary = th.lastMessagePreview.ifBlank { "AI 团队已完成当前阶段，等待你确认推进。" },
                    workflowStatus = th.workflowStatus, createdAt = th.lastMessageAt
                ))
            }
            if (th.relayCheckpointPaused) {
                approvals.add(ApprovalCardItem(
                    id = "cp:${th.id}", kind = ApprovalKind.RELAY_CHECKPOINT,
                    threadId = th.id, threadName = th.name, workspaceId = th.workspaceId,
                    workspaceName = wsName, workspaceColor = wsColor,
                    title = "群聊接力已暂停：${th.name}",
                    summary = th.lastMessagePreview.ifBlank { "已达本轮接力上限，点击批准继续推进。" },
                    createdAt = th.lastMessageAt
                ))
            }
        }
        return approvals
    }

    fun parseTeamAccess(root: JSONObject): Triple<List<TeamInviteItem>, List<TeamMemberItem>, Int> {
        val invites = mutableListOf<TeamInviteItem>()
        val invArr = root.optJSONArray("invites")
        if (invArr != null) {
            for (i in 0 until invArr.length()) {
                val o = invArr.optJSONObject(i) ?: continue
                val status = o.optString("status", "active").trim()
                if (status != "active") continue
                invites.add(TeamInviteItem(
                    id = o.optString("id", ""), scopeType = o.optString("scopeType", "workspace"),
                    scopeId = o.optString("scopeId", ""), scopeName = o.optString("scopeName", o.optString("scopeId", "")),
                    maxUses = o.optInt("maxUses", 1), usedCount = o.optInt("usedCount", 0),
                    expiresAt = o.optString("expiresAt", ""), status = status,
                    accessMode = TeamManagementHelper.normalizeAccessMode(o.optString("accessMode", ""))
                ))
            }
        }
        val members = mutableListOf<TeamMemberItem>()
        val memArr = root.optJSONArray("members")
        if (memArr != null) {
            for (i in 0 until memArr.length()) {
                val o = memArr.optJSONObject(i) ?: continue
                if (o.optString("status", "active") == "revoked") continue
                members.add(TeamMemberItem(
                    id = o.optString("id", ""), memberUserId = o.optString("memberUserId", ""),
                    memberName = o.optString("memberDisplayName", o.optString("memberName", o.optString("memberEmail", "协作成员"))),
                    scopeType = o.optString("scopeType", "workspace"), scopeId = o.optString("scopeId", ""),
                    scopeName = o.optString("scopeName", o.optString("scopeId", "")), status = o.optString("status", "active"),
                    accessMode = TeamManagementHelper.normalizeAccessMode(o.optString("accessMode", "")),
                    tenantId = o.optString("tenantId", "").trim()
                ))
            }
        }
        return Triple(invites, members, root.optInt("maxMembers", 10))
    }

    private fun parsePendingDrafts(
        arr: JSONArray?, wsMap: Map<String, WorkspaceSummary>, threadNames: Map<String, String>, out: MutableList<ApprovalCardItem>
    ) {
        if (arr == null) return
        for (i in 0 until arr.length()) {
            val d = arr.optJSONObject(i) ?: continue
            if (d.optString("status", "pending") != "pending") continue
            val draftId = d.optString("id", "").trim()
            if (draftId.isEmpty()) continue
            val tid = d.optString("sourceThreadId", "")
            val wsId = d.optString("workspaceId", ProtocolParser.GENERAL_WORKSPACE_ID).ifBlank { ProtocolParser.GENERAL_WORKSPACE_ID }
            val ws = wsMap[wsId]
            val title = d.optString("title", "").ifBlank { d.optString("summary", "待确认团队草案") }.ifBlank { "待确认团队草案" }
            val kickoff = d.optString("kickoffPrompt", "").trim()
            out.add(ApprovalCardItem(
                id = draftId, kind = ApprovalKind.DRAFT, threadId = tid,
                threadName = threadNames[tid] ?: "平台秘书提案", agentName = d.optString("sourceAgentName", "全局秘书"),
                workspaceId = wsId, workspaceName = ws?.name ?: "通用空间", workspaceColor = ws?.accentColor ?: "#007AFF",
                title = title, summary = kickoff.ifBlank { "由 ${d.optString("sourceAgentName", "全局秘书")} 发起，确认后将立即生效。" },
                payloadHash = d.optString("payloadHash", "").trim(), createdAt = d.optLong("createdAt", 0L)
            ))
        }
    }

    private fun parseActiveAdminPermissions(
        arr: JSONArray?, agentNames: Map<String, String>, threadNames: Map<String, String>, out: MutableList<ApprovalCardItem>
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
                threadName = threadNames[tid] ?: "待确认操作", agentId = aid, agentName = agentNames[aid] ?: "AI 员工",
                title = preview?.optString("summary", "").orEmpty().ifBlank { p.optString("action", "高危操作待确认") },
                summary = p.optString("command", "").ifBlank { "需要主机 Owner 明确点击批准后才会执行。" },
                riskLevel = p.optString("riskLevel", "high"), createdAt = p.optLong("createdAt", System.currentTimeMillis())
            ))
        }
    }
}
