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
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ScheduleItem
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatScheduleCountdown
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SchedulesSheet(
    state: MuseDeskUiState,
    onRefresh: () -> Unit,
    onToggle: (String, Boolean) -> Unit,
    onRunNow: (String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedMember) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    LaunchedEffect(Unit) { onRefresh() }

    val items = remember(state.schedules, state.threads, state.selectedWorkspaceId) {
        state.scopedSchedules()
    }
    val threadNames = remember(state.threads) { state.threads.associate { it.id to it.name } }
    val isConnected = state.wsState == WsConnState.CONNECTED
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(30_000L); nowMs = System.currentTimeMillis() } }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.84f)
                .padding(horizontal = 16.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Rounded.Schedule, contentDescription = null, tint = colors.accent, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Text("定时任务", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.width(8.dp))
                Text(
                    text = state.workspaceName(state.selectedWorkspaceId),
                    color = colors.accent,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.accent.copy(alpha = 0.12f))
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                )
                Spacer(Modifier.weight(1f))
                if (state.schedulesLoading) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = colors.accent)
                } else {
                    IconButton(onClick = onRefresh) {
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
                        Text("可在桌面端或让平台秘书创建周期/单次任务", color = colors.inkSecondary, fontSize = 13.sp)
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
                            onToggle = { enabled -> onToggle(job.id, enabled) },
                            onRunNow = { onRunNow(job.id) }
                        )
                    }
                }
            }
        }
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
    onRunNow: () -> Unit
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
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.bgCanvas)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Text(item.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("目标：$targetName", color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Switch(
                checked = item.enabled,
                enabled = isConnected && !isPending,
                onCheckedChange = onToggle
            )
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            TagPill(text = ruleLabel, fg = colors.inkPrimary, bg = colors.bgSecondaryFill)
            TagPill(text = countdown, fg = colors.accent, bg = colors.accent.copy(alpha = 0.12f))
            TagPill(text = statusLabel, fg = statusColor, bg = statusColor.copy(alpha = 0.14f))
        }
        if (item.lastSummary.isNotBlank()) {
            Text(
                text = item.lastSummary,
                color = colors.inkSecondary,
                fontSize = 12.sp,
                lineHeight = 17.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = if (item.runCount > 0) "累计运行 ${item.runCount} 次" else "尚未触发过执行",
                color = colors.inkTertiary,
                fontSize = 12.sp
            )
            Button(
                onClick = onRunNow,
                enabled = canRun,
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = colors.accent,
                    contentColor = Color.White,
                    disabledContainerColor = colors.bgSecondaryFill,
                    disabledContentColor = colors.inkSecondary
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

@Composable
private fun TagPill(text: String, fg: Color, bg: Color) {
    Text(
        text = text,
        color = fg,
        fontSize = 11.sp,
        fontWeight = FontWeight.Medium,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(bg)
            .padding(horizontal = 7.dp, vertical = 2.dp)
    )
}
