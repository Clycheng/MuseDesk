package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import cc.musedesk.app.core.MAX_WORKSPACE_ACTIVE_RULES
import cc.musedesk.app.core.MAX_WORKSPACE_RULE_RUNES
import cc.musedesk.app.core.WorkspaceRuleItem
import cc.musedesk.app.core.WorkspaceRulesSheetActions
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.countUnicodeRunes
import cc.musedesk.app.core.effectiveRulesWorkspaceId
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceRulesSheet(
    state: MuseDeskUiState,
    actions: WorkspaceRulesSheetActions,
    onDismiss: () -> Unit
) {
    if (state.isSharedMember) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val rulesState = state.rulesState
    val targetWsId = effectiveRulesWorkspaceId(state.selectedWorkspaceId)
    val targetWsName = state.workspaceName(targetWsId)
    val isConnected = state.wsState == WsConnState.CONNECTED

    var draftText by remember(targetWsId) { mutableStateOf("") }
    var editingRuleId by remember(targetWsId) { mutableStateOf("") }
    var activeTab by remember { mutableStateOf(true) }
    var deleteTarget by remember { mutableStateOf<WorkspaceRuleItem?>(null) }
    val seenSaveNonce = remember(targetWsId) { mutableIntStateOf(rulesState.saveSuccessNonce) }

    LaunchedEffect(targetWsId) { actions.onLoad(targetWsId) }
    LaunchedEffect(rulesState.saveSuccessNonce) {
        if (rulesState.saveSuccessNonce > seenSaveNonce.intValue) {
            seenSaveNonce.intValue = rulesState.saveSuccessNonce
            draftText = ""
            editingRuleId = ""
        }
    }
    DisposableEffect(Unit) { onDispose { actions.onClose() } }

    val runeCount = countUnicodeRunes(draftText.trim())
    val overLimit = runeCount > MAX_WORKSPACE_RULE_RUNES
    val activeItems = remember(rulesState.items) { rulesState.items.filter { it.isActive } }
    val archivedItems = remember(rulesState.items) { rulesState.items.filter { !it.isActive } }
    val shownItems = if (activeTab) activeItems else archivedItems

    ModalBottomSheet(
        onDismissRequest = { if (!rulesState.saving) { actions.onClose(); onDismiss() } },
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().fillMaxHeight(0.88f).padding(horizontal = 16.dp).padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("空间永久规矩", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.width(8.dp))
                        Text(
                            targetWsName, color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.Medium,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 7.dp, vertical = 2.dp)
                        )
                    }
                    Text("生效规矩自动注入本空间全体 AI 员工 L0 上下文（${activeItems.size} / $MAX_WORKSPACE_ACTIVE_RULES）", color = colors.inkSecondary, fontSize = 11.sp)
                }
                IconButton(onClick = { actions.onLoad(targetWsId) }, enabled = isConnected && !rulesState.loading) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "刷新规矩", tint = colors.inkSecondary, modifier = Modifier.size(20.dp))
                }
            }

            if (rulesState.saveError.isNotBlank()) {
                Text(
                    rulesState.saveError, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.12f)).padding(9.dp)
                )
            }

            OutlinedTextField(
                value = draftText,
                onValueChange = { draftText = it; if (rulesState.saveError.isNotBlank()) actions.onClearSaveError() },
                label = { Text(if (editingRuleId.isBlank()) "新增永久规矩" else "编辑规矩") },
                placeholder = { Text("例：所有接口变更必须补单元测试，提交作者使用 Clycheng") },
                minLines = 2,
                maxLines = 4,
                isError = overLimit,
                enabled = !rulesState.saving,
                modifier = Modifier.fillMaxWidth()
            )
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Text(
                    "$runeCount / $MAX_WORKSPACE_RULE_RUNES 字",
                    color = if (overLimit) colors.danger else colors.inkTertiary,
                    fontSize = 11.sp
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (editingRuleId.isNotBlank()) {
                        TextButton(onClick = { editingRuleId = ""; draftText = ""; actions.onClearSaveError() }, enabled = !rulesState.saving) {
                            Text("取消编辑", color = colors.inkSecondary, fontSize = 12.sp)
                        }
                        Spacer(Modifier.width(4.dp))
                    }
                    Button(
                        onClick = { actions.onUpsert(editingRuleId, draftText) },
                        enabled = isConnected && !rulesState.saving && draftText.trim().isNotEmpty() && !overLimit,
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                        modifier = Modifier.height(36.dp)
                    ) {
                        Text(if (rulesState.saving) "保存中…" else if (editingRuleId.isBlank()) "添加规矩" else "保存修改", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RuleTabChip("生效中 (${activeItems.size})", activeTab, Modifier.weight(1f)) { activeTab = true }
                RuleTabChip("已停用 (${archivedItems.size})", !activeTab, Modifier.weight(1f)) { activeTab = false }
            }

            if (rulesState.error.isNotBlank()) {
                Text(rulesState.error, color = colors.danger, fontSize = 12.sp)
            }

            HairlineDivider()

            when {
                rulesState.loading && rulesState.items.isEmpty() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
                }
                shownItems.isEmpty() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(if (activeTab) "当前空间暂无生效规矩，在上方输入即可添加" else "暂无已停用规矩", color = colors.inkSecondary, fontSize = 13.sp)
                }
                else -> LazyColumn(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(shownItems, key = { it.id }) { item ->
                        val pending = rulesState.pendingRuleIds.contains(item.id)
                        Column(
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas).padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(item.content, color = colors.inkPrimary, fontSize = 13.sp, lineHeight = 19.sp)
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                TextButton(onClick = { editingRuleId = item.id; draftText = item.content; actions.onClearSaveError() }, enabled = !rulesState.saving) {
                                    Text("编辑", color = colors.accent, fontSize = 12.sp)
                                }
                                TextButton(
                                    onClick = { actions.onSetStatus(item.id, if (item.isActive) "archived" else "active") },
                                    enabled = isConnected && !pending
                                ) {
                                    Text(if (item.isActive) "停用" else "重新启用", color = colors.inkSecondary, fontSize = 12.sp)
                                }
                                TextButton(onClick = { deleteTarget = item }, enabled = isConnected && !pending) {
                                    Text("删除", color = colors.danger, fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    deleteTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteTarget = null },
            title = { Text("确认删除该条空间规矩？") },
            text = { Text(target.content, maxLines = 4, overflow = TextOverflow.Ellipsis) },
            confirmButton = {
                TextButton(onClick = {
                    if (editingRuleId == target.id) { editingRuleId = ""; draftText = "" }
                    actions.onDelete(target.id); deleteTarget = null
                }) {
                    Text("确认删除", color = colors.danger, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = { TextButton(onClick = { deleteTarget = null }) { Text("取消") } }
        )
    }
}

@Composable
private fun RuleTabChip(label: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Box(
        modifier = modifier.clip(RoundedCornerShape(10.dp))
            .background(if (selected) colors.accent else colors.bgSecondaryFill)
            .clickable(onClick = onClick).padding(vertical = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(label, color = if (selected) Color.White else colors.inkPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
    }
}
