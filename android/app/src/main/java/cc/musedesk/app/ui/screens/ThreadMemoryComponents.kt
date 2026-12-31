package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Archive
import androidx.compose.material.icons.rounded.Bolt
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.LockOpen
import androidx.compose.material.icons.rounded.Unarchive
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ThreadMemoryHealth
import cc.musedesk.app.core.ThreadMemoryItem
import cc.musedesk.app.core.ThreadMemoryParser
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal enum class MemoryHealthLevel { NORMAL, SOFT_WARN, HARD_CRITICAL }

internal fun classifyMemoryHealthLevel(usedPercent: Int, softThreshold: Int, hardThreshold: Int): MemoryHealthLevel {
    val pct = usedPercent.coerceIn(0, 100)
    return when {
        pct >= hardThreshold -> MemoryHealthLevel.HARD_CRITICAL
        pct >= softThreshold -> MemoryHealthLevel.SOFT_WARN
        else -> MemoryHealthLevel.NORMAL
    }
}

internal fun partitionAndSortThreadMemories(items: List<ThreadMemoryItem>): Pair<List<ThreadMemoryItem>, List<ThreadMemoryItem>> {
    val active = items.filter { it.status != "archived" }.sortedByDescending { it.locked }
    val archived = items.filter { it.status == "archived" }
    return active to archived
}

internal fun shouldAutoLockQuickSlot(slot: String): Boolean = slot == "constraint"

@Composable
internal fun MemoryHealthCard(
    health: ThreadMemoryHealth, handoffLoading: Boolean, isConnected: Boolean,
    onHandoff: () -> Unit, onToggleAutoHandoff: (Boolean) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val pct = health.usedPercent.coerceIn(0, 100)
    val barColor = when (classifyMemoryHealthLevel(pct, health.softThreshold, health.hardThreshold)) {
        MemoryHealthLevel.HARD_CRITICAL -> Color(0xFFFF3B30)
        MemoryHealthLevel.SOFT_WARN -> Color(0xFFFF9500)
        MemoryHealthLevel.NORMAL -> Color(0xFF34C759)
    }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.bgSecondaryFill).padding(12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("对话容量 · 第 ${health.epochNum} 轮", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.weight(1f))
            Text(
                "${if (health.estimated) "~" else ""}$pct% (${ThreadMemoryParser.formatTokens(health.contextTokens)}/${ThreadMemoryParser.formatTokens(health.contextWindow)})",
                color = barColor, fontSize = 12.sp, fontWeight = FontWeight.SemiBold
            )
        }
        Spacer(Modifier.height(6.dp))
        LinearProgressIndicator(
            progress = { pct / 100f }, color = barColor, trackColor = colors.bgCanvas,
            modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(4.dp))
        )
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Button(
                onClick = onHandoff, enabled = isConnected && !handoffLoading,
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
            ) {
                if (handoffLoading) {
                    CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = Color.White)
                    Spacer(Modifier.width(6.dp))
                    Text("整理中…", color = Color.White, fontSize = 12.sp)
                } else {
                    Icon(Icons.Rounded.Bolt, contentDescription = null, tint = Color.White, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("保留重点，新开一轮", color = Color.White, fontSize = 12.sp)
                }
            }
            Spacer(Modifier.weight(1f))
            Text("满${health.hardThreshold}%自动", color = colors.inkSecondary, fontSize = 11.sp)
            Spacer(Modifier.width(4.dp))
            Switch(checked = health.autoHandoff, onCheckedChange = onToggleAutoHandoff, enabled = isConnected)
        }
    }
}

@Composable
internal fun MemoryTabChip(label: String, selected: Boolean, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Text(
        label, color = if (selected) Color.White else colors.inkSecondary,
        fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
        modifier = Modifier.clip(RoundedCornerShape(14.dp))
            .background(if (selected) colors.accent else colors.bgSecondaryFill)
            .clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 6.dp)
    )
}

@Composable
internal fun MemoryItemRow(
    item: ThreadMemoryItem, isConnected: Boolean,
    onToggleLock: () -> Unit, onToggleArchive: () -> Unit, onDelete: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val archived = item.status == "archived"
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgSecondaryFill).padding(10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("${ThreadMemoryParser.slotEmoji(item.slot)} ${ThreadMemoryParser.slotLabel(item.slot)}", color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
            if (item.locked) {
                Spacer(Modifier.width(6.dp))
                Text("已锁定", color = Color(0xFFFF3B30), fontSize = 11.sp, fontWeight = FontWeight.Medium)
            }
            Spacer(Modifier.weight(1f))
            IconButton(onClick = onToggleLock, enabled = isConnected, modifier = Modifier.size(30.dp)) {
                Icon(if (item.locked) Icons.Rounded.Lock else Icons.Rounded.LockOpen, contentDescription = if (item.locked) "取消锁定" else "锁定记忆", tint = if (item.locked) Color(0xFFFF3B30) else colors.inkSecondary, modifier = Modifier.size(16.dp))
            }
            IconButton(onClick = onToggleArchive, enabled = isConnected, modifier = Modifier.size(30.dp)) {
                Icon(if (archived) Icons.Rounded.Unarchive else Icons.Rounded.Archive, contentDescription = if (archived) "恢复生效" else "归档记忆", tint = colors.inkSecondary, modifier = Modifier.size(16.dp))
            }
            IconButton(onClick = onDelete, enabled = isConnected, modifier = Modifier.size(30.dp)) {
                Icon(Icons.Rounded.DeleteOutline, contentDescription = "删除记忆", tint = colors.inkSecondary, modifier = Modifier.size(16.dp))
            }
        }
        Spacer(Modifier.height(4.dp))
        Text(item.content, color = colors.inkPrimary, fontSize = 13.sp, lineHeight = 19.sp)
    }
}
