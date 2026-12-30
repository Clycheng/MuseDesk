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

    val VALID_GATE_MODES: Set<String> = setOf(GATE_MODE_CHECKPOINT, GATE_MODE_AUTO)
    val VALID_RELAY_ACTIONS: Set<String> = setOf("continue", "stop")
    val VALID_RELAY_LIMITS: Set<Int> = setOf(RELAY_LIMIT_DEFAULT, RELAY_LIMIT_EXTENDED, RELAY_LIMIT_UNLIMITED)
    val CONFIRM_REQUIRED_WORKFLOW_ACTIONS: Set<String> = setOf("cancel", "skip", "accept_blocked")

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
}
