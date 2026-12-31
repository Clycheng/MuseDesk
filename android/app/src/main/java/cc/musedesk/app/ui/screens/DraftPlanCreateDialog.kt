package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.state.DraftPlanActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

private val DRAFT_ENGINES = listOf("" to "自动", "claude" to "Claude", "codex" to "Codex", "antigravity" to "Antigravity")

@Composable
fun DraftPlanCreateDialog(
    state: MuseDeskUiState,
    actions: DraftPlanActions,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val ds = state.teamCreateState.drafts
    val initialCreatedSeq = remember { ds.lastCreatedSeq }

    var title by remember { mutableStateOf("") }
    var agentName by remember { mutableStateOf("") }
    var agentRole by remember { mutableStateOf("") }
    var engine by remember { mutableStateOf("") }
    var summary by remember { mutableStateOf("") }
    var kickoffPrompt by remember { mutableStateOf("") }

    LaunchedEffect(ds.lastCreatedSeq) {
        if (ds.lastCreatedSeq > initialCreatedSeq) onDismiss()
    }

    AlertDialog(
        onDismissRequest = { if (!ds.creating) onDismiss() },
        containerColor = colors.bgElevated,
        title = {
            Text("新建组织草案计划", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("草案须包含至少 1 项可执行动作（默认新增 1 位建议 AI 员工），创建后锁定哈希待你审批落地。", color = colors.inkSecondary, fontSize = 11.sp)
                OutlinedTextField(
                    value = title, onValueChange = { title = it.take(120) }, singleLine = true,
                    label = { Text("草案标题（必填）", fontSize = 12.sp) }, modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = agentName, onValueChange = { agentName = it.take(40) }, singleLine = true,
                    label = { Text("建议新增员工名（必填）", fontSize = 12.sp) }, modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = agentRole, onValueChange = { agentRole = it.take(40) }, singleLine = true,
                    label = { Text("员工岗位角色（必填）", fontSize = 12.sp) }, modifier = Modifier.fillMaxWidth()
                )
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    DRAFT_ENGINES.forEach { (key, label) ->
                        val active = engine == key
                        Box(
                            modifier = Modifier.weight(1f).clip(RoundedCornerShape(8.dp))
                                .background(if (active) colors.accent else colors.bgSecondaryFill)
                                .clickable { engine = key }.padding(vertical = 7.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(label, color = if (active) Color.White else colors.inkPrimary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
                OutlinedTextField(
                    value = summary, onValueChange = { summary = it.take(400) }, minLines = 2, maxLines = 3,
                    label = { Text("提案摘要（可选）", fontSize = 12.sp) }, modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = kickoffPrompt, onValueChange = { kickoffPrompt = it.take(600) }, minLines = 2, maxLines = 3,
                    label = { Text("批准后首条启动指令（可选）", fontSize = 12.sp) }, modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { actions.createAgentDraft(title, summary, agentName, agentRole, engine, kickoffPrompt) },
                enabled = !ds.creating && title.trim().isNotEmpty() && agentName.trim().isNotEmpty() && agentRole.trim().isNotEmpty()
            ) {
                Text(if (ds.creating) "提交中…" else "提交草案", color = colors.accent, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !ds.creating) {
                Text("取消", color = colors.inkSecondary)
            }
        }
    )
}
