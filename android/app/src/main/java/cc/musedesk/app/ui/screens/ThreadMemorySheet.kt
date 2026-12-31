package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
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

    val (activeItems, archivedItems) = remember(allItems) { partitionAndSortThreadMemories(allItems) }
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
                            if (clean.isNotEmpty()) { onAdd(quickSlot, clean, shouldAutoLockQuickSlot(quickSlot)); draft = "" }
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
