package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.AgentAdminStyleActions
import cc.musedesk.app.state.AgentAdminStyleHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

val LocalAgentAdminStyleActions = staticCompositionLocalOf<AgentAdminStyleActions?> { null }

@Composable
fun AgentWorkspaceAndAdminSection(
    state: MuseDeskUiState,
    agent: AgentSummary,
    selectedWorkspacePath: String,
    initialWorkspacePath: String,
    onSelectWorkspacePath: (String) -> Unit,
    onAdminUpdated: () -> Unit
) {
    if (state.isSharedMember) return
    val colors = LocalMuseDeskColors.current
    val actions = LocalAgentAdminStyleActions.current
    val isConnected = state.wsState == WsConnState.CONNECTED
    val options = remember(state.workspaces) { AgentAdminStyleHelper.workspaceOptions(state.workspaces) }
    val otherAdmin = remember(state.agents, agent.id) {
        state.agents.firstOrNull { it.isPlatformAdmin && it.id != agent.id }
    }
    var showAdminConfirm by remember(agent.id) { mutableStateOf(false) }

    Text("所属工作空间（调岗）", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        options.forEach { (wsPath, label) ->
            val selected = AgentAdminStyleHelper.normalizePath(selectedWorkspacePath) ==
                AgentAdminStyleHelper.normalizePath(wsPath)
            Text(
                text = label,
                color = if (selected) Color.White else colors.inkPrimary,
                fontSize = 12.sp,
                modifier = Modifier
                    .clip(RoundedCornerShape(14.dp))
                    .background(if (selected) colors.accent else colors.bgSecondaryFill)
                    .clickable { onSelectWorkspacePath(wsPath) }
                    .padding(horizontal = 10.dp, vertical = 6.dp)
            )
        }
    }
    if (AgentAdminStyleHelper.normalizePath(selectedWorkspacePath) != AgentAdminStyleHelper.normalizePath(initialWorkspacePath)) {
        Text("调岗将重置该员工当前 CLI 会话，历史聊天保留。", color = colors.warn, fontSize = 11.sp)
    }

    if (!state.isNonOwner) {
        val btnLabel = when {
            agent.isPlatformAdmin -> "撤销平台秘书"
            otherAdmin != null -> "设为平台秘书（移交自 ${otherAdmin.name}）"
            else -> "设为平台秘书"
        }
        OutlinedButton(
            onClick = { showAdminConfirm = true },
            enabled = isConnected && actions != null,
            modifier = Modifier.fillMaxWidth().height(42.dp),
            shape = RoundedCornerShape(12.dp)
        ) {
            Text(btnLabel, color = if (agent.isPlatformAdmin) colors.danger else colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
        }
    }

    if (showAdminConfirm && !state.isNonOwner) {
        val targetEnabled = !agent.isPlatformAdmin
        val title = when {
            !targetEnabled -> "确认撤销平台秘书"
            otherAdmin != null -> "确认移交平台秘书权限"
            else -> "确认任命平台秘书"
        }
        val body = when {
            !targetEnabled -> "将撤销「${agent.name}」的平台秘书权限，取消其待批管理授权并重置活跃会话。"
            otherAdmin != null -> "将把平台秘书由「${otherAdmin.name}」原子移交给「${agent.name}」；原秘书待批权限将自动取消，且受影响会话会重启。"
            else -> "将授予「${agent.name}」全局平台秘书权限并重启其活跃会话，确定继续吗？"
        }
        AlertDialog(
            onDismissRequest = { showAdminConfirm = false },
            title = { Text(title) },
            text = { Text(body) },
            confirmButton = {
                TextButton(onClick = {
                    showAdminConfirm = false
                    if (actions?.setAgentPlatformAdmin(agent.id, targetEnabled) == true) onAdminUpdated()
                }) {
                    Text(
                        if (targetEnabled) "确认任命" else "确认撤销",
                        color = if (targetEnabled) colors.accent else colors.danger,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            },
            dismissButton = { TextButton(onClick = { showAdminConfirm = false }) { Text("取消") } }
        )
    }
}

@Composable
fun WorkspaceCopyStyleSection(
    state: MuseDeskUiState,
    targetWorkspaceId: String,
    isConnected: Boolean,
    disabled: Boolean
) {
    if (state.isNonOwner) return
    val sources = remember(state.workspaces, targetWorkspaceId) {
        AgentAdminStyleHelper.copyStyleSourceOptions(state.workspaces, targetWorkspaceId)
    }
    if (sources.isEmpty()) return
    val colors = LocalMuseDeskColors.current
    val actions = LocalAgentAdminStyleActions.current
    var selectedSourceId by remember(targetWorkspaceId, sources) { mutableStateOf(sources.first().first) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.bgCanvas)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text("从其他空间复制风格快照", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        Text("单向复制源空间的沟通风格规则，复制后与原空间保持硬隔离零联动。", color = colors.inkSecondary, fontSize = 11.sp)
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            sources.forEach { (wsId, label) ->
                val selected = selectedSourceId == wsId
                Text(
                    text = label,
                    color = if (selected) Color.White else colors.inkPrimary,
                    fontSize = 12.sp,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (selected) colors.accent else colors.bgSecondaryFill)
                        .clickable(enabled = !disabled) { selectedSourceId = wsId }
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                )
            }
        }
        Button(
            onClick = { actions?.copyWorkspaceStyle(selectedSourceId, targetWorkspaceId) },
            enabled = isConnected && !disabled && selectedSourceId.isNotBlank() && actions != null,
            colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
            modifier = Modifier.fillMaxWidth().height(38.dp),
            shape = RoundedCornerShape(10.dp)
        ) {
            Text("复制风格记忆", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Medium)
        }
    }
}
