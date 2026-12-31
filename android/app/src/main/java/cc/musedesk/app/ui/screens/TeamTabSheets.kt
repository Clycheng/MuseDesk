package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.state.AgentControlActions
import cc.musedesk.app.state.AgentGenesisActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import org.json.JSONObject

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TeamTabSheets(
    state: MuseDeskUiState,
    agents: List<AgentSummary>,
    genesisActions: AgentGenesisActions?,
    agentControl: AgentControlActions,
    inspectingAgent: AgentSummary?,
    onDismissInspect: () -> Unit,
    onEditFromInspect: (String) -> Unit,
    editingAgentId: String?,
    onDismissEditAgent: () -> Unit,
    managingGroupId: String?,
    onDismissManageGroup: () -> Unit,
    showHubSheet: Boolean,
    onDismissHub: () -> Unit,
    showCreateAgentSheet: Boolean,
    onDismissCreateAgent: () -> Unit,
    showCreateGroupSheet: Boolean,
    onDismissCreateGroup: () -> Unit,
    onOpenGroupThread: (String) -> Unit,
    onStartAgentDm: (String) -> Unit,
    onImportHubBundle: (JSONObject, String) -> Unit,
    onCreateAgent: (String, String) -> Unit,
    onCreateGroup: (String, List<String>) -> Unit,
    onClearTeamCreateError: () -> Unit,
    onUpdateAgent: (String, String, String) -> Unit,
    onDeleteAgent: (String) -> Unit,
    onRenameGroup: (String, String) -> Unit,
    onUpdateGroupMember: (String, String, String) -> Unit,
    onDeleteGroup: (String) -> Unit
) {
    if (inspectingAgent != null) {
        AgentInspectSheet(
            agent = inspectingAgent,
            isSharedMember = state.isSharedMember,
            onDismiss = onDismissInspect,
            onStartDm = { onDismissInspect(); onStartAgentDm(inspectingAgent.id) },
            onEdit = { val aid = inspectingAgent.id; onDismissInspect(); onEditFromInspect(aid) }
        )
    }
    if (showHubSheet && !state.isSharedMember) {
        HubSheet(state = state, onImportBundle = onImportHubBundle, onDismiss = onDismissHub)
    }
    if (!state.isNonOwner && state.teamCreateState.genesis.sheetOpen && genesisActions != null) {
        AgentGenesisSheet(state = state, actions = genesisActions, onConfirmedOpenThread = onOpenGroupThread, onDismiss = { genesisActions.closeSheet() })
    }
    if (showCreateAgentSheet && !state.isSharedMember) {
        CreateAgentSheet(state = state, onSubmit = onCreateAgent, onClearError = onClearTeamCreateError, onCreatedOpenThread = onOpenGroupThread, onDismiss = onDismissCreateAgent)
    }
    if (showCreateGroupSheet && !state.isSharedMember) {
        CreateGroupSheet(state = state, agents = agents, onSubmit = onCreateGroup, onClearError = onClearTeamCreateError, onCreatedOpenThread = onOpenGroupThread, onDismiss = onDismissCreateGroup)
    }
    val editAgent = editingAgentId?.let { id -> state.agents.firstOrNull { it.id == id } }
    if (editAgent != null && !state.isSharedMember) {
        EditAgentSheet(
            state = state, agent = editAgent, onLoadEngines = { agentControl.loadEngines() }, onUpdate = onUpdateAgent,
            onSwitchEngine = { aid, eng -> agentControl.switchAgentEngine(aid, eng) },
            onSetPermission = { aid, mode -> agentControl.setAgentPermission(aid, mode) },
            onDelete = onDeleteAgent, onDismiss = onDismissEditAgent
        )
    }
    val manageGroup = managingGroupId?.let { id -> state.threads.firstOrNull { it.id == id } }
    if (manageGroup != null && !state.isSharedMember) {
        ManageGroupSheet(
            state = state, group = manageGroup, scopedAgents = agents, onRename = onRenameGroup,
            onUpdateMember = onUpdateGroupMember, onDeleteGroup = onDeleteGroup, onDismiss = onDismissManageGroup
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AgentInspectSheet(
    agent: AgentSummary,
    isSharedMember: Boolean,
    onDismiss: () -> Unit,
    onStartDm: () -> Unit,
    onEdit: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
        Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                SquircleAvatar(label = agent.name, seed = agent.id, size = 48.dp, isSecretary = agent.isPlatformAdmin)
                Spacer(Modifier.width(14.dp))
                Column {
                    Text(agent.name, color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text(listOf(agent.role, agent.engine).filter { it.isNotBlank() }.joinToString(" · "), color = colors.inkSecondary, fontSize = 13.sp)
                }
            }
            Spacer(Modifier.height(14.dp))
            Text(agent.summary.ifBlank { "已接入当前工作区的专属 AI 员工，点击下方按钮立即发起私聊。" }, color = colors.inkPrimary, fontSize = 14.sp, lineHeight = 20.sp)
            Spacer(Modifier.height(20.dp))
            if (isSharedMember) {
                Text("当前为受邀协作模式，不支持直接私聊；请在已授权的项目群聊中 @${agent.name} 协同工作。", color = colors.inkSecondary, fontSize = 13.sp, lineHeight = 19.sp)
            } else {
                Button(onClick = onStartDm, shape = RoundedCornerShape(12.dp), colors = ButtonDefaults.buttonColors(containerColor = colors.accent), modifier = Modifier.fillMaxWidth().height(46.dp)) {
                    Text("直接发起私聊", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                }
                Spacer(Modifier.height(10.dp))
                Button(onClick = onEdit, shape = RoundedCornerShape(12.dp), colors = ButtonDefaults.buttonColors(containerColor = colors.bgSecondaryFill), modifier = Modifier.fillMaxWidth().height(44.dp)) {
                    Text("编辑 / 删除员工", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                }
            }
            Spacer(Modifier.height(18.dp))
        }
    }
}

@Composable
internal fun SegmentPill(title: String, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Box(
        modifier = modifier.height(34.dp).clip(RoundedCornerShape(8.dp))
            .background(if (selected) colors.bgSurface else Color.Transparent).clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Text(text = title, color = if (selected) colors.inkPrimary else colors.inkSecondary, fontSize = 13.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1)
    }
}

@Composable
internal fun EmptyTeamHint(text: String) {
    val colors = LocalMuseDeskColors.current
    Box(modifier = Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) {
        Text(text, color = colors.inkSecondary, fontSize = 14.sp)
    }
}
