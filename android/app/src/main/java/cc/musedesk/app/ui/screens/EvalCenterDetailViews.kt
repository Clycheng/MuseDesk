package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.EvalOpinionItem
import cc.musedesk.app.core.EvalRunItem
import cc.musedesk.app.core.formatEvalStanceLabel
import cc.musedesk.app.core.formatEvalStatusLabel
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun formatEvalRoundTitle(round: Int): String =
    if (round == 1) "第 1 轮 · 独立盲评" else "第 $round 轮 · 交叉复议"

internal fun formatEvalParticipantTag(roleName: String, isTemporary: Boolean): String =
    if (isTemporary) "${roleName}（临时）" else roleName

internal fun formatEvalSummaryMeta(roundCount: Int, participantCount: Int, opinionCount: Int): String =
    "第 $roundCount 轮 · $participantCount 位参评员工" + if (opinionCount > 0) " · $opinionCount 条意见" else ""

@Composable
internal fun EvalRunDetailBody(run: EvalRunItem?, loading: Boolean) {
    val colors = LocalMuseDeskColors.current
    if (run == null) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            if (loading) CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
            else Text("未找到评估记录", color = colors.inkSecondary, fontSize = 13.sp)
        }
        return
    }
    val byRound = remember(run.opinions) { run.opinions.groupBy { it.round }.toSortedMap() }
    LazyColumn(modifier = Modifier.fillMaxSize().padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Column(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(run.topic, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    Spacer(Modifier.width(8.dp))
                    EvalBadge(formatEvalStatusLabel(run.status), evalStatusColor(run.status))
                }
                if (run.participants.isNotEmpty()) {
                    Row(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        run.participants.forEach { p ->
                            Text(formatEvalParticipantTag(p.roleName, p.isTemporary), color = colors.inkSecondary, fontSize = 11.sp,
                                modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.bgSecondaryFill).padding(horizontal = 8.dp, vertical = 3.dp))
                        }
                    }
                }
                if (run.summary.isNotBlank()) {
                    Text("综合裁决摘要", color = colors.inkPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Text(run.summary, color = colors.inkSecondary, fontSize = 12.sp)
                }
            }
        }
        if (loading && run.opinions.isEmpty()) {
            item { Box(modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = colors.accent, strokeWidth = 2.dp, modifier = Modifier.size(22.dp)) } }
        } else if (byRound.isEmpty()) {
            item {
                Text(if (run.status == "running") "评估正在后台并行评审中，完成后将自动刷新意见…" else "暂无评审意见明细",
                    color = colors.inkSecondary, fontSize = 12.sp, modifier = Modifier.padding(vertical = 12.dp))
            }
        } else {
            byRound.forEach { (round, opinions) ->
                item(key = "round_$round") {
                    Text(formatEvalRoundTitle(round), color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 4.dp))
                }
                items(opinions, key = { it.id }) { op -> EvalOpinionCard(op) }
            }
        }
        item { Spacer(Modifier.height(12.dp)) }
    }
}

@Composable
private fun EvalOpinionCard(op: EvalOpinionItem) {
    val colors = LocalMuseDeskColors.current
    val stanceColor = when (op.stance) {
        "approve" -> colors.success
        "reject" -> colors.danger
        "timeout" -> colors.inkSecondary
        else -> colors.warn
    }
    Column(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).padding(11.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(op.roleName, color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            EvalBadge(formatEvalStanceLabel(op.stance), stanceColor)
        }
        if (op.lens.isNotBlank()) Text("视角：${op.lens}", color = colors.inkTertiary, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (op.content.isNotBlank()) Text(op.content, color = colors.inkPrimary, fontSize = 12.sp)
    }
}

@Composable
internal fun EvalBadge(text: String, tint: Color) {
    Text(text, color = tint, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(tint.copy(alpha = 0.14f)).padding(horizontal = 7.dp, vertical = 2.dp))
}

@Composable
internal fun evalStatusColor(status: String): Color {
    val colors = LocalMuseDeskColors.current
    return when (status) {
        "completed" -> colors.success
        "failed" -> colors.danger
        "timed_out" -> colors.warn
        else -> colors.accent
    }
}
