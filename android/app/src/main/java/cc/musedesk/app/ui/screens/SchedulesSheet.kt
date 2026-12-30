package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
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
import cc.musedesk.app.core.ScheduleItem
import cc.musedesk.app.core.ScheduleSheetActions
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatScheduleCountdown
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SchedulesSheet(
    state: MuseDeskUiState,
    actions: ScheduleSheetActions,
    onDismiss: () -> Unit
) {
    if (state.isSharedMember) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    LaunchedEffect(Unit) { actions.onRefresh() }

    val items = remember(state.schedules, state.threads, state.selectedWorkspaceId) { state.scopedSchedules() }
    val threadNames = remember(state.threads) { state.threads.associate { it.id to it.name } }
    val isConnected = state.wsState == WsConnState.CONNECTED
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var showCreateEditor by remember { mutableStateOf(false) }
    var editingItem by remember { mutableStateOf<ScheduleItem?>(null) }
    var deletingItem by remember { mutableStateOf<ScheduleItem?>(null) }
    LaunchedEffect(Unit) { while (true) { delay(30_000L); nowMs = System.currentTimeMillis() } }

    ModalBottomSheet(
        onDismissRequest = onDismiss, sheetState = sheetState,
        containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.84f).padding(horizontal = 16.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.Schedule, contentDescription = null, tint = colors.accent, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Text("定时任务", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.width(8.dp))
                Text(
                    state.workspaceName(state.selectedWorkspaceId), color = colors.accent,
                    fontSize = 12.sp, fontWeight = FontWeight.Medium,
                    modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent.copy(alpha = 0.12f))
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                )
                Spacer(Modifier.weight(1f))
                TextButton(
                    onClick = { editingItem = null; showCreateEditor = true },
                    enabled = isConnected
                ) {
                    Icon(Icons.Rounded.Add, contentDescription = null, tint = colors.accent, modifier = Modifier.size(16.dp))
                    Text("新建", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
                if (state.schedulesLoading) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = colors.accent)
                } else {
                    IconButton(onClick = actions.onRefresh) {
                        Icon(Icons.Rounded.Refresh, contentDescription = "刷新定时任务", tint = colors.inkPrimary)
                    }
                }
            }
            Spacer(Modifier.height(8.dp))

            if (state.schedulesLoading && items.isEmpty()) {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) {
                    Text("正在加载定时任务…", color = colors.inkSecondary, fontSize = 14.sp)
                }
            } else if (items.isEmpty()) {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("当前空间暂无定时任务", color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                        Spacer(Modifier.height(6.dp))
                        Text("点击右上角「新建」即可在手机端创建周期任务", color = colors.inkSecondary, fontSize = 13.sp)
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 28.dp)
                ) {
                    items(items, key = { it.id }) { job ->
                        ScheduleCard(
                            item = job,
                            targetName = threadNames[job.threadId] ?: job.threadId.ifBlank { "未绑定会话" },
                            nowMs = nowMs,
                            isPending = state.pendingScheduleIds.contains(job.id),
                            canRun = isConnected && SearchAndSchedulesHelper.canRunScheduleNow(job, state.pendingScheduleIds),
                            isConnected = isConnected,
                            onToggle = { enabled -> actions.onToggle(job.id, enabled) },
                            onRunNow = { actions.onRunNow(job.id) },
                            onEdit = { showCreateEditor = false; editingItem = job },
                            onDelete = { deletingItem = job }
                        )
                    }
                }
            }
        }
    }

    if ((showCreateEditor || editingItem != null) && !state.isSharedMember) {
        ScheduleEditorSheet(
            state = state,
            initialItem = editingItem,
            onSave = actions.onUpsert,
            onClearError = actions.onClearSaveError,
            onDismiss = { showCreateEditor = false; editingItem = null }
        )
    }

    deletingItem?.let { target ->
        AlertDialog(
            onDismissRequest = { deletingItem = null },
            title = { Text("确认删除定时任务") },
            text = { Text("删除「${target.name}」后将停止后续自动触发，此操作不可撤销。") },
            confirmButton = {
                TextButton(onClick = { actions.onDelete(target.id); deletingItem = null }) {
                    Text("确认删除", color = colors.danger, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { deletingItem = null }) { Text("取消") }
            }
        )
    }
}

@Composable
private fun ScheduleCard(
    item: ScheduleItem,
    targetName: String,
    nowMs: Long,
    isPending: Boolean,
    canRun: Boolean,
    isConnected: Boolean,
    onToggle: (Boolean) -> Unit,
    onRunNow: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val isRunning = item.lastStatus.equals("running", ignoreCase = true) || isPending
    val (statusLabel, statusColor) = when (item.lastStatus.lowercase()) {
        "running" -> "运行中" to colors.accent
        "ok" -> "成功" to colors.success
        "error" -> "异常" to colors.danger
        "skipped" -> "已跳过" to colors.inkSecondary
        else -> "未运行" to colors.inkSecondary
    }
    val ruleLabel = if (item.kind == "once") "单次执行" else item.cronExpr.ifBlank { "周期执行" }
    val countdown = formatScheduleCountdown(item.nextRunMs, nowMs, item.enabled)

    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.bgCanvas).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Text(item.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("目标：$targetName", color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Switch(checked = item.enabled, enabled = isConnected && !isPending, onCheckedChange = onToggle)
        }
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TagPill(ruleLabel, colors.inkPrimary, colors.bgSecondaryFill)
            TagPill(countdown, colors.accent, colors.accent.copy(alpha = 0.12f))
            TagPill(statusLabel, statusColor, statusColor.copy(alpha = 0.14f))
        }
        if (item.lastSummary.isNotBlank()) {
            Text(item.lastSummary, color = colors.inkSecondary, fontSize = 12.sp, lineHeight = 17.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text(
                if (item.runCount > 0) "累计运行 ${item.runCount} 次" else "尚未触发过执行",
                color = colors.inkTertiary, fontSize = 12.sp
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                IconButton(onClick = onEdit, enabled = isConnected && !isPending, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Rounded.Edit, contentDescription = "编辑定时任务", tint = colors.inkSecondary, modifier = Modifier.size(17.dp))
                }
                IconButton(onClick = onDelete, enabled = isConnected && !isPending, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Rounded.DeleteOutline, contentDescription = "删除定时任务", tint = colors.danger, modifier = Modifier.size(17.dp))
                }
                Button(
                    onClick = onRunNow, enabled = canRun, shape = RoundedCornerShape(10.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accent, contentColor = Color.White,
                        disabledContainerColor = colors.bgSecondaryFill, disabledContentColor = colors.inkSecondary
                    ),
                    modifier = Modifier.height(34.dp)
                ) {
                    Icon(Icons.Rounded.PlayArrow, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(3.dp))
                    Text(if (isRunning) "运行中…" else "试跑", fontSize = 13.sp, fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}

@Composable
private fun TagPill(text: String, fg: Color, bg: Color) {
    Text(
        text = text, color = fg, fontSize = 11.sp, fontWeight = FontWeight.Medium,
        maxLines = 1, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(bg).padding(horizontal = 7.dp, vertical = 2.dp)
    )
}
