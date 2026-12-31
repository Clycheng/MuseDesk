package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ScheduleItem
import cc.musedesk.app.core.formatScheduleCountdown
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun resolveScheduleStatusLabel(lastStatus: String): String = when (lastStatus.lowercase()) {
    "running" -> "运行中"
    "ok" -> "成功"
    "error" -> "异常"
    "skipped" -> "已跳过"
    else -> "未运行"
}

internal fun formatScheduleRuleLabel(kind: String, cronExpr: String): String =
    if (kind == "once") "单次执行" else cronExpr.ifBlank { "周期执行" }

internal fun isScheduleRowRunning(lastStatus: String, isPending: Boolean): Boolean =
    lastStatus.equals("running", ignoreCase = true) || isPending

@Composable
internal fun ScheduleCard(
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
    val isRunning = isScheduleRowRunning(item.lastStatus, isPending)
    val statusLabel = resolveScheduleStatusLabel(item.lastStatus)
    val statusColor = when (item.lastStatus.lowercase()) {
        "running" -> colors.accent
        "ok" -> colors.success
        "error" -> colors.danger
        else -> colors.inkSecondary
    }
    val ruleLabel = formatScheduleRuleLabel(item.kind, item.cronExpr)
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
