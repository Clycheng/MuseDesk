package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WorkflowOverview
import cc.musedesk.app.state.WorkflowRelayHelper
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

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
        Text(label, color = if (selected) colors.accent else colors.inkSecondary, fontSize = 13.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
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
