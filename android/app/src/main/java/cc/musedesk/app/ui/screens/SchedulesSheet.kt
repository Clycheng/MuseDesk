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
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ScheduleItem
import cc.musedesk.app.core.ScheduleSheetActions
import cc.musedesk.app.core.WsConnState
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
