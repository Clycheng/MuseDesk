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
import androidx.compose.material.icons.rounded.Archive
import androidx.compose.material.icons.rounded.Bolt
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.LockOpen
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Unarchive
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import cc.musedesk.app.core.ThreadMemoryHealth
import cc.musedesk.app.core.ThreadMemoryItem
import cc.musedesk.app.core.ThreadMemoryParser
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThreadMemorySheet(
    state: MuseDeskUiState,
    threadId: String,
    threadName: String,
    onRefresh: () -> Unit,
    onAdd: (slot: String, content: String, locked: Boolean) -> Unit,
    onToggleLock: (id: String, locked: Boolean) -> Unit,
    onSetStatus: (id: String, status: String) -> Unit,
    onDelete: (id: String) -> Unit,
    onHandoff: () -> Unit,
    onToggleAutoHandoff: (Boolean) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedMember) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    LaunchedEffect(threadId) { onRefresh() }

    val memState = state.threadMemory
    val snapshot = memState.byThreadId[threadId]
    val health = snapshot?.health ?: ThreadMemoryHealth(threadId = threadId)
    val allItems = snapshot?.items.orEmpty()
    val isConnected = state.wsState == WsConnState.CONNECTED

    var quickSlot by remember(threadId) { mutableStateOf("constraint") }
    var draft by remember(threadId) { mutableStateOf("") }
    var showArchived by remember(threadId) { mutableStateOf(false) }

    val activeItems = remember(allItems) { allItems.filter { it.status != "archived" }.sortedByDescending { it.locked } }
    val archivedItems = remember(allItems) { allItems.filter { it.status == "archived" } }
    val visibleItems = if (showArchived) archivedItems else activeItems

    ModalBottomSheet(
        onDismissRequest = onDismiss, sheetState = sheetState,
        containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.86f).padding(horizontal = 16.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.Psychology, contentDescription = null, tint = colors.accent, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text("对话记忆", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                    Text(threadName, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (memState.loading) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = colors.accent)
                } else {
                    IconButton(onClick = onRefresh, enabled = isConnected) {
                        Icon(Icons.Rounded.Refresh, contentDescription = "刷新对话记忆", tint = colors.inkPrimary)
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            MemoryHealthCard(health, memState.handoffLoading, isConnected, onHandoff, onToggleAutoHandoff)
            Spacer(Modifier.height(10.dp))
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.bgSecondaryFill).padding(10.dp)) {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    ThreadMemoryParser.QUICK_SLOTS.forEach { (slot, label) ->
                        val selected = quickSlot == slot
                        Text(
                            "${ThreadMemoryParser.slotEmoji(slot)} $label",
                            color = if (selected) Color.White else colors.inkSecondary,
                            fontSize = 12.sp, fontWeight = FontWeight.Medium,
                            modifier = Modifier.clip(RoundedCornerShape(16.dp))
                                .background(if (selected) colors.accent else colors.bgCanvas)
                                .clickable { quickSlot = slot }.padding(horizontal = 10.dp, vertical = 5.dp)
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = draft, onValueChange = { draft = it }, singleLine = true, enabled = isConnected,
                        placeholder = { Text("输入要记住的规矩、方案或进度…", fontSize = 13.sp) }, modifier = Modifier.weight(1f)
                    )
                    Button(
                        onClick = {
                            val clean = draft.trim()
                            if (clean.isNotEmpty()) { onAdd(quickSlot, clean, quickSlot == "constraint"); draft = "" }
                        },
                        enabled = isConnected && draft.trim().isNotEmpty(),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
                    ) { Text("添加", color = Color.White, fontSize = 13.sp) }
                }
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                MemoryTabChip("生效中 (${activeItems.size})", !showArchived) { showArchived = false }
                MemoryTabChip("已归档 (${archivedItems.size})", showArchived) { showArchived = true }
            }
            Spacer(Modifier.height(8.dp))
            if (visibleItems.isEmpty()) {
                Box(Modifier.fillMaxWidth().padding(vertical = 28.dp), contentAlignment = Alignment.Center) {
                    Text(
                        if (showArchived) "暂无已归档记忆" else "当前对话还没有记忆条目，可在上方快捷添加",
                        color = colors.inkSecondary, fontSize = 13.sp
                    )
                }
            } else {
                LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(visibleItems, key = { it.id }) { item ->
                        MemoryItemRow(
                            item = item, isConnected = isConnected,
                            onToggleLock = { onToggleLock(item.id, !item.locked) },
                            onToggleArchive = { onSetStatus(item.id, if (item.status == "archived") "active" else "archived") },
                            onDelete = { onDelete(item.id) }
                        )
                    }
                    item { Spacer(Modifier.height(20.dp)) }
                }
            }
        }
    }
}

@Composable
private fun MemoryHealthCard(
    health: ThreadMemoryHealth, handoffLoading: Boolean, isConnected: Boolean,
    onHandoff: () -> Unit, onToggleAutoHandoff: (Boolean) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val pct = health.usedPercent.coerceIn(0, 100)
    val barColor = when {
        pct >= health.hardThreshold -> Color(0xFFFF3B30)
        pct >= health.softThreshold -> Color(0xFFFF9500)
        else -> Color(0xFF34C759)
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
private fun MemoryTabChip(label: String, selected: Boolean, onClick: () -> Unit) {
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
private fun MemoryItemRow(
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
