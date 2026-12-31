package cc.musedesk.app.state

import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONObject

/**
 * Side-effect action handler for Wave 7O (`US-03A32`) group workflow & relay controls.
 * - `workflow.setGateMode` / `workflow.action`: `!state.isSharedMember` (Owner + isolated_tenant).
 * - `relay.checkpoint.action` / `group.setRelayLimit`: strict Owner-only (`!state.isNonOwner`).
 */
class WorkflowRelayActions(
    private val sendWs: (type: String, threadId: String, agentId: String, body: JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var lastActionKey: String = ""
    private var lastActionMs: Long = 0L

    private fun isThrottled(key: String, nowMs: Long): Boolean =
        key == lastActionKey && nowMs - lastActionMs < THROTTLE_MS

    private fun markSent(key: String, nowMs: Long) {
        lastActionKey = key; lastActionMs = nowMs
    }

    private fun failOffline(msg: String): Boolean {
        uiState.update { it.copy(toastMessage = msg) }
        return false
    }

    fun setWorkflowGateMode(
        threadId: String,
        gateMode: String,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val tid = threadId.trim(); val mode = gateMode.trim().lowercase()
        val st = uiState.value
        if (st.isSharedMember || tid.isEmpty() || !WorkflowRelayHelper.isValidGateMode(mode)) return false
        val th = st.threads.firstOrNull { it.id == tid } ?: return false
        if (th.type != "group" || th.workflow == null) return false
        val key = "gate:$tid:$mode"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，无法切换门禁模式")
        val sent = sendWs("workflow.setGateMode", tid, "", WorkflowRelayHelper.buildSetGateModeBody(tid, mode))
        if (!sent) return failOffline("主机未连接，门禁切换未发出")
        markSent(key, nowMs)
        val msg = if (mode == WorkflowRelayHelper.GATE_MODE_AUTO) "已切换为自动推进" else "已切换为节点拍板模式"
        uiState.update { WorkflowRelayHelper.applyOptimisticGateMode(it, tid, mode).copy(toastMessage = msg) }
        return true
    }

    fun sendWorkflowAction(
        threadId: String,
        action: String,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val tid = threadId.trim(); val act = action.trim().lowercase()
        val st = uiState.value
        if (st.isSharedMember || tid.isEmpty()) return false
        val th = st.threads.firstOrNull { it.id == tid } ?: return false
        val wf = th.workflow ?: return false
        if (th.type != "group" || !WorkflowRelayHelper.isWorkflowActionAllowed(wf.status, act)) return false
        val key = "wf:$tid:$act"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，无法执行工作流操作")
        val sent = sendWs("workflow.action", tid, "", WorkflowRelayHelper.buildWorkflowActionBody(tid, act))
        if (!sent) return failOffline("主机未连接，工作流指令未发出")
        markSent(key, nowMs)
        uiState.update { it.copy(toastMessage = "已发送：${WorkflowRelayHelper.workflowActionLabel(act)}") }
        return true
    }

    fun sendRelayCheckpointAction(
        threadId: String,
        action: String,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val tid = threadId.trim(); val act = action.trim().lowercase()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty() || !WorkflowRelayHelper.isValidRelayAction(act)) return false
        val th = st.threads.firstOrNull { it.id == tid } ?: return false
        if (th.type != "group" || th.workflow != null || !th.relayCheckpointPaused) return false
        val key = "cp:$tid:$act"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，恢复连接后可继续或停止")
        val sent = sendWs("relay.checkpoint.action", tid, "", WorkflowRelayHelper.buildRelayCheckpointActionBody(tid, act))
        if (!sent) return failOffline("主机未连接，接力操作未发出")
        markSent(key, nowMs)
        val msg = if (act == "continue") "已指令继续推进群聊" else "已停止本轮群聊接力"
        uiState.update { it.copy(toastMessage = msg) }
        return true
    }

    fun setGroupRelayLimit(
        threadId: String,
        maxTurns: Int,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty() || !WorkflowRelayHelper.isValidRelayLimit(maxTurns)) return false
        val th = st.threads.firstOrNull { it.id == tid } ?: return false
        if (th.type != "group" || th.workflow != null) return false
        val key = "limit:$tid:$maxTurns"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，恢复在线后可调整接力上限")
        val sent = sendWs("group.setRelayLimit", tid, "", WorkflowRelayHelper.buildSetRelayLimitBody(tid, maxTurns))
        if (!sent) return failOffline("主机未连接，接力上限修改未发出")
        markSent(key, nowMs)
        val toast = WorkflowRelayHelper.relayLimitToast(maxTurns)
        uiState.update { WorkflowRelayHelper.applyOptimisticRelayLimit(it, tid, maxTurns).copy(toastMessage = toast) }
        return true
    }

    fun setThreadRunMode(threadId: String, runMode: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        val tid = threadId.trim(); val mode = runMode.trim().lowercase()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty() || !WorkflowRelayHelper.isValidRunMode(mode)) return false
        if (st.threads.none { it.id == tid }) return false
        val key = "runmode:$tid:$mode"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，恢复在线后可切换运行模式")
        if (!sendWs("runtime.setMode", tid, "", WorkflowRelayHelper.buildSetRunModeBody(tid, mode))) {
            return failOffline("主机未连接，运行模式切换未发出")
        }
        markSent(key, nowMs)
        uiState.update { WorkflowRelayHelper.applyOptimisticRunMode(it, tid, mode).copy(toastMessage = WorkflowRelayHelper.runModeToast(mode)) }
        return true
    }

    fun sendRuntimeResume(threadId: String, action: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        val tid = threadId.trim(); val act = action.trim().lowercase()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty() || !WorkflowRelayHelper.isValidRuntimeResumeAction(act)) return false
        val th = st.threads.firstOrNull { it.id == tid } ?: return false
        if (!WorkflowRelayHelper.isRecoverableRunStatus(th.runStatus)) return false
        val key = "rtresume:$tid:$act"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，恢复连接后可继续或停止")
        if (!sendWs("runtime.resume", tid, "", WorkflowRelayHelper.buildRuntimeResumeBody(tid, act))) {
            return failOffline("主机未连接，运行恢复指令未发出")
        }
        markSent(key, nowMs)
        val toast = when (act) {
            "skip" -> "已指令跳过当前步骤"
            "stop" -> "已指令停止任务推进"
            else -> "已指令恢复推进"
        }
        uiState.update { it.copy(toastMessage = toast) }
        return true
    }

    fun sendRuntimeStop(threadId: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty()) return false
        val th = st.threads.firstOrNull { it.id == tid } ?: return false
        if (!WorkflowRelayHelper.canForceStop(th)) return false
        val key = "rtstop:$tid"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，无法执行停机")
        if (!sendWs("runtime.stop", tid, "", WorkflowRelayHelper.buildRuntimeStopBody(tid))) {
            return failOffline("主机未连接，停机指令未发出")
        }
        markSent(key, nowMs)
        uiState.update { WorkflowRelayHelper.applyOptimisticRuntimeStop(it, tid).copy(toastMessage = "已强制停机并清空待发队列") }
        return true
    }

    fun clearRuntimeStall(threadId: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty()) return false
        val th = st.threads.firstOrNull { it.id == tid } ?: return false
        if (!th.runStatus.equals("stalled", ignoreCase = true)) return false
        val key = "rtclear:$tid"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，恢复连接后可解除挂起")
        if (!sendWs("runtime.clearStall", tid, "", WorkflowRelayHelper.buildClearStallBody(tid))) {
            return failOffline("主机未连接，解除挂起未发出")
        }
        markSent(key, nowMs)
        uiState.update { WorkflowRelayHelper.applyOptimisticClearStall(it, tid).copy(toastMessage = "已解除卡顿挂起状态") }
        return true
    }

    fun switchGroupToExecutionAndContinue(threadId: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        val tid = threadId.trim()
        val st = uiState.value
        if (st.isNonOwner || tid.isEmpty()) return false
        val th = st.threads.firstOrNull { it.id == tid } ?: return false
        if (th.type != "group" || th.workflow != null || !th.relayCheckpointPaused) return false
        val key = "execcont:$tid"
        if (isThrottled(key, nowMs)) return false
        if (st.wsState != WsConnState.CONNECTED) return failOffline("主机未连接，恢复连接后可切换并继续")
        if (!sendWs("runtime.setMode", tid, "", WorkflowRelayHelper.buildSetRunModeBody(tid, WorkflowRelayHelper.RUN_MODE_EXECUTION))) {
            return failOffline("主机未连接，运行模式切换未发出")
        }
        uiState.update { WorkflowRelayHelper.applyOptimisticRunMode(it, tid, WorkflowRelayHelper.RUN_MODE_EXECUTION) }
        if (!sendWs("relay.checkpoint.action", tid, "", WorkflowRelayHelper.buildRelayCheckpointActionBody(tid, "continue"))) {
            return failOffline("已切换为持续执行模式，但继续指令发送失败，请重连后重试")
        }
        markSent(key, nowMs)
        uiState.update { it.copy(toastMessage = "已切为持续执行模式并继续推进") }
        return true
    }

    companion object {
        const val THROTTLE_MS = 1500L
    }
}
