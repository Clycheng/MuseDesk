package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import cc.musedesk.app.core.FactPackThreadRunModel
import cc.musedesk.app.core.OrgRelayWhitelistRuleModel
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun canAddWhitelistEdge(
    enabled: Boolean,
    saving: Boolean,
    srcId: String,
    dstId: String,
    rules: List<OrgRelayWhitelistRuleModel>
): Boolean {
    if (!enabled || saving || srcId.isBlank() || dstId.isBlank() || srcId == dstId) return false
    return rules.none { it.sourceThreadId == srcId && it.targetThreadId == dstId }
}

internal fun resolveNextTargetThreadId(
    threads: List<ThreadSummary>,
    pickedSrcId: String,
    currentDstId: String
): String = if (currentDstId == pickedSrcId) {
    threads.firstOrNull { it.id != pickedSrcId }?.id.orEmpty()
} else {
    currentDstId
}

internal fun formatThreadRunDetail(r: FactPackThreadRunModel): String = buildString {
    append(r.status.ifBlank { r.runMode })
    if (r.noProgressTurns > 0) append(" · 无进展 ${r.noProgressTurns} 轮")
    if (r.pausedReason.isNotBlank()) append(" · ${r.pausedReason}")
}

@Composable
internal fun WhitelistTabBody(
    rules: List<OrgRelayWhitelistRuleModel>,
    threads: List<ThreadSummary>,
    threadNameById: Map<String, String>,
    loading: Boolean,
    saving: Boolean,
    enabled: Boolean,
    onAdd: (String, String) -> Unit,
    onRemove: (String, String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    var srcId by remember(threads) { mutableStateOf(threads.firstOrNull()?.id.orEmpty()) }
    var dstId by remember(threads) { mutableStateOf(threads.firstOrNull { it.id != srcId }?.id.orEmpty()) }
    val isDup = rules.any { it.sourceThreadId == srcId && it.targetThreadId == dstId }
    val canAdd = canAddWhitelistEdge(enabled, saving, srcId, dstId, rules)

    LazyColumn(modifier = Modifier.fillMaxSize().padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Column(
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("新增同空间跨会话中继放行边", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                if (threads.size < 2) {
                    Text("当前隔离空间至少需要 2 个会话才可配置中继白名单", color = colors.inkSecondary, fontSize = 12.sp)
                } else {
                    ThreadChipPicker("源会话", threads, srcId) { picked ->
                        srcId = picked
                        dstId = resolveNextTargetThreadId(threads, picked, dstId)
                    }
                    ThreadChipPicker("目标会话", threads.filter { it.id != srcId }, dstId) { dstId = it }
                    Button(
                        onClick = { onAdd(srcId, dstId) }, enabled = canAdd,
                        shape = RoundedCornerShape(10.dp), colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                        modifier = Modifier.fillMaxWidth().height(38.dp)
                    ) { Text(if (saving) "提交中…" else if (isDup) "该放行边已存在" else "放行中继边", color = Color.White, fontSize = 13.sp) }
                }
            }
        }
        if (loading && rules.isEmpty()) {
            item { Box(modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = colors.accent, strokeWidth = 2.dp, modifier = Modifier.size(22.dp)) } }
        } else if (rules.isEmpty()) {
            item { Text("当前空间暂无跨群中继白名单规则（默认跨群需主人审批）", color = colors.inkSecondary, fontSize = 12.sp, modifier = Modifier.padding(vertical = 10.dp)) }
        } else {
            item { OrgGovSectionLabel("已放行规则 (${rules.size})") }
            items(rules, key = { it.edgeKey }) { rule ->
                Row(
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "${threadNameById[rule.sourceThreadId] ?: rule.sourceThreadId} → ${threadNameById[rule.targetThreadId] ?: rule.targetThreadId}",
                            color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis
                        )
                    }
                    TextButton(onClick = { onRemove(rule.sourceThreadId, rule.targetThreadId) }, enabled = enabled && !saving) {
                        Text("撤销", color = colors.danger, fontSize = 12.sp)
                    }
                }
            }
        }
        item { Spacer(Modifier.height(12.dp)) }
    }
}

@Composable
private fun ThreadChipPicker(label: String, threads: List<ThreadSummary>, selectedId: String, onSelect: (String) -> Unit) {
    val colors = LocalMuseDeskColors.current
    Text(label, color = colors.inkSecondary, fontSize = 11.sp)
    Row(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        threads.forEach { th ->
            val picked = th.id == selectedId
            Text(
                th.name.ifBlank { th.id }, color = if (picked) Color.White else colors.inkPrimary, fontSize = 11.sp,
                modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(if (picked) colors.accent else colors.bgSecondaryFill)
                    .clickable { onSelect(th.id) }.padding(horizontal = 9.dp, vertical = 5.dp)
            )
        }
    }
}
