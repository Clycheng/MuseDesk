package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.EVAL_MAX_PREFERRED_AGENTS
import cc.musedesk.app.core.EVAL_MAX_TOPIC_CHARS
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.EvalCenterActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceTaskReducer
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
fun EvalStartDialog(
    state: MuseDeskUiState,
    actions: EvalCenterActions,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val es = state.teamCreateState.evals
    val isConnected = state.wsState == WsConnState.CONNECTED
    val activeWs = es.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(state.selectedWorkspaceId) }
    val scopedAgents = remember(state.agents, state.threads, state.workspaces, activeWs) {
        WorkspaceTaskReducer.filterAgentsForWorkspace(state, activeWs)
    }
    val initialSeq = remember { es.lastStartedSeq }
    var topic by remember { mutableStateOf("") }
    var selectedAgentIds by remember { mutableStateOf<List<String>>(emptyList()) }

    LaunchedEffect(es.lastStartedSeq) {
        if (es.lastStartedSeq > initialSeq) onDismiss()
    }

    AlertDialog(
        onDismissRequest = { if (!es.starting) onDismiss() },
        containerColor = colors.bgElevated,
        title = { Text("发起多员工盲评", color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("当前隔离空间：${state.workspaceName(activeWs)} · 受理后后台自动执行 1–2 轮评审", color = colors.inkSecondary, fontSize = 11.sp)
                OutlinedTextField(
                    value = topic,
                    onValueChange = { topic = it.take(EVAL_MAX_TOPIC_CHARS) },
                    minLines = 2,
                    maxLines = 4,
                    label = { Text("评估议题 *（如：是否采用新定价策略）", fontSize = 11.sp) },
                    modifier = Modifier.fillMaxWidth()
                )
                Text(
                    "指定参评员工（可选，最多 $EVAL_MAX_PREFERRED_AGENTS 位；留空则系统自动匹配）",
                    color = colors.inkSecondary, fontSize = 11.sp
                )
                if (scopedAgents.isEmpty()) {
                    Text("当前空间暂无常驻员工，系统将自动启用冷启动评审视角", color = colors.inkTertiary, fontSize = 11.sp)
                } else {
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        scopedAgents.forEach { ag ->
                            val picked = ag.id in selectedAgentIds
                            val canToggle = picked || selectedAgentIds.size < EVAL_MAX_PREFERRED_AGENTS
                            Text(
                                ag.name.ifBlank { ag.id },
                                color = if (picked) Color.White else colors.inkPrimary,
                                fontSize = 11.sp,
                                fontWeight = if (picked) FontWeight.SemiBold else FontWeight.Normal,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (picked) colors.accent else colors.bgSecondaryFill)
                                    .clickable(enabled = !es.starting && canToggle) {
                                        selectedAgentIds = if (picked) selectedAgentIds - ag.id else selectedAgentIds + ag.id
                                    }
                                    .padding(horizontal = 9.dp, vertical = 5.dp)
                            )
                        }
                    }
                }
                if (es.error.isNotBlank()) {
                    Text(es.error, color = colors.danger, fontSize = 12.sp)
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { actions.startEval(topic, selectedAgentIds) },
                enabled = isConnected && !es.starting && topic.trim().isNotEmpty(),
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                modifier = Modifier.height(38.dp)
            ) {
                Text(if (es.starting) "受理中…" else "发起评估", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !es.starting) {
                Text("取消", color = colors.inkSecondary, fontSize = 13.sp)
            }
        }
    )
}
