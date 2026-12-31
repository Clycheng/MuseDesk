package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.TASK_STATUS_OPTIONS
import cc.musedesk.app.core.TaskRunItem
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatTaskStatusLabel
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceTaskActions
import cc.musedesk.app.state.WorkspaceTaskReducer
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

private val TASK_FILTER_OPTIONS = listOf("") + TASK_STATUS_OPTIONS

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceTaskBoardSheet(
    state: MuseDeskUiState,
    actions: WorkspaceTaskActions,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val taskState = state.teamCreateState.tasks
    val isConnected = state.wsState == WsConnState.CONNECTED
    var showCreateDialog by remember { mutableStateOf(false) }
    var editingTask by remember { mutableStateOf<TaskRunItem?>(null) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.88f).padding(horizontal = 16.dp).padding(bottom = 20.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                val activeWs = taskState.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(state.selectedWorkspaceId) }
                Column(modifier = Modifier.weight(1f)) {
                    Text("工作区任务看板", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text("空间：${state.workspaceName(activeWs)} · 仅宿主机主人可用", color = colors.inkSecondary, fontSize = 12.sp)
                }
                Text(
                    "+ 新建",
                    color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent)
                        .clickable(enabled = isConnected && !taskState.saving) { showCreateDialog = true }
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                )
                IconButton(onClick = { actions.refresh() }, enabled = isConnected && !taskState.loading) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "刷新任务", tint = colors.inkSecondary, modifier = Modifier.size(20.dp))
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                TASK_FILTER_OPTIONS.forEach { st ->
                    val selected = taskState.statusFilter == st
                    Text(
                        formatTaskStatusLabel(st),
                        color = if (selected) Color.White else colors.inkSecondary,
                        fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clip(RoundedCornerShape(8.dp))
                            .background(if (selected) colors.accent else colors.bgSecondaryFill)
                            .clickable(enabled = isConnected && !taskState.loading) { actions.changeStatusFilter(st) }
                            .padding(horizontal = 10.dp, vertical = 5.dp)
                    )
                }
            }

            if (taskState.error.isNotBlank()) {
                Text(
                    taskState.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp).clip(RoundedCornerShape(8.dp))
                        .background(colors.danger.copy(alpha = 0.12f)).padding(8.dp)
                )
            }
            HairlineDivider()

            when {
                taskState.loading && taskState.tasks.isEmpty() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
                }
                taskState.tasks.isEmpty() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("当前筛选下暂无工作区任务", color = colors.inkSecondary, fontSize = 13.sp)
                        TextButton(onClick = { showCreateDialog = true }, enabled = isConnected) {
                            Text("新建第一条任务", color = colors.accent, fontSize = 13.sp)
                        }
                    }
                }
                else -> LazyColumn(
                    modifier = Modifier.fillMaxSize().padding(top = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(taskState.tasks, key = { it.id }) { task ->
                        TaskRunCard(
                            state = state,
                            task = task,
                            enabled = isConnected && !taskState.saving,
                            onEdit = { editingTask = task },
                            onQuickStatus = { nextStatus ->
                                actions.upsertTask(task.id, task.threadId, task.title, task.stage, task.ownerAgentId, nextStatus, task.summary, task)
                            }
                        )
                    }
                    item { Spacer(Modifier.height(12.dp)) }
                }
            }
        }
    }

    if (showCreateDialog) {
        WorkspaceTaskEditorDialog(state = state, initial = null, actions = actions, onDismiss = { showCreateDialog = false })
    }
    val editTarget = editingTask
    if (editTarget != null) {
        WorkspaceTaskEditorDialog(state = state, initial = editTarget, actions = actions, onDismiss = { editingTask = null })
    }
}

@Composable
private fun TaskRunCard(
    state: MuseDeskUiState,
    task: TaskRunItem,
    enabled: Boolean,
    onEdit: () -> Unit,
    onQuickStatus: (String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val statusColor = when (task.status) {
        "done" -> colors.success
        "blocked" -> colors.danger
        "running", "review" -> colors.accent
        else -> colors.inkSecondary
    }
    val ownerName = state.agents.firstOrNull { it.id == task.ownerAgentId }?.name ?: task.ownerAgentId
    val threadName = state.threads.firstOrNull { it.id == task.threadId }?.name ?: task.threadId
    val quickNext = when (task.status) {
        "queued" -> "running" to "开始"
        "running" -> "review" to "送审"
        "review" -> "done" to "完成"
        "blocked" -> if (task.isCircuitBroken) "done" to "标记完成" else "running" to "恢复"
        else -> null
    }
    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas)
            .clickable(onClick = onEdit).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(task.title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(6.dp))
            Text(
                formatTaskStatusLabel(task.status), color = statusColor, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(statusColor.copy(alpha = 0.14f)).padding(horizontal = 7.dp, vertical = 2.dp)
            )
        }
        val meta = listOfNotNull(
            task.stage.takeIf { it.isNotBlank() }?.let { "阶段：$it" },
            ownerName.takeIf { it.isNotBlank() }?.let { "负责：$it" },
            threadName.takeIf { it.isNotBlank() }?.let { "会话：$it" }
        ).joinToString(" · ")
        if (meta.isNotBlank()) {
            Text(meta, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (task.summary.isNotBlank()) {
            Text(task.summary, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (task.qaBounces > 0) {
                val badgeColor = if (task.isCircuitBroken) colors.danger else colors.warn
                Text(
                    if (task.isCircuitBroken) "熔断 ${task.qaBounces}/${task.maxBounces}" else "打回 ${task.qaBounces}/${task.maxBounces}",
                    color = badgeColor, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(badgeColor.copy(alpha = 0.14f)).padding(horizontal = 6.dp, vertical = 2.dp)
                )
            }
            Spacer(Modifier.weight(1f))
            if (quickNext != null) {
                Text(
                    quickNext.second, color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable(enabled = enabled) { onQuickStatus(quickNext.first) }.padding(horizontal = 8.dp, vertical = 4.dp)
                )
            }
            Text("编辑", color = colors.inkSecondary, fontSize = 12.sp, modifier = Modifier.clickable(enabled = enabled, onClick = onEdit).padding(horizontal = 6.dp, vertical = 4.dp))
        }
    }
}
