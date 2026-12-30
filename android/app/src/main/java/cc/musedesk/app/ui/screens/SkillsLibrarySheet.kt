package cc.musedesk.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import cc.musedesk.app.core.SKILL_SOURCE_FILTERS
import cc.musedesk.app.core.SkillItem
import cc.musedesk.app.core.SkillsSheetActions
import cc.musedesk.app.core.skillSourceLabel
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SkillsLibrarySheet(
    state: MuseDeskUiState,
    actions: SkillsSheetActions,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val sk = state.skillsState
    var query by remember { mutableStateOf("") }
    var sourceFilter by remember { mutableStateOf("all") }
    var pendingRemove by remember { mutableStateOf<SkillItem?>(null) }

    DisposableEffect(Unit) { onDispose { actions.onCloseSheet() } }

    val filtered = remember(sk.skills, query, sourceFilter) {
        val q = query.trim().lowercase()
        sk.skills.filter { item ->
            val srcOk = sourceFilter == "all" || item.source.equals(sourceFilter, ignoreCase = true)
            val qOk = q.isEmpty() || item.name.lowercase().contains(q) ||
                item.displayName.lowercase().contains(q) || item.description.lowercase().contains(q) ||
                item.category.lowercase().contains(q)
            srcOk && qOk
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.bgSurface
    ) {
        Column(modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 4.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("本机 Skill 技能库", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                    val enabledCnt = sk.skills.count { it.enabled }
                    Text("已启用 $enabledCnt / 共 ${sk.skills.size} 项（跨引擎共享挂载）", color = colors.inkSecondary, fontSize = 12.sp)
                }
                OutlinedButton(onClick = actions.onRefresh, enabled = !sk.refreshing, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)) {
                    if (sk.refreshing) CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp) else Text("刷新主机状态", fontSize = 12.sp)
                }
            }
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = query, onValueChange = { query = it },
                placeholder = { Text("搜索技能名称、分类或简介", fontSize = 13.sp) },
                singleLine = true, modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(SKILL_SOURCE_FILTERS) { (key, label) ->
                    val active = sourceFilter == key
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = if (active) colors.accent else colors.bgCanvas,
                        modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { sourceFilter = key }
                    ) {
                        Text(label, color = if (active) Color.White else colors.inkPrimary, fontSize = 12.sp,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
                    }
                }
            }
            if (sk.error.isNotBlank()) Text(sk.error, color = colors.danger, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
            Spacer(Modifier.height(8.dp))
            Box(modifier = Modifier.fillMaxWidth().heightIn(min = 180.dp, max = 420.dp)) {
                if (filtered.isEmpty()) {
                    Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                        Text("暂无匹配的本机技能，可点击右上角「刷新主机状态」", color = colors.inkSecondary, fontSize = 13.sp)
                    }
                } else {
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(bottom = 14.dp)) {
                        itemsIndexed(filtered, key = { idx, item -> "${item.uniqueKey}:$idx" }) { _, item ->
                            val busy = sk.pendingSkillNames.contains(item.name)
                            SkillLibraryCard(
                                skill = item,
                                busy = busy,
                                onToggle = { en -> actions.onToggle(item.name, en) },
                                onRequestRemove = { pendingRemove = item }
                            )
                        }
                    }
                }
            }
        }
    }

    pendingRemove?.let { target ->
        AlertDialog(
            onDismissRequest = { pendingRemove = null },
            title = { Text("确认卸载技能「${target.title}」？") },
            text = { Text("将从本机移除技能 ${target.name} 并同步解除所有引擎挂载，该操作不可恢复。") },
            confirmButton = {
                TextButton(onClick = { val skTarget = target; pendingRemove = null; actions.onRemove(skTarget) }) {
                    Text("确认卸载", color = colors.danger)
                }
            },
            dismissButton = { TextButton(onClick = { pendingRemove = null }) { Text("取消") } }
        )
    }
}

@Composable
private fun SkillLibraryCard(skill: SkillItem, busy: Boolean, onToggle: (Boolean) -> Unit, onRequestRemove: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Surface(shape = RoundedCornerShape(12.dp), color = colors.bgCanvas, modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(skill.title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val meta = buildList {
                        add(skillSourceLabel(skill.source))
                        if (skill.category.isNotBlank()) add(skill.category)
                        if (skill.version.isNotBlank()) add("v${skill.version}")
                    }.joinToString(" · ")
                    Text(meta, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Spacer(Modifier.width(8.dp))
                Switch(checked = skill.enabled, enabled = !busy, onCheckedChange = onToggle)
            }
            if (skill.description.isNotBlank()) {
                Text(skill.description, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp))
            }
            Row(modifier = Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                val engText = if (skill.mountedEngines.isNotEmpty()) "已挂载：${skill.mountedEngines.joinToString(" / ")}" else "未挂载引擎"
                Text(engText, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (skill.isReadonly) {
                    Text("官方只读", color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                } else {
                    TextButton(onClick = onRequestRemove, enabled = !busy, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp)) {
                        Text("卸载", color = colors.danger, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}
