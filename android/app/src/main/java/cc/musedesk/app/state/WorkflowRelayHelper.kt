package cc.musedesk.app.state

import cc.musedesk.app.core.RelayCheckpointSummary
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkflowParser
import org.json.JSONObject

/**
 * Pure protocol validators, payload builders, and reducers for Wave 7O (`US-03A32`):
 * `workflow.setGateMode`, `workflow.action`, `relay.checkpoint.action`, and `group.setRelayLimit`.
 * Free of Android framework dependencies for direct JVM unit testing.
 */
object WorkflowRelayHelper {
    const val GATE_MODE_CHECKPOINT = "checkpoint"
    const val GATE_MODE_AUTO = "auto"

    const val RELAY_LIMIT_DEFAULT = 15
    const val RELAY_LIMIT_EXTENDED = 30
    const val RELAY_LIMIT_UNLIMITED = -1

    const val RUN_MODE_DISCUSSION = "discussion"
    const val RUN_MODE_EXECUTION = "execution"

    val VALID_GATE_MODES: Set<String> = setOf(GATE_MODE_CHECKPOINT, GATE_MODE_AUTO)
    val VALID_RELAY_ACTIONS: Set<String> = setOf("continue", "stop")
    val VALID_RELAY_LIMITS: Set<Int> = setOf(RELAY_LIMIT_DEFAULT, RELAY_LIMIT_EXTENDED, RELAY_LIMIT_UNLIMITED)
    val CONFIRM_REQUIRED_WORKFLOW_ACTIONS: Set<String> = setOf("cancel", "skip", "accept_blocked")
    val VALID_RUN_MODES: Set<String> = setOf(RUN_MODE_DISCUSSION, RUN_MODE_EXECUTION)
    val VALID_RUNTIME_RESUME_ACTIONS: Set<String> = setOf("continue", "skip", "stop")
    val RECOVERABLE_RUN_STATUSES: Set<String> = setOf("stalled", "awaiting_approval", "user_stopped")
    val VALID_RUN_STATUSES: Set<String> = setOf("idle", "running", "awaiting_approval", "stalled", "user_stopped", "completed")
    val CONFIRM_REQUIRED_RUNTIME_ACTIONS: Set<String> = setOf("skip", "stop")

    fun normalizeRelayMaxTurns(raw: Int): Int = WorkflowParser.normalizeRelayMaxTurns(raw)

    fun isValidGateMode(mode: String): Boolean = mode.trim().lowercase() in VALID_GATE_MODES

    fun isValidRelayAction(action: String): Boolean = action.trim().lowercase() in VALID_RELAY_ACTIONS

    fun isValidRelayLimit(maxTurns: Int): Boolean = maxTurns in VALID_RELAY_LIMITS

    fun allowedWorkflowActions(workflowStatus: String): List<String> = when (workflowStatus.trim().lowercase()) {
        "waiting_approval" -> listOf("approve", "skip", "cancel")
        "blocked" -> listOf("retry", "accept_blocked", "skip", "cancel")
        "running" -> listOf("skip", "cancel")
        else -> emptyList()
    }

    fun isWorkflowActionAllowed(workflowStatus: String, action: String): Boolean =
        action.trim().lowercase() in allowedWorkflowActions(workflowStatus)

    fun requiresConfirmation(action: String): Boolean =
        action.trim().lowercase() in CONFIRM_REQUIRED_WORKFLOW_ACTIONS

    fun parseRelayCheckpoint(cp: JSONObject?): RelayCheckpointSummary? = WorkflowParser.parseRelayCheckpoint(cp)

    fun buildSetGateModeBody(threadId: String, gateMode: String): JSONObject =
        JSONObject().put("threadId", threadId.trim()).put("gateMode", gateMode.trim().lowercase())

    fun buildWorkflowActionBody(threadId: String, action: String): JSONObject =
        JSONObject().put("threadId", threadId.trim()).put("action", action.trim().lowercase())

    fun buildRelayCheckpointActionBody(threadId: String, action: String): JSONObject =
        JSONObject().put("threadId", threadId.trim()).put("action", action.trim().lowercase())

    fun buildSetRelayLimitBody(threadId: String, maxTurns: Int): JSONObject =
        JSONObject().put("threadId", threadId.trim()).put("maxTurns", maxTurns)

    fun relayLimitLabel(maxTurns: Int): String = when (normalizeRelayMaxTurns(maxTurns)) {
        RELAY_LIMIT_UNLIMITED -> "无限制"
        RELAY_LIMIT_EXTENDED -> "30 轮"
        else -> "15 轮"
    }

    fun relayLimitToast(maxTurns: Int): String = when (maxTurns) {
        RELAY_LIMIT_UNLIMITED -> "已设为不按轮暂停（无限制）"
        RELAY_LIMIT_EXTENDED -> "已设为长程讨论（30 轮暂停确认）"
        else -> "已设为深度讨论（15 轮暂停确认）"
    }

    fun workflowActionLabel(action: String): String = when (action.trim().lowercase()) {
        "approve" -> "通过推进"
        "retry" -> "重试当前步"
        "accept_blocked" -> "采纳当前稿继续"
        "skip" -> "跳过当前步"
        "cancel" -> "取消流程"
        else -> action
    }

    fun workflowConfirmCopy(action: String): Pair<String, String> = when (action.trim().lowercase()) {
        "cancel" -> "确认取消当前工作流" to "将立即中断并取消本轮工作流推进，已生成消息保留，无法撤销。"
        "skip" -> "确认跳过当前步骤" to "将跳过当前步骤直接进入下一阶段，确定继续吗？"
        "accept_blocked" -> "确认采纳当前稿并继续" to "将按当前产物放行阻塞步骤并推进后续阶段，确定继续吗？"
        else -> "确认操作" to "确定执行该工作流操作吗？"
    }

    fun applyOptimisticGateMode(state: MuseDeskUiState, threadId: String, gateMode: String): MuseDeskUiState {
        val tid = threadId.trim()
        val mode = gateMode.trim().lowercase()
        if (tid.isEmpty() || !isValidGateMode(mode)) return state
        return state.copy(
            threads = state.threads.map { th ->
                if (th.id == tid && th.workflow != null) th.copy(workflow = th.workflow.copy(gateMode = mode)) else th
            }
        )
    }

    fun applyOptimisticRelayLimit(state: MuseDeskUiState, threadId: String, maxTurns: Int): MuseDeskUiState {
        val tid = threadId.trim()
        if (tid.isEmpty() || !isValidRelayLimit(maxTurns)) return state
        return state.copy(
            threads = state.threads.map { th ->
                if (th.id == tid && th.type == "group" && th.workflow == null) th.copy(relayMaxTurns = maxTurns) else th
            }
        )
    }

    fun reduceGroupRelayLimitUpdated(
        state: MuseDeskUiState,
        body: JSONObject,
        envThreadId: String
    ): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val tid = body.optString("threadId", envThreadId).trim()
        if (tid.isEmpty() || !body.has("relayMaxTurns")) return EnvelopeReduction(state)
        val normalized = normalizeRelayMaxTurns(body.optInt("relayMaxTurns", RELAY_LIMIT_DEFAULT))
        val updated: List<ThreadSummary> = state.threads.map { th ->
            if (th.id == tid && th.type == "group" && th.workflow == null) th.copy(relayMaxTurns = normalized) else th
        }
        return EnvelopeReduction(state.copy(threads = updated))
    }

    fun isValidRunMode(mode: String): Boolean = mode.trim().lowercase() in VALID_RUN_MODES
    fun normalizeRunMode(raw: String): String =
        if (raw.trim().equals(RUN_MODE_EXECUTION, ignoreCase = true)) RUN_MODE_EXECUTION else RUN_MODE_DISCUSSION
    fun isValidRuntimeResumeAction(action: String): Boolean = action.trim().lowercase() in VALID_RUNTIME_RESUME_ACTIONS
    fun isRecoverableRunStatus(status: String): Boolean = status.trim().lowercase() in RECOVERABLE_RUN_STATUSES
    fun shouldMountRuntimeOrRelayBanner(thread: ThreadSummary, isNonOwner: Boolean): Boolean {
        if (isNonOwner) return false
        val isFreeGroupCheckpoint = thread.type == "group" && thread.workflow == null && thread.relayCheckpointPaused
        return isFreeGroupCheckpoint || isRecoverableRunStatus(thread.runStatus)
    }
    fun canForceStop(thread: ThreadSummary): Boolean =
        thread.runStatus.trim().lowercase() in setOf("running", "stalled", "awaiting_approval") ||
            thread.typingAgentIds.isNotEmpty() ||
            thread.queuedMessages.isNotEmpty()

    fun buildSetRunModeBody(threadId: String, runMode: String): JSONObject =
        JSONObject().put("threadId", threadId.trim()).put("runMode", runMode.trim().lowercase())
    fun buildRuntimeResumeBody(threadId: String, action: String): JSONObject =
        JSONObject().put("threadId", threadId.trim()).put("action", action.trim().lowercase())
    fun buildRuntimeStopBody(threadId: String): JSONObject = JSONObject().put("threadId", threadId.trim())
    fun buildClearStallBody(threadId: String): JSONObject = JSONObject().put("threadId", threadId.trim())

    fun runModeToast(runMode: String): String = if (normalizeRunMode(runMode) == RUN_MODE_EXECUTION) {
        "已切为持续执行模式（30 轮安全阀兜底）"
    } else "已切为讨论模式（按轮次暂停确认）"

    fun runtimeStatusTitle(status: String): String = when (status.trim().lowercase()) {
        "stalled" -> "任务推进疑似卡顿"
        "awaiting_approval" -> "推进已暂停，等待你的确认"
        "user_stopped" -> "已手动停机"
        else -> ""
    }

    fun runtimeConfirmCopy(action: String): Pair<String, String> = when (action.trim().lowercase()) {
        "skip" -> "确认跳过当前停顿步骤" to "将跳过当前等待步骤继续后续推进，确定执行吗？"
        else -> "确认强制停机并清队列" to "将中断当前运行轮次、清空待发队列并锁定停机状态，确定执行吗？"
    }

    fun applyOptimisticRunMode(state: MuseDeskUiState, threadId: String, runMode: String): MuseDeskUiState {
        val tid = threadId.trim(); val mode = runMode.trim().lowercase()
        if (tid.isEmpty() || !isValidRunMode(mode)) return state
        return state.copy(threads = state.threads.map { th -> if (th.id == tid) th.copy(runMode = mode) else th })
    }

    fun applyOptimisticClearStall(state: MuseDeskUiState, threadId: String): MuseDeskUiState {
        val tid = threadId.trim()
        if (tid.isEmpty()) return state
        return state.copy(threads = state.threads.map { th ->
            if (th.id == tid) th.copy(runStatus = "idle", runPausedReason = "") else th
        })
    }

    fun applyOptimisticRuntimeStop(state: MuseDeskUiState, threadId: String): MuseDeskUiState {
        val tid = threadId.trim()
        if (tid.isEmpty()) return state
        return state.copy(threads = state.threads.map { th ->
            if (th.id == tid) th.copy(runStatus = "user_stopped", typingAgentIds = emptyList(), queuedMessages = emptyList()) else th
        })
    }

    fun reduceRuntimeEnvelope(state: MuseDeskUiState, type: String, body: JSONObject, envThreadId: String): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        if (type != "runtime.state.updated" && type != "runtime.recovery.card") return EnvelopeReduction(state)
        val tid = body.optString("threadId", envThreadId).trim()
        if (tid.isEmpty()) return EnvelopeReduction(state)
        val hasMode = body.has("runMode") && body.optString("runMode", "").isNotBlank()
        val rawStatus = body.optString("runStatus", body.optString("status", "")).trim().lowercase()
        val hasStatus = rawStatus in VALID_RUN_STATUSES
        val hasReason = body.has("runPausedReason") || body.has("pausedReason")
        val rawReason = body.optString("runPausedReason", body.optString("pausedReason", "")).trim()
        if (!hasMode && !hasStatus && !hasReason) return EnvelopeReduction(state)
        val updated = state.threads.map { th ->
            if (th.id != tid) th else th.copy(
                runMode = if (hasMode) normalizeRunMode(body.optString("runMode", "")) else th.runMode,
                runStatus = if (hasStatus) rawStatus else th.runStatus,
                runPausedReason = when {
                    hasReason -> rawReason
                    hasStatus && !isRecoverableRunStatus(rawStatus) -> ""
                    else -> th.runPausedReason
                }
            )
        }
        return EnvelopeReduction(state.copy(threads = updated))
    }
}
