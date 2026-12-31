package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkflowOverview
import cc.musedesk.app.state.WorkflowRelayActions
import cc.musedesk.app.state.WorkflowRelayHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

val LocalWorkflowRelayActions = staticCompositionLocalOf<WorkflowRelayActions?> { null }

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RelayCheckpointBanner(thread: ThreadSummary, isNonOwner: Boolean, isConnected: Boolean) {
    if (isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val actions = LocalWorkflowRelayActions.current
    if (thread.type == "group" && thread.workflow == null && thread.relayCheckpointPaused) {
        val cp = thread.relayCheckpoint
        val bonus = cp?.nextContinueBonus?.coerceAtLeast(1) ?: 10
        val progress = if (cp != null && cp.roundLimit > 0) {
            "已讨论 ${cp.executedTurns}/${cp.roundLimit} 轮，已暂停等待确认"
        } else "群聊接力已达本轮上限，等待你确认是否继续"
        val pendingText = cp?.pendingAgentNames?.takeIf { it.isNotEmpty() }?.joinToString("、")
        Column(
            modifier = Modifier.fillMaxWidth().background(colors.warn.copy(alpha = 0.12f)).padding(horizontal = 14.dp, vertical = 9.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(progress, color = colors.inkPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            if (!pendingText.isNullOrBlank()) {
                Text("待继续发言：$pendingText", color = colors.inkSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Button(
                    onClick = { actions?.sendRelayCheckpointAction(thread.id, "continue") },
                    enabled = isConnected && actions != null,
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                    modifier = Modifier.height(32.dp)
                ) { Text("继续推进 (+$bonus 轮)", fontSize = 12.sp) }
                OutlinedButton(
                    onClick = { actions?.switchGroupToExecutionAndContinue(thread.id) },
                    enabled = isConnected && actions != null,
                    modifier = Modifier.height(32.dp)
                ) { Text("切持续执行并继续", color = colors.accent, fontSize = 12.sp) }
                OutlinedButton(
                    onClick = { actions?.sendRelayCheckpointAction(thread.id, "stop") },
                    enabled = isConnected && actions != null,
                    modifier = Modifier.height(32.dp)
                ) { Text("停止讨论", color = colors.danger, fontSize = 12.sp) }
            }
        }
        HairlineDivider()
        return
    }
    if (!thread.relayCheckpointPaused && WorkflowRelayHelper.isRecoverableRunStatus(thread.runStatus)) {
        ThreadRuntimeBanner(thread = thread, isConnected = isConnected)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ThreadRuntimeBanner(thread: ThreadSummary, isConnected: Boolean) {
    val colors = LocalMuseDeskColors.current
    val actions = LocalWorkflowRelayActions.current
    val status = thread.runStatus.trim().lowercase()
    val title = WorkflowRelayHelper.runtimeStatusTitle(status).ifEmpty { return }
    var pendingConfirm by remember { mutableStateOf<String?>(null) }
    val bgTint = if (status == "user_stopped") colors.inkSecondary.copy(alpha = 0.10f) else colors.warn.copy(alpha = 0.12f)
    Column(
        modifier = Modifier.fillMaxWidth().background(bgTint).padding(horizontal = 14.dp, vertical = 9.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Text(title, color = colors.inkPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        if (thread.runPausedReason.isNotBlank()) {
            Text(thread.runPausedReason, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val primaryLabel = when (status) {
                "stalled" -> "继续推进"
                "awaiting_approval" -> "继续"
                else -> "恢复推进"
            }
            Button(
                onClick = { actions?.sendRuntimeResume(thread.id, "continue") },
                enabled = isConnected && actions != null,
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                modifier = Modifier.height(32.dp)
            ) { Text(primaryLabel, fontSize = 12.sp) }
            if (status == "stalled") {
                OutlinedButton(
                    onClick = { actions?.clearRuntimeStall(thread.id) },
                    enabled = isConnected && actions != null,
                    modifier = Modifier.height(32.dp)
                ) { Text("解除挂起", color = colors.inkPrimary, fontSize = 12.sp) }
            }
            if (status == "awaiting_approval") {
                OutlinedButton(
                    onClick = { pendingConfirm = "skip" },
                    enabled = isConnected && actions != null,
                    modifier = Modifier.height(32.dp)
                ) { Text("跳过", color = colors.inkPrimary, fontSize = 12.sp) }
            }
            if (status == "stalled" || status == "awaiting_approval") {
                OutlinedButton(
                    onClick = { pendingConfirm = "stop" },
                    enabled = isConnected && actions != null,
                    modifier = Modifier.height(32.dp)
                ) { Text("停止", color = colors.danger, fontSize = 12.sp) }
            }
        }
    }
    HairlineDivider()
    pendingConfirm?.let { act ->
        val (confirmTitle, confirmBody) = WorkflowRelayHelper.runtimeConfirmCopy(act)
        AlertDialog(
            onDismissRequest = { pendingConfirm = null },
            title = { Text(confirmTitle) },
            text = { Text(confirmBody) },
            confirmButton = {
                TextButton(onClick = {
                    pendingConfirm = null
                    if (act == "stop") actions?.sendRuntimeStop(thread.id) else actions?.sendRuntimeResume(thread.id, act)
                }) { Text(if (act == "stop") "确认停止" else "确认跳过", color = if (act == "stop") colors.danger else colors.accent, fontWeight = FontWeight.SemiBold) }
            },
            dismissButton = { TextButton(onClick = { pendingConfirm = null }) { Text("取消") } }
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun WorkflowGateActionPanel(
    threadId: String,
    workflow: WorkflowOverview,
    isSharedMember: Boolean,
    isConnected: Boolean
) {
    if (isSharedMember || threadId.isBlank()) return
    val colors = LocalMuseDeskColors.current
    val actions = LocalWorkflowRelayActions.current
    var pendingConfirmAction by remember { mutableStateOf<String?>(null) }
    val allowed = WorkflowRelayHelper.allowedWorkflowActions(workflow.status)
    val isAuto = workflow.gateMode.equals(WorkflowRelayHelper.GATE_MODE_AUTO, ignoreCase = true)

    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text("推进门禁模式", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GateModeChip("节点拍板", !isAuto, isConnected && actions != null, Modifier.weight(1f)) {
                actions?.setWorkflowGateMode(threadId, WorkflowRelayHelper.GATE_MODE_CHECKPOINT)
            }
            GateModeChip("自动推进", isAuto, isConnected && actions != null, Modifier.weight(1f)) {
                actions?.setWorkflowGateMode(threadId, WorkflowRelayHelper.GATE_MODE_AUTO)
            }
        }
        if (allowed.isNotEmpty()) {
            Text("当前可执行操作", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                allowed.forEach { act ->
                    val label = WorkflowRelayHelper.workflowActionLabel(act)
                    val onTrigger: () -> Unit = {
                        if (WorkflowRelayHelper.requiresConfirmation(act)) pendingConfirmAction = act
                        else actions?.sendWorkflowAction(threadId, act)
                    }
                    if (act == "approve" || act == "retry") {
                        Button(onClick = onTrigger, enabled = isConnected && actions != null, colors = ButtonDefaults.buttonColors(containerColor = colors.accent)) {
                            Text(label, fontSize = 12.sp)
                        }
                    } else {
                        OutlinedButton(onClick = onTrigger, enabled = isConnected && actions != null) {
                            Text(label, color = if (act == "cancel") colors.danger else colors.inkPrimary, fontSize = 12.sp)
                        }
                    }
                }
            }
        }
        if (!isConnected) {
            Text("主机离线，恢复连接后可执行门禁切换与流程恢复。", color = colors.warn, fontSize = 11.sp)
        }
    }

    pendingConfirmAction?.let { act ->
        val (title, body) = WorkflowRelayHelper.workflowConfirmCopy(act)
        AlertDialog(
            onDismissRequest = { pendingConfirmAction = null },
            title = { Text(title) },
            text = { Text(body) },
            confirmButton = {
                TextButton(onClick = { pendingConfirmAction = null; actions?.sendWorkflowAction(threadId, act) }) {
                    Text(
                        WorkflowRelayHelper.workflowActionLabel(act),
                        color = if (act == "cancel") colors.danger else colors.accent,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            },
            dismissButton = { TextButton(onClick = { pendingConfirmAction = null }) { Text("取消") } }
        )
    }
}

@Composable
private fun GateModeChip(label: String, selected: Boolean, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) colors.accent.copy(alpha = 0.16f) else colors.bgSurface)
            .clickable(enabled = enabled && !selected, onClick = onClick)
            .padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            label,
            color = if (selected) colors.accent else colors.inkSecondary,
            fontSize = 13.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal
        )
    }
}

@Composable
fun RelayLimitPickerDialog(
    currentLimit: Int,
    isNonOwner: Boolean,
    isConnected: Boolean,
    onSelect: (Int) -> Unit,
    onDismiss: () -> Unit
) {
    if (isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val normalized = WorkflowRelayHelper.normalizeRelayMaxTurns(currentLimit)
    val options = listOf(
        Triple(WorkflowRelayHelper.RELAY_LIMIT_DEFAULT, "15 轮（深度讨论 · 默认）", "每 15 轮自动暂停征求确认"),
        Triple(WorkflowRelayHelper.RELAY_LIMIT_EXTENDED, "30 轮（长程讨论）", "适合多轮深度推演与方案打磨"),
        Triple(WorkflowRelayHelper.RELAY_LIMIT_UNLIMITED, "无限制（不按轮暂停）", "持续接力直至成员主动收口")
    )
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("群聊接力上限") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                options.forEach { (value, title, desc) ->
                    Row(
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable(enabled = isConnected) { onSelect(value) }.padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        RadioButton(selected = normalized == value, onClick = { if (isConnected) onSelect(value) }, enabled = isConnected)
                        Column(modifier = Modifier.weight(1f)) {
                            Text(title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(desc, color = colors.inkSecondary, fontSize = 11.sp)
                        }
                    }
                }
                if (!isConnected) Text("主机离线，恢复连接后可调整上限。", color = colors.warn, fontSize = 11.sp)
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("关闭") } }
    )
}
