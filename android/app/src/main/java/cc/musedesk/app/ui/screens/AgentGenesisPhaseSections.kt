package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.AgentGenesisUiState
import cc.musedesk.app.core.formatGenesisActLabel
import cc.musedesk.app.state.AgentGenesisActions
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun canStartAgentGenesis(isConnected: Boolean, g: AgentGenesisUiState): Boolean =
    isConnected && !g.uploading && (g.prompt.trim().isNotEmpty() || g.uploadedFiles.any { it.done })

/** Guards against historical confirmed sequences auto-closing a newly opened genesis sheet. */
internal fun shouldAutoOpenConfirmedGenesis(initialSeq: Long, currentSeq: Long, confirmedThreadId: String): Boolean =
    currentSeq > initialSeq && confirmedThreadId.isNotBlank()

@Composable
internal fun AgentGenesisRunningCard(
    g: AgentGenesisUiState,
    isConnected: Boolean,
    onRefreshStatus: () -> Unit,
    onCancelGenesis: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.bgCanvas).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(20.dp))
            Text(formatGenesisActLabel(g.act), color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        }
        LinearProgressIndicator(
            progress = { (g.progress.coerceIn(5, 100)) / 100f },
            color = colors.accent,
            trackColor = colors.bgSecondaryFill,
            modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp))
        )
        Text(
            g.statusMessage.ifBlank { "宿主机正在生成角色定位、专属技能与盲区演练…" },
            color = colors.inkSecondary,
            fontSize = 12.sp
        )
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = onRefreshStatus, enabled = isConnected) {
                Text("刷新进度", color = colors.accent, fontSize = 12.sp)
            }
            Spacer(Modifier.width(8.dp))
            TextButton(onClick = onCancelGenesis, enabled = !g.cancelling) {
                Text(if (g.cancelling) "取消中…" else "取消孵化", color = colors.danger, fontSize = 12.sp)
            }
        }
    }
}

@Composable
internal fun AgentGenesisDraftReviewSection(
    g: AgentGenesisUiState,
    isConnected: Boolean,
    actions: AgentGenesisActions
) {
    val draft = g.draft ?: return
    val colors = LocalMuseDeskColors.current
    if (draft.degraded) {
        Text(
            "提示：部分孵化步骤已降级（${draft.degradedReason.ifBlank { "可确认入职后再微调" }}）",
            color = colors.warn,
            fontSize = 12.sp
        )
    }
    if (draft.summary.isNotBlank()) {
        Text(
            draft.summary,
            color = colors.inkSecondary,
            fontSize = 13.sp,
            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).padding(10.dp)
        )
    }
    OutlinedTextField(
        value = g.editedName,
        onValueChange = { actions.updateDraftFields(it, g.editedRole, g.editedGreeting, g.includeCustomSkill) },
        singleLine = true,
        label = { Text("员工名称", fontSize = 12.sp) },
        modifier = Modifier.fillMaxWidth()
    )
    OutlinedTextField(
        value = g.editedRole,
        onValueChange = { actions.updateDraftFields(g.editedName, it, g.editedGreeting, g.includeCustomSkill) },
        singleLine = true,
        label = { Text("岗位角色", fontSize = 12.sp) },
        modifier = Modifier.fillMaxWidth()
    )
    OutlinedTextField(
        value = g.editedGreeting,
        onValueChange = { actions.updateDraftFields(g.editedName, g.editedRole, it, g.includeCustomSkill) },
        minLines = 2,
        maxLines = 4,
        label = { Text("入职开场白", fontSize = 12.sp) },
        modifier = Modifier.fillMaxWidth()
    )
    if (draft.customSkillName.isNotBlank()) {
        Row(
            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("同步写入专属技能", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                Text(draft.customSkillName, color = colors.inkSecondary, fontSize = 11.sp)
            }
            Switch(
                checked = g.includeCustomSkill,
                onCheckedChange = { actions.updateDraftFields(g.editedName, g.editedRole, g.editedGreeting, it) },
                colors = SwitchDefaults.colors(checkedTrackColor = colors.success)
            )
        }
    }
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        TextButton(
            onClick = { actions.cancelGenesis() },
            enabled = g.phase != AgentGenesisPhase.CONFIRMING && !g.cancelling,
            modifier = Modifier.weight(1f)
        ) { Text("放弃草稿", color = colors.inkSecondary, fontSize = 13.sp) }
        Button(
            onClick = { actions.confirmGenesis() },
            enabled = isConnected && g.phase != AgentGenesisPhase.CONFIRMING,
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
            modifier = Modifier.weight(2f).height(44.dp)
        ) {
            Text(
                if (g.phase == AgentGenesisPhase.CONFIRMING) "入职中…" else "确认入职",
                color = Color.White,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}
