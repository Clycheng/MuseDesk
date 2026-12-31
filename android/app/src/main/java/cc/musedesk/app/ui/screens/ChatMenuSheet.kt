package cc.musedesk.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkflowRelayHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatMenuSheet(
    state: MuseDeskUiState,
    thread: ThreadSummary,
    onOpenMemory: () -> Unit,
    onOpenDiff: () -> Unit,
    onClearThread: () -> Unit,
    onTogglePin: () -> Unit,
    onToggleAutoTts: (Boolean) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val relayActions = LocalWorkflowRelayActions.current
    val isConnected = state.wsState == WsConnState.CONNECTED
    var showClearConfirm by remember { mutableStateOf(false) }
    var showRelayLimitDialog by remember { mutableStateOf(false) }
    var showForceStopConfirm by remember { mutableStateOf(false) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            Text(
                text = thread.name,
                color = colors.inkPrimary,
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp)
            )
            if (!state.isSharedMember) {
                ChatMenuActionRow("对话记忆与新开一轮") {
                    onDismiss()
                    onOpenMemory()
                }
                HairlineDivider(startIndent = 20.dp)
            }
            if (!state.isNonOwner) {
                ChatMenuActionRow("代码改动与提交") {
                    onDismiss()
                    onOpenDiff()
                }
                HairlineDivider(startIndent = 20.dp)
            }
            if (thread.type == "group" && thread.workflow != null && !state.isSharedMember) {
                val isAuto = thread.workflow.gateMode.equals(WorkflowRelayHelper.GATE_MODE_AUTO, ignoreCase = true)
                val nextMode = if (isAuto) WorkflowRelayHelper.GATE_MODE_CHECKPOINT else WorkflowRelayHelper.GATE_MODE_AUTO
                ChatMenuActionRow(if (isAuto) "工作流门禁：切换为节点拍板" else "工作流门禁：切换为自动推进") {
                    relayActions?.setWorkflowGateMode(thread.id, nextMode)
                    onDismiss()
                }
                HairlineDivider(startIndent = 20.dp)
            }
            if (thread.type == "group" && thread.workflow == null && !state.isNonOwner) {
                val label = WorkflowRelayHelper.relayLimitLabel(thread.relayMaxTurns)
                ChatMenuActionRow("群聊接力上限（$label ›）") {
                    showRelayLimitDialog = true
                }
                HairlineDivider(startIndent = 20.dp)
            }
            if (!state.isNonOwner) {
                val isExec = WorkflowRelayHelper.normalizeRunMode(thread.runMode) == WorkflowRelayHelper.RUN_MODE_EXECUTION
                val nextMode = if (isExec) WorkflowRelayHelper.RUN_MODE_DISCUSSION else WorkflowRelayHelper.RUN_MODE_EXECUTION
                val label = if (isExec) "运行模式：持续执行（点此切讨论）" else "运行模式：讨论（点此切持续执行）"
                ChatMenuActionRow(label) {
                    relayActions?.setThreadRunMode(thread.id, nextMode)
                    onDismiss()
                }
                HairlineDivider(startIndent = 20.dp)
            }
            if (!state.isNonOwner && WorkflowRelayHelper.canForceStop(thread)) {
                ChatMenuActionRow("强制停机并清队列", tint = colors.danger) {
                    showForceStopConfirm = true
                }
                HairlineDivider(startIndent = 20.dp)
            }
            if (!thread.isPlatformSecretary) {
                val pinned = state.pinnedThreadIds.contains(thread.id)
                ChatMenuActionRow(if (pinned) "取消置顶会话" else "置顶该会话") {
                    onTogglePin()
                    onDismiss()
                }
                HairlineDivider(startIndent = 20.dp)
            }
            ChatMenuActionRow(if (state.autoTtsEnabled) "关闭自动语音播报" else "开启自动语音播报") {
                onToggleAutoTts(!state.autoTtsEnabled)
                onDismiss()
            }
            if (!state.isSharedMember) {
                HairlineDivider(startIndent = 20.dp)
                ChatMenuActionRow("清空当前对话", tint = colors.danger) {
                    showClearConfirm = true
                }
            }
        }
    }

    if (showRelayLimitDialog && !state.isNonOwner && thread.type == "group" && thread.workflow == null) {
        RelayLimitPickerDialog(
            currentLimit = thread.relayMaxTurns,
            isNonOwner = state.isNonOwner,
            isConnected = isConnected,
            onSelect = { maxTurns ->
                showRelayLimitDialog = false
                relayActions?.setGroupRelayLimit(thread.id, maxTurns)
                onDismiss()
            },
            onDismiss = { showRelayLimitDialog = false }
        )
    }

    if (showForceStopConfirm && !state.isNonOwner && WorkflowRelayHelper.canForceStop(thread)) {
        val (title, body) = WorkflowRelayHelper.runtimeConfirmCopy("stop")
        AlertDialog(
            onDismissRequest = { showForceStopConfirm = false },
            title = { Text(title) },
            text = { Text(body) },
            confirmButton = {
                TextButton(onClick = {
                    showForceStopConfirm = false
                    relayActions?.sendRuntimeStop(thread.id)
                    onDismiss()
                }) { Text("确认停机", color = colors.danger, fontWeight = FontWeight.SemiBold) }
            },
            dismissButton = { TextButton(onClick = { showForceStopConfirm = false }) { Text("取消") } }
        )
    }

    if (showClearConfirm && !state.isSharedMember) {
        AlertDialog(
            onDismissRequest = { showClearConfirm = false },
            title = { Text("确认清空当前对话") },
            text = { Text("将清空「${thread.name}」的聊天消息与当前上下文，已锁定的对话记忆不受影响。") },
            confirmButton = {
                TextButton(onClick = { showClearConfirm = false; onClearThread(); onDismiss() }) {
                    Text("确认清空", color = colors.danger, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showClearConfirm = false }) { Text("取消") }
            }
        )
    }
}

@Composable
private fun ChatMenuActionRow(title: String, tint: Color? = null, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 14.dp)
    ) {
        Text(title, color = tint ?: colors.inkPrimary, fontSize = 15.sp)
    }
}
