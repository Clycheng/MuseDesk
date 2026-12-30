package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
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
import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.TeamCreateHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CreateAgentSheet(
    state: MuseDeskUiState,
    onSubmit: (name: String, role: String) -> Unit,
    onClearError: () -> Unit,
    onCreatedOpenThread: (String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedScopeMember) return
    val colors = LocalMuseDeskColors.current
    val tc = state.teamCreateState
    val initialSeq = remember { tc.lastCreatedSeq }
    var name by remember { mutableStateOf("") }
    var role by remember { mutableStateOf("全能助手") }

    LaunchedEffect(tc.lastCreatedSeq) {
        if (tc.lastCreatedSeq > initialSeq && tc.lastCreatedThreadId.isNotBlank()) {
            onDismiss()
            onCreatedOpenThread(tc.lastCreatedThreadId)
        }
    }

    ModalBottomSheet(
        onDismissRequest = { onClearError(); onDismiss() },
        containerColor = colors.bgCanvas,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .navigationBarsPadding()
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("雇佣新 AI 员工", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Text(
                text = "目标空间：${state.workspaceName(state.selectedWorkspaceId)}" +
                    if (state.isIsolatedTenant) " · 自动使用主机代理 API 引擎" else " · 自动匹配就绪 AI 引擎",
                color = colors.inkSecondary,
                fontSize = 12.sp
            )
            OutlinedTextField(
                value = name,
                onValueChange = { name = it; if (tc.error.isNotBlank()) onClearError() },
                label = { Text("员工名称") },
                placeholder = { Text("例如：林澄、增长策划") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = role,
                onValueChange = { role = it },
                label = { Text("岗位职责") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                TeamCreateHelper.ROLE_PRESETS.forEach { preset ->
                    val selected = role == preset
                    Text(
                        text = preset,
                        color = if (selected) Color.White else colors.inkPrimary,
                        fontSize = 12.sp,
                        modifier = Modifier
                            .clip(RoundedCornerShape(14.dp))
                            .background(if (selected) colors.accent else colors.bgSecondaryFill)
                            .clickable { role = preset }
                            .padding(horizontal = 10.dp, vertical = 6.dp)
                    )
                }
            }
            if (tc.error.isNotBlank()) {
                Text(tc.error, color = colors.danger, fontSize = 12.sp)
            }
            Button(
                onClick = { onSubmit(name, role) },
                enabled = !tc.isBusy && name.trim().isNotEmpty(),
                modifier = Modifier.fillMaxWidth().height(46.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
            ) {
                Text(if (tc.creatingAgent) "正在创建员工…" else "确认雇佣并开启对话", fontSize = 15.sp, fontWeight = FontWeight.Medium)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CreateGroupSheet(
    state: MuseDeskUiState,
    agents: List<AgentSummary>,
    onSubmit: (name: String, memberIds: List<String>) -> Unit,
    onClearError: () -> Unit,
    onCreatedOpenThread: (String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedScopeMember) return
    val colors = LocalMuseDeskColors.current
    val tc = state.teamCreateState
    val initialSeq = remember { tc.lastCreatedSeq }
    var name by remember { mutableStateOf("") }
    val selectedIds = remember { mutableStateListOf<String>() }

    LaunchedEffect(tc.lastCreatedSeq) {
        if (tc.lastCreatedSeq > initialSeq && tc.lastCreatedThreadId.isNotBlank()) {
            onDismiss()
            onCreatedOpenThread(tc.lastCreatedThreadId)
        }
    }

    ModalBottomSheet(
        onDismissRequest = { onClearError(); onDismiss() },
        containerColor = colors.bgCanvas,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .navigationBarsPadding()
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("新建项目协作群", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Text(
                text = "目标空间：${state.workspaceName(state.selectedWorkspaceId)} · 至少选 2 位 AI 员工（首位默认组长）",
                color = colors.inkSecondary,
                fontSize = 12.sp
            )
            OutlinedTextField(
                value = name,
                onValueChange = { name = it; if (tc.error.isNotBlank()) onClearError() },
                label = { Text("群聊名称") },
                placeholder = { Text("例如：产品迭代群、增长策划组") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            if (agents.size < 2) {
                Text("当前空间 AI 员工不足 2 位，请先点击「+ 雇员工」创建至少 2 位 AI 员工。", color = colors.warn, fontSize = 12.sp)
            } else {
                InsetGroupedCard {
                    agents.forEachIndexed { idx, ag ->
                        val checked = selectedIds.contains(ag.id)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    if (checked) selectedIds.remove(ag.id) else selectedIds.add(ag.id)
                                    if (tc.error.isNotBlank()) onClearError()
                                }
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Checkbox(checked = checked, onCheckedChange = null)
                            Spacer(Modifier.width(8.dp))
                            SquircleAvatar(label = ag.name, seed = ag.id, size = 34.dp, isSecretary = ag.isPlatformAdmin)
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(ag.name, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                                Text(ag.role.ifBlank { ag.engine }, color = colors.inkSecondary, fontSize = 12.sp)
                            }
                            if (selectedIds.firstOrNull() == ag.id) {
                                Text("组长", color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                        if (idx < agents.lastIndex) HairlineDivider(startIndent = 56.dp)
                    }
                }
            }
            if (tc.error.isNotBlank()) {
                Text(tc.error, color = colors.danger, fontSize = 12.sp)
            }
            Button(
                onClick = { onSubmit(name, selectedIds.toList()) },
                enabled = !tc.isBusy && name.trim().isNotEmpty() && selectedIds.size >= 2,
                modifier = Modifier.fillMaxWidth().height(46.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
            ) {
                Text(
                    text = if (tc.creatingGroup) "正在创建协作群…" else "立即拉群（已选 ${selectedIds.size} 人）",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium
                )
            }
        }
    }
}
