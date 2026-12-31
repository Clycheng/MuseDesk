package cc.musedesk.app.state

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ScheduleItem
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkspaceSearchState
import cc.musedesk.app.core.parseScheduleActionResult
import cc.musedesk.app.core.parseSchedulesState
import cc.musedesk.app.core.parseWorkspaceSearchResult
import org.json.JSONObject

/**
 * Pure protocol builders, workspace filters, and state reducers for
 * workspace search (`US-03K1`) and scheduled tasks (`US-03N4`) on Android.
 */
object SearchAndSchedulesHelper {

    fun effectiveSearchWorkspaceId(selectedWorkspaceId: String): String {
        val clean = selectedWorkspaceId.trim()
        return when {
            clean.isEmpty() || clean.equals("ws_shared", ignoreCase = true) ->
                ProtocolParser.GENERAL_WORKSPACE_ID
            else -> clean
        }
    }

    fun buildWorkspaceSearchBody(
        requestId: String,
        workspaceId: String,
        query: String,
        limit: Int = 15
    ): JSONObject = JSONObject()
        .put("requestId", requestId.trim())
        .put("workspaceId", effectiveSearchWorkspaceId(workspaceId))
        .put("query", query.trim())
        .put("limit", limit.coerceIn(1, 30))

    fun buildScheduleToggleBody(id: String, enabled: Boolean): JSONObject =
        JSONObject().put("id", id.trim()).put("enabled", enabled)

    fun buildScheduleRunNowBody(id: String): JSONObject =
        JSONObject().put("id", id.trim())

    fun reduceAuxEnvelope(state: MuseDeskUiState, type: String, body: JSONObject, envThreadId: String = ""): EnvelopeReduction? = when (type) {
        "workspace.search.result" -> reduceWorkspaceSearchResult(state, body)
        "schedules.state" -> reduceSchedulesState(state, body)
        "schedules.action.result" -> reduceScheduleActionResult(state, body)
        "team.bundle.import.result" -> reduceTeamBundleImportResult(state, body)
        "doc.list.result" -> WorkspaceDocsReducer.reduceDocListResult(state, body)
        "doc.read.result" -> WorkspaceDocsReducer.reduceDocReadResult(state, body)
        "doc.save.result" -> WorkspaceDocsReducer.reduceDocSaveResult(state, body)
        "workspaces.updated" -> WorkspaceCreateHelper.reduceWorkspacesUpdated(state, body)
        "workspace.create.result" -> WorkspaceCreateHelper.reduceWorkspaceCreateResult(state, body)
        "workspace.updateConfig.result" -> WorkspaceConfigReducer.reduceUpdateConfigResult(state, body)
        "maintenance.state",
        "maintenance.dry_run.result",
        "maintenance.run.result",
        "maintenance.config.result" -> HostMaintenanceHelper.reduceMaintenanceEnvelope(state, type, body)
        "node.upgrade.progress" -> NodeUpgradeHelper.reduceNodeUpgradeProgress(state, body)
        "agent.created", "group.created", "group.create.failed" -> TeamCreateHelper.reduceTeamCreateEnvelope(state, type, body)
        "agent.genesis.event", "agent.genesis.confirmed", "agent.genesis.cancelled", "agent.genesis.uploadAck" ->
            AgentGenesisReducer.reduceGenesisEnvelope(state, type, body)
        "task.list.result", "task.upsert.result", "task.updated" ->
            WorkspaceTaskReducer.reduceTaskEnvelope(state, type, body)
        "draft.list.result", "draft.create.result", "draft.approve.result", "draft.reject.result",
        "draft.created", "draft.updated" ->
            DraftPlanReducer.reduceDraftEnvelope(state, type, body)
        "eval.list.result", "eval.get.result", "eval.start.result",
        "eval.started", "eval.completed" ->
            EvalCenterReducer.reduceEvalEnvelope(state, type, body)
        "factpack.result", "org.whitelist.list.result",
        "org.whitelist.updated", "org.whitelist.set.result" ->
            OrgGovernanceReducer.reduceOrgGovEnvelope(state, type, body)
        "agent.updated", "agent.deleted", "group.updated", "group.deleted" -> TeamCreateHelper.reduceTeamManageEnvelope(state, type, body)
        "memory.state", "memory.handoff.result" -> ThreadMemoryHelper.reduceMemoryEnvelope(state, type, body)
        "workspace.diff.result" -> WorkspaceDiffReducer.reduceDiffResult(state, body, envThreadId)
        "workspace.commit.result" -> WorkspaceDiffReducer.reduceCommitResult(state, body, envThreadId)
        "accounts.state" -> AccountPoolReducer.reduceAccountsState(state, body)
        "accounts.action.result" -> AccountPoolReducer.reduceAccountActionResult(state, body)
        "archive.list.result", "archive.preview.result", "archive.adopt.result" ->
            ArchiveSessionsReducer.reduceArchiveEnvelope(state, type, body)
        "channels.status.result", "channels.status.push", "channels.feishu.result",
        "channels.weixin.qr.result", "channels.weixin.poll.result" ->
            ChannelsControlReducer.reduceChannelsEnvelope(state, type, body)
        "skills.updated", "skill.sync.result" ->
            SkillsReducer.reduceSkillsEnvelope(state, type, body)
        "host.diagnostics.result" -> HostDiagnosticsReducer.reduceDiagnosticsResult(state, body)
        "sync.status.result", "sync.push.result", "sync.pull.result", "sync.setAuto.result", "sync.deleteCloud.result" ->
            SyncVaultReducer.reduceSyncEnvelope(state, type, body)
        "workspace.rules.list.result", "workspace.rules.upsert.result",
        "workspace.rules.setStatus.result", "workspace.rules.delete.result" ->
            WorkspaceRulesReducer.reduceRulesEnvelope(state, type, body)
        "fs.list.result", "fs.readFile.result", "fs.shortcuts.result" -> WorkspaceFilesReducer.reduceFilesEnvelope(state, type, body)
        "fs.uploadFile.ack", "fs.uploadFile.result" -> WorkspaceUploadReducer.reduceUploadEnvelope(state, type, body)
        "fs.readImage.result" -> MediaAndStepsReducer.reduceFsReadImageResult(state, body)
        "attachment.read.result" -> MediaAndStepsReducer.reduceAttachmentReadResult(state, body)
        "message.steps.result" -> MediaAndStepsReducer.reduceMessageStepsResult(state, body, envThreadId)
        "thread.queue.updated" -> AgentControlHelper.reduceThreadQueueUpdated(state, body, envThreadId)
        "thread.cleared", "host.capabilities" -> AgentControlHelper.reduceControlEnvelope(state, type, body)
        "engines.list.result" -> CustomEnginesReducer.reduceListResult(
            AgentControlHelper.reduceControlEnvelope(state, type, body).state,
            body
        )
        "engines.upsert.result", "engines.delete.result", "engines.test.result" ->
            CustomEnginesReducer.reduceEnginesEnvelope(state, type, body)
        "group.relayLimit.updated" ->
            WorkflowRelayHelper.reduceGroupRelayLimitUpdated(state, body, envThreadId)
        "runtime.state.updated", "runtime.recovery.card" ->
            WorkflowRelayHelper.reduceRuntimeEnvelope(state, type, body, envThreadId)
        "workspace.copyStyle.result" ->
            AgentAdminStyleHelper.reduceCopyStyleResult(state, body)
        else -> null
    }

    fun reduceTeamBundleImportResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val ok = body.optBoolean("ok", false)
        if (!ok) {
            val err = body.optString("error", "").trim().ifBlank { "班底导入失败，请稍后重试" }
            return EnvelopeReduction(state.copy(hubImporting = false, hubImportFeedback = err, toastMessage = err))
        }
        val agentCount = body.optJSONArray("createdAgentIds")?.length() ?: 0
        val groupCount = body.optJSONArray("createdGroupIds")?.length() ?: 0
        val msg = "已导入 $agentCount 位员工、$groupCount 个群聊"
        return EnvelopeReduction(state.copy(hubImporting = false, hubImportFeedback = msg, toastMessage = msg))
    }

    fun reduceWorkspaceSearchResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val parsed = parseWorkspaceSearchResult(body)
        val cur = state.searchState
        if (cur.activeRequestId.isBlank() || parsed.requestId != cur.activeRequestId) {
            return EnvelopeReduction(state)
        }
        val expectedWs = effectiveSearchWorkspaceId(cur.workspaceId.ifBlank { state.selectedWorkspaceId })
        if (parsed.workspaceId.isBlank() || parsed.workspaceId != expectedWs) {
            return EnvelopeReduction(state)
        }
        val nextSearch = cur.copy(
            loading = false,
            error = if (parsed.ok) "" else parsed.error.ifBlank { "搜索失败，请稍后重试" },
            messages = if (parsed.ok) parsed.messages else emptyList(),
            docs = if (parsed.ok) parsed.docs else emptyList()
        )
        return EnvelopeReduction(state.copy(searchState = nextSearch))
    }

    fun reduceSchedulesState(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isSharedMember) return EnvelopeReduction(state)
        val incoming = parseSchedulesState(body)
        val prevById = state.schedules.associateBy { it.id }
        val incomingById = incoming.associateBy { it.id }
        val nextPending = state.pendingScheduleIds.filterNot { id ->
            val cur = incomingById[id]
            val prev = prevById[id]
            cur == null ||
                prev == null ||
                cur.lastStatus.equals("running", ignoreCase = true) ||
                cur.lastStatus != prev.lastStatus ||
                cur.lastRunMs != prev.lastRunMs ||
                cur.runCount != prev.runCount ||
                cur.enabled != prev.enabled
        }.toSet()
        return EnvelopeReduction(
            state.copy(
                schedules = incoming,
                schedulesLoading = false,
                pendingScheduleIds = nextPending
            )
        )
    }

    fun reduceScheduleActionResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isSharedMember) return EnvelopeReduction(state)
        val (ok, err) = parseScheduleActionResult(body)
        if (!ok) {
            val msg = err.ifBlank { "定时任务操作失败" }
            return EnvelopeReduction(
                state.copy(
                    pendingScheduleIds = emptySet(),
                    schedulesLoading = false,
                    scheduleSaving = false,
                    scheduleSaveError = if (state.scheduleSaving) msg else state.scheduleSaveError,
                    toastMessage = msg
                )
            )
        }
        return if (state.scheduleSaving) {
            EnvelopeReduction(
                state.copy(
                    schedulesLoading = false,
                    scheduleSaving = false,
                    scheduleSaveError = "",
                    scheduleSaveSuccessNonce = state.scheduleSaveSuccessNonce + 1,
                    toastMessage = "定时任务已保存"
                )
            )
        } else {
            EnvelopeReduction(state.copy(schedulesLoading = false))
        }
    }

    fun applyScheduleSaveTimeout(state: MuseDeskUiState): MuseDeskUiState {
        if (!state.scheduleSaving) return state
        val msg = "保存超时，请检查主机连接后重试"
        return state.copy(scheduleSaving = false, scheduleSaveError = msg, toastMessage = msg)
    }

    fun filterSchedulesByWorkspace(
        schedules: List<ScheduleItem>,
        threads: List<ThreadSummary>,
        selectedWorkspaceId: String
    ): List<ScheduleItem> {
        val rawWs = selectedWorkspaceId.trim()
        if (rawWs.isEmpty() || rawWs == "all") return schedules
        val targetWs = effectiveSearchWorkspaceId(rawWs)
        val threadWsById = threads.associate { it.id to it.workspaceId.trim() }
        return schedules.filter { job ->
            val resolved = job.workspaceId.trim().ifEmpty { threadWsById[job.threadId].orEmpty() }
            resolved.isNotEmpty() && effectiveSearchWorkspaceId(resolved) == targetWs
        }
    }

    fun canRunScheduleNow(item: ScheduleItem, pendingIds: Set<String>): Boolean =
        !item.lastStatus.equals("running", ignoreCase = true) && !pendingIds.contains(item.id)

    fun applySearchTimeout(state: MuseDeskUiState, requestId: String): MuseDeskUiState {
        val cur = state.searchState
        if (cur.activeRequestId != requestId || !cur.loading) return state
        return state.copy(searchState = cur.copy(loading = false, error = "搜索超时，请检查主机连接后重试"))
    }

    fun clearRemoteSearchOnDisconnect(state: MuseDeskUiState): WorkspaceSearchState {
        val cur = state.searchState
        if (state.isSharedMember) return cur
        if (cur.query.isBlank()) return WorkspaceSearchState()
        return WorkspaceSearchState(
            query = cur.query,
            workspaceId = cur.workspaceId,
            error = "主机连接已断开，请重连后重试"
        )
    }
}
