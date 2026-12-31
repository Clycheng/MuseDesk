package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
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
import cc.musedesk.app.core.TASK_STATUS_OPTIONS
import cc.musedesk.app.core.TaskRunItem
import cc.musedesk.app.core.formatTaskStatusLabel
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceTaskActions
import cc.musedesk.app.state.WorkspaceTaskReducer
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
fun WorkspaceTaskEditorDialog(
    state: MuseDeskUiState,
    initial: TaskRunItem?,
    actions: WorkspaceTaskActions,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val taskState = state.teamCreateState.tasks
    val activeWs = taskState.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(state.selectedWorkspaceId) }
    val scopedThreads = remember(state.threads, activeWs) { WorkspaceTaskReducer.filterThreadsForWorkspace(state, activeWs) }
    val scopedAgents = remember(state.agents, state.threads, state.workspaces, activeWs) { WorkspaceTaskReducer.filterAgentsForWorkspace(state, activeWs) }
    val initialSavedSeq = remember { taskState.lastSavedSeq }

    var title by remember(initial?.id) { mutableStateOf(initial?.title.orEmpty()) }
    var stage by remember(initial?.id) { mutableStateOf(initial?.stage.orEmpty()) }
    var status by remember(initial?.id) { mutableStateOf(initial?.status ?: "queued") }
    var threadId by remember(initial?.id, scopedThreads) {
        mutableStateOf(initial?.threadId?.takeIf { it.isNotBlank() } ?: scopedThreads.firstOrNull()?.id.orEmpty())
    }
    var ownerAgentId by remember(initial?.id) { mutableStateOf(initial?.ownerAgentId.orEmpty()) }
    var summary by remember(initial?.id) { mutableStateOf(initial?.summary.orEmpty()) }

    LaunchedEffect(taskState.lastSavedSeq) {
        if (taskState.lastSavedSeq > initialSavedSeq) onDismiss()
    }

    AlertDialog(
        onDismissRequest = { if (!taskState.saving) onDismiss() },
        containerColor = colors.bgElevated,
        title = {
            Text(if (initial == null) "新建工作区任务" else "编辑任务", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                OutlinedTextField(
                    value = title, onValueChange = { title = it.take(120) }, singleLine = true,
                    label = { Text("任务标题（必填）", fontSize = 12.sp) }, modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = stage, onValueChange = { stage = it.take(60) }, singleLine = true,
                    label = { Text("所处阶段（如 SPEC / DEV / QA）", fontSize = 12.sp) }, modifier = Modifier.fillMaxWidth()
                )
                Text("任务状态", color = colors.inkSecondary, fontSize = 12.sp)
                Row(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    TASK_STATUS_OPTIONS.forEach { st ->
                        val active = status == st
                        Text(
                            formatTaskStatusLabel(st),
                            color = if (active) Color.White else colors.inkPrimary,
                            fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.clip(RoundedCornerShape(8.dp))
                                .background(if (active) colors.accent else colors.bgSecondaryFill)
                                .clickable { status = st }.padding(horizontal = 9.dp, vertical = 5.dp)
                        )
                    }
                }
                Text("关联会话（必填）", color = colors.inkSecondary, fontSize = 12.sp)
                if (scopedThreads.isEmpty() && threadId.isBlank()) {
                    Text("当前空间暂无可用会话，请先创建群聊或员工私聊后再建任务。", color = colors.danger, fontSize = 11.sp)
                } else {
                    Row(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        scopedThreads.take(12).forEach { th ->
                            val active = threadId == th.id
                            Text(
                                th.name.ifBlank { th.id },
                                color = if (active) Color.White else colors.inkPrimary,
                                fontSize = 11.sp,
                                modifier = Modifier.clip(RoundedCornerShape(8.dp))
                                    .background(if (active) colors.accent else colors.bgSecondaryFill)
                                    .clickable { threadId = th.id }.padding(horizontal = 9.dp, vertical = 5.dp)
                            )
                        }
                    }
                }
                if (scopedAgents.isNotEmpty()) {
                    Text("负责 AI 员工（可选）", color = colors.inkSecondary, fontSize = 12.sp)
                    Row(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        val noneActive = ownerAgentId.isBlank()
                        Text(
                            "未指派",
                            color = if (noneActive) Color.White else colors.inkPrimary,
                            fontSize = 11.sp,
                            modifier = Modifier.clip(RoundedCornerShape(8.dp))
                                .background(if (noneActive) colors.accent else colors.bgSecondaryFill)
                                .clickable { ownerAgentId = "" }.padding(horizontal = 9.dp, vertical = 5.dp)
                        )
                        scopedAgents.take(12).forEach { ag ->
                            val active = ownerAgentId == ag.id
                            Text(
                                ag.name,
                                color = if (active) Color.White else colors.inkPrimary,
                                fontSize = 11.sp,
                                modifier = Modifier.clip(RoundedCornerShape(8.dp))
                                    .background(if (active) colors.accent else colors.bgSecondaryFill)
                                    .clickable { ownerAgentId = ag.id }.padding(horizontal = 9.dp, vertical = 5.dp)
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = summary, onValueChange = { summary = it.take(600) }, minLines = 2, maxLines = 4,
                    label = { Text("任务摘要 / 进展备注", fontSize = 12.sp) }, modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { actions.upsertTask(initial?.id.orEmpty(), threadId, title, stage, ownerAgentId, status, summary, initial) },
                enabled = !taskState.saving && title.trim().isNotEmpty() && threadId.trim().isNotEmpty()
            ) {
                Text(if (taskState.saving) "保存中…" else "保存", color = colors.accent, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !taskState.saving) {
                Text("取消", color = colors.inkSecondary)
            }
        }
    )
}
