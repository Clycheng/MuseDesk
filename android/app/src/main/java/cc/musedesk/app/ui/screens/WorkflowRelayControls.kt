package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.RelayCheckpointSummary
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.state.WorkflowRelayActions
import cc.musedesk.app.state.WorkflowRelayHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

val LocalWorkflowRelayActions = staticCompositionLocalOf<WorkflowRelayActions?> { null }

internal fun resolveRelayContinueBonus(cp: RelayCheckpointSummary?): Int =
    cp?.nextContinueBonus?.coerceAtLeast(1) ?: 10

internal fun formatRelayCheckpointProgress(cp: RelayCheckpointSummary?): String =
    if (cp != null && cp.roundLimit > 0) "已讨论 ${cp.executedTurns}/${cp.roundLimit} 轮，已暂停等待确认"
    else "群聊接力已达本轮上限，等待你确认是否继续"

internal fun resolveRuntimePrimaryActionLabel(status: String): String = when (status.trim().lowercase()) {
    "stalled" -> "继续推进"
    "awaiting_approval" -> "继续"
    else -> "恢复推进"
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RelayCheckpointBanner(thread: ThreadSummary, isNonOwner: Boolean, isConnected: Boolean) {
    if (isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val actions = LocalWorkflowRelayActions.current
    if (thread.type == "group" && thread.workflow == null && thread.relayCheckpointPaused) {
        val cp = thread.relayCheckpoint
        val bonus = resolveRelayContinueBonus(cp)
        val pendingText = cp?.pendingAgentNames?.takeIf { it.isNotEmpty() }?.joinToString("、")
        Column(
            modifier = Modifier.fillMaxWidth().background(colors.warn.copy(alpha = 0.12f)).padding(horizontal = 14.dp, vertical = 9.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(formatRelayCheckpointProgress(cp), color = colors.inkPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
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
    if (WorkflowRelayHelper.isRecoverableRunStatus(thread.runStatus)) {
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
            Button(
                onClick = { actions?.sendRuntimeResume(thread.id, "continue") },
                enabled = isConnected && actions != null,
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                modifier = Modifier.height(32.dp)
            ) { Text(resolveRuntimePrimaryActionLabel(status), fontSize = 12.sp) }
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
