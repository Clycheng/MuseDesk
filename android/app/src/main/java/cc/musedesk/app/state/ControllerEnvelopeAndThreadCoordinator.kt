package cc.musedesk.app.state

import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.OutgoingImageAttachment
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal class EnvelopeSettledCallbacks(
    val onSearchSettled: (Boolean) -> Unit = {},
    val onScheduleActionSettled: () -> Unit = {},
    val onHubImportSettled: () -> Unit = {},
    val onDocListSettled: () -> Unit = {},
    val onDocReadSettled: (Boolean) -> Unit = {},
    val onDocSaveSettled: () -> Unit = {},
    val onMaintenanceSettled: () -> Unit = {},
    val onNodeUpgradeProgress: (String) -> Unit = {},
    val onHostStateUpgradeCheck: () -> Unit = {},
    val onTeamCreateSettled: () -> Unit = {},
    val onHandoffSettled: () -> Unit = {},
    val onDiffSettled: (String) -> Unit = {},
    val onCommitSettled: (Boolean, String) -> Unit = { _, _ -> },
    val onAccountsStateSettled: () -> Unit = {},
    val onAccountsActionSettled: () -> Unit = {},
    val onRulesSettled: (String, Boolean, Boolean) -> Unit = { _, _, _ -> },
    val onFilesSettled: (String, Boolean, Boolean) -> Unit = { _, _, _ -> },
    val onWorkspaceConfigSettled: (Boolean) -> Unit = {},
    val onGlobalError: (String) -> Unit = {},
    val onWorkspaceCreateFinished: () -> Unit = {}
)

internal class ControllerEnvelopeAndThreadCoordinator(
    private val uiState: MutableStateFlow<MuseDeskUiState>,
    private val readSyncTracker: ReadSyncTracker,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val sendThreadMsg: (String, String, String, Boolean, List<OutgoingImageAttachment>) -> Boolean,
    private val saveCachedHostState: (String, JSONObject) -> Unit,
    private val saveReadCursors: (String, Map<String, Long>, Map<String, Long>) -> Unit,
    private val saveSelectedWorkspaceId: (String) -> Unit,
    private val showToast: (String) -> Unit,
    private val onAutoSpeakSummary: (String, String) -> Unit,
    private val onBackgroundNotify: (String, String, String) -> Unit,
    private val settled: EnvelopeSettledCallbacks
) {
    fun markThreadRead(threadId: String) {
        val st = uiState.value
        if (st.threads.none { it.id == threadId }) return
        val (nextIds, nextTs) = ReadSyncHelper.markThreadReadLocal(st, threadId, System.currentTimeMillis())
        saveReadCursors(st.activeHostId, nextIds, nextTs)
        uiState.update { it.copy(readWatermarks = nextIds, readTimestamps = nextTs) }
        emitMarkReadIfOwner(threadId)
    }

    fun openThread(threadId: String) {
        val st = uiState.value
        val th = st.threads.firstOrNull { it.id == threadId }
        val (nextIds, nextTs) = ReadSyncHelper.markThreadReadLocal(st, threadId)
        saveReadCursors(st.activeHostId, nextIds, nextTs)
        val fetchBody = th?.let { ReadSyncHelper.buildCatchUpFetchBody(it).second }
            ?: JSONObject().put("threadId", threadId).put("limit", 40)
        val sent = sendWs("thread.messages.fetch", threadId, "", fetchBody)
        uiState.update {
            it.copy(openThreadId = threadId, readWatermarks = nextIds, readTimestamps = nextTs, loadingThreadIds = if (sent) it.loadingThreadIds + threadId else it.loadingThreadIds - threadId)
        }
        emitMarkReadIfOwner(threadId)
    }

    fun openOrStartDmWithAgent(agentId: String) {
        if (uiState.value.isSharedMember) {
            showToast("受邀协作模式仅支持在授权群聊中 @该员工")
            return
        }
        val existing = uiState.value.threads.firstOrNull {
            it.id == "dm-$agentId" || (it.type == "dm" && it.agentId == agentId)
        }
        if (existing != null) {
            openThread(existing.id)
        } else {
            val synced = requestHostSync()
            showToast(if (synced) "正在同步该成员私聊会话，请稍候重试" else "主机未连接，无法同步会话")
        }
    }

    fun loadOlderMessages(threadId: String) {
        val th = uiState.value.threads.firstOrNull { it.id == threadId } ?: return
        val oldest = th.messages.firstOrNull { it.dbId > 0L }?.dbId ?: return
        if (uiState.value.loadingThreadIds.contains(threadId)) return
        val body = JSONObject().put("threadId", threadId).put("beforeId", oldest).put("limit", 40)
        if (sendWs("thread.messages.fetch", threadId, "", body)) uiState.update { it.copy(loadingThreadIds = it.loadingThreadIds + threadId) }
        else showToast("当前未连接到主机，无法加载更早消息")
    }

    fun requestFullMessageBody(threadId: String, dbId: Long) {
        if (dbId <= 0L) return
        sendWs("message.body.fetch", threadId, "", JSONObject().put("threadId", threadId).put("messageId", dbId))
    }

    fun sendMessage(threadId: String, text: String, voiceOrigin: Boolean, attachments: List<OutgoingImageAttachment> = emptyList()) {
        val clean = text.trim()
        if (clean.isEmpty() && attachments.isEmpty()) return
        val clientMsgId = "mob_${UUID.randomUUID().toString().take(12)}"
        if (!sendThreadMsg(threadId, clean, clientMsgId, voiceOrigin, attachments)) {
            showToast("当前未连接到主机，请稍后重试")
            return
        }
        val nowMs = System.currentTimeMillis()
        uiState.update { st ->
            ControllerActionHelpers.appendOptimisticUserMessage(st, threadId, clean, attachments.size, clientMsgId, nowMs)
        }
    }

    fun answerApproval(card: ApprovalCardItem, approve: Boolean) {
        if (uiState.value.isSharedMember) {
            showToast("仅主机所有者可执行审批操作")
            return
        }
        val cmd = ApprovalProtocolHelper.buildApprovalCommand(card, approve)
        if (cmd == null) {
            showToast("草案校验摘要缺失，正在重新同步…")
            requestHostSync()
            return
        }
        if (!sendWs(cmd.type, cmd.threadId, cmd.agentId, cmd.body)) {
            showToast("主机未连接，操作未发出")
            return
        }
        if (card.kind == ApprovalKind.DRAFT) {
            showToast(if (approve) "已提交草案批准请求…" else "已提交拒绝草案请求…")
        } else {
            uiState.update { st -> ControllerActionHelpers.removeResolvedApproval(st, card, approve) }
        }
    }

    fun requestHostSync(): Boolean =
        sendWs("host.sync", "", "", JSONObject().put("capabilities", JSONArray().put("paged_history_v1")))

    fun emitMarkReadIfOwner(threadId: String) {
        val st = uiState.value
        if (st.isSharedMember) return
        val cmd = ReadSyncHelper.buildMarkReadCommand(st, threadId, readSyncTracker.snapshotLastSent()) ?: return
        if (sendWs(cmd.type, cmd.threadId, "", cmd.body)) readSyncTracker.recordMarkReadSent(cmd)
    }

    fun sendCatchUpIfNeeded(threadId: String) {
        val th = uiState.value.threads.firstOrNull { it.id == threadId } ?: return
        val (afterId, body) = ReadSyncHelper.buildCatchUpFetchBody(th)
        if (!readSyncTracker.shouldSendCatchUp(threadId, afterId)) return
        sendWs("thread.messages.fetch", threadId, "", body)
    }

    fun handleEnvelope(env: JSONObject, isAppInForeground: Boolean) {
        val envType = env.optString("type")
        if (envType == "host.state") {
            env.optJSONObject("body")?.let { saveCachedHostState(uiState.value.activeHostId, it) }
        }
        val prevSelectedWsId = uiState.value.selectedWorkspaceId
        val reduction = WsEnvelopeReducer.reduce(uiState.value, env)
        val st = reduction.state
        uiState.value = st
        if (envType == "workspace.search.result") settled.onSearchSettled(st.searchState.loading)
        if (envType == "schedules.action.result") settled.onScheduleActionSettled()
        if (envType == "team.bundle.import.result") settled.onHubImportSettled()
        if (envType == "doc.list.result") settled.onDocListSettled()
        if (envType == "doc.read.result") settled.onDocReadSettled(st.docsState.reading)
        if (envType == "doc.save.result") settled.onDocSaveSettled()
        if (HostMaintenanceHelper.isMaintenanceEnvelope(envType)) settled.onMaintenanceSettled()
        if (envType == "node.upgrade.progress") settled.onNodeUpgradeProgress(st.nodeUpgradeState.phase)
        if (envType == "host.state") settled.onHostStateUpgradeCheck()
        if (TeamCreateHelper.isTeamCreateEnvelope(envType)) settled.onTeamCreateSettled()
        if (envType == "memory.handoff.result") settled.onHandoffSettled()
        if (envType == "workspace.diff.result") settled.onDiffSettled(env.optString("threadId").trim())
        else if (envType == "workspace.commit.result") settled.onCommitSettled(env.optJSONObject("body")?.optBoolean("ok", false) == true, env.optString("threadId").trim())
        if (envType == "accounts.state") settled.onAccountsStateSettled()
        else if (envType == "accounts.action.result") settled.onAccountsActionSettled()
        if (WorkspaceRulesReducer.isRulesEnvelope(envType)) settled.onRulesSettled(envType, st.rulesState.loading, st.rulesState.saving)
        if (WorkspaceFilesReducer.isFilesEnvelope(envType)) settled.onFilesSettled(envType, st.filesState.loading, st.filesState.reading)
        if (envType == "workspace.updateConfig.result") settled.onWorkspaceConfigSettled(st.workspaceConfigState.saving)
        if (envType == "error") settled.onGlobalError(st.toastMessage)
        if (envType == "workspace.create.result") {
            if (!st.workspaceCreating) settled.onWorkspaceCreateFinished()
            if (st.selectedWorkspaceId != prevSelectedWsId) saveSelectedWorkspaceId(st.selectedWorkspaceId)
        }
        if (envType == "host.state" || envType == "thread.read.updated" || reduction.markReadThreadId != null) {
            saveReadCursors(st.activeHostId, st.readWatermarks, st.readTimestamps)
        }
        if (reduction.needsHostSync) requestHostSync()
        reduction.markReadThreadId?.let { emitMarkReadIfOwner(it) }
        reduction.catchUpThreadId?.let { sendCatchUpIfNeeded(it) }
        ControllerActionHelpers.extractAutoSpeakPayload(st, reduction.completedAiMessage)?.let { (spoken, hint) ->
            onAutoSpeakSummary(spoken, hint)
        }
        if (!isAppInForeground) {
            reduction.notifyTitleBodyThread?.let { (title, body, tid) -> onBackgroundNotify(title, body, tid) }
        }
    }
}
