package cc.musedesk.app.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.state.AgentControlActions
import cc.musedesk.app.state.LocalMediaAndStepsActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import org.json.JSONObject

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
@Composable
fun TeamTabScreen(
    state: MuseDeskUiState,
    onOpenGroupThread: (String) -> Unit,
    onStartAgentDm: (String) -> Unit,
    onImportHubBundle: (JSONObject, String) -> Unit,
    onCreateAgent: (String, String) -> Unit,
    onCreateGroup: (String, List<String>) -> Unit,
    onClearTeamCreateError: () -> Unit,
    onUpdateAgent: (String, String, String) -> Unit,
    onDeleteAgent: (String) -> Unit,
    agentControl: AgentControlActions,
    onRenameGroup: (String, String) -> Unit,
    onUpdateGroupMember: (String, String, String) -> Unit,
    onDeleteGroup: (String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val genesisActions = LocalMediaAndStepsActions.current?.genesis
    var segment by remember { mutableIntStateOf(0) } // 0 = groups, 1 = agents
    var inspectingAgent by remember { mutableStateOf<AgentSummary?>(null) }
    var editingAgentId by remember { mutableStateOf<String?>(null) }
    var managingGroupId by remember { mutableStateOf<String?>(null) }
    var showHubSheet by remember { mutableStateOf(false) }
    var showCreateAgentSheet by remember { mutableStateOf(false) }
    var showCreateGroupSheet by remember { mutableStateOf(false) }

    val groups = remember(state.threads, state.selectedWorkspaceId) { state.scopedGroupThreads() }
    val agents = remember(state.agents, state.workspaces, state.selectedWorkspaceId) { state.scopedAgents() }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgCanvas)
    ) {
        // 52dp Header
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .background(colors.bgSurface)
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "团队",
                color = colors.inkPrimary,
                fontSize = 18.sp,
                fontWeight = FontWeight.SemiBold
            )
            Spacer(Modifier.weight(1f))
            if (!state.isNonOwner) {
                Text("✨ 孵化", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent.copy(alpha = 0.14f)).clickable { genesisActions?.openSheet() }.padding(horizontal = 9.dp, vertical = 5.dp))
                Spacer(Modifier.width(6.dp))
            }
            if (!state.isSharedMember) {
                Text(
                    text = if (segment == 0) "+ 拉群" else "+ 雇员工",
                    color = Color.White,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent)
                        .clickable { if (segment == 0) showCreateGroupSheet = true else showCreateAgentSheet = true }
                        .padding(horizontal = 10.dp, vertical = 5.dp)
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = "Hub",
                    color = colors.accent,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent.copy(alpha = 0.12f))
                        .clickable { showHubSheet = true }.padding(horizontal = 10.dp, vertical = 5.dp)
                )
                Spacer(Modifier.width(8.dp))
            }
            Text(
                text = state.workspaceName(state.selectedWorkspaceId),
                color = colors.inkSecondary,
                fontSize = 13.sp
            )
        }
        HairlineDivider()

        // Apple Segmented Control
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(colors.bgSecondaryFill)
                .padding(3.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth()) {
                SegmentPill(
                    title = "项目群聊 (${groups.size})",
                    selected = segment == 0,
                    modifier = Modifier.weight(1f),
                    onClick = { segment = 0 }
                )
                SegmentPill(
                    title = "AI 员工 (${agents.size})",
                    selected = segment == 1,
                    modifier = Modifier.weight(1f),
                    onClick = { segment = 1 }
                )
            }
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (segment == 0) {
                if (groups.isEmpty()) {
                    item {
                        EmptyTeamHint("当前空间暂无项目群聊")
                    }
                } else {
                    item {
                        InsetGroupedCard {
                            groups.forEachIndexed { idx, group ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().height(60.dp).clickable { onOpenGroupThread(group.id) }.padding(horizontal = 14.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    SquircleAvatar(label = group.name, seed = group.id, size = 40.dp, cornerRadius = 10.dp, isGroup = true)
                                    Spacer(Modifier.width(12.dp))
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(group.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text("${group.members.size} 位 AI 成员 · ${state.workspaceName(group.workspaceId)}", color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                    if (!state.isSharedMember) {
                                        Text("管理", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium, modifier = Modifier.clickable { managingGroupId = group.id }.padding(horizontal = 8.dp, vertical = 6.dp))
                                    }
                                    Text("›", color = colors.inkTertiary, fontSize = 20.sp)
                                }
                                if (idx < groups.lastIndex) HairlineDivider(startIndent = 66.dp)
                            }
                        }
                    }
                }
            } else {
                if (agents.isEmpty()) {
                    item {
                        EmptyTeamHint("当前空间暂无已配置 AI 员工")
                    }
                } else {
                    item {
                        InsetGroupedCard {
                            agents.forEachIndexed { idx, agent ->
                                val statusColor = if (agent.status == "running") colors.accent else colors.success
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(60.dp)
                                        .combinedClickable(
                                            onClick = {
                                                if (state.isSharedMember) {
                                                    inspectingAgent = agent
                                                } else {
                                                    onStartAgentDm(agent.id)
                                                }
                                            },
                                            onLongClick = { inspectingAgent = agent }
                                        )
                                        .padding(horizontal = 14.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    SquircleAvatar(
                                        label = agent.name,
                                        seed = agent.id,
                                        size = 40.dp,
                                        cornerRadius = 10.dp,
                                        isSecretary = agent.isPlatformAdmin,
                                        badgeColor = statusColor
                                    )
                                    Spacer(Modifier.width(12.dp))
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = agent.name,
                                            color = colors.inkPrimary,
                                            fontSize = 15.sp,
                                            fontWeight = FontWeight.Medium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        val sub = listOf(agent.role, agent.engine)
                                            .filter { it.isNotBlank() }
                                            .joinToString(" · ")
                                            .ifBlank { "AI 协作者" }
                                        Text(
                                            text = sub,
                                            color = colors.inkSecondary,
                                            fontSize = 12.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    Text(
                                        text = when {
                                            agent.status == "running" -> "工作中"
                                            state.isSharedMember -> "看简介"
                                            else -> "发消息"
                                        },
                                        color = if (agent.status == "running") colors.accent else colors.inkSecondary,
                                        fontSize = 12.sp
                                    )
                                }
                                if (idx < agents.lastIndex) HairlineDivider(startIndent = 66.dp)
                            }
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(16.dp)) }
        }
    }

    val agentSheet = inspectingAgent
    if (agentSheet != null) {
        ModalBottomSheet(onDismissRequest = { inspectingAgent = null }, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
            Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SquircleAvatar(label = agentSheet.name, seed = agentSheet.id, size = 48.dp, isSecretary = agentSheet.isPlatformAdmin)
                    Spacer(Modifier.width(14.dp))
                    Column {
                        Text(agentSheet.name, color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                        Text(listOf(agentSheet.role, agentSheet.engine).filter { it.isNotBlank() }.joinToString(" · "), color = colors.inkSecondary, fontSize = 13.sp)
                    }
                }
                Spacer(Modifier.height(14.dp))
                Text(agentSheet.summary.ifBlank { "已接入当前工作区的专属 AI 员工，点击下方按钮立即发起私聊。" }, color = colors.inkPrimary, fontSize = 14.sp, lineHeight = 20.sp)
                Spacer(Modifier.height(20.dp))
                if (state.isSharedMember) {
                    Text("当前为受邀协作模式，不支持直接私聊；请在已授权的项目群聊中 @${agentSheet.name} 协同工作。", color = colors.inkSecondary, fontSize = 13.sp, lineHeight = 19.sp)
                } else {
                    Button(
                        onClick = { inspectingAgent = null; onStartAgentDm(agentSheet.id) },
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                        modifier = Modifier.fillMaxWidth().height(46.dp)
                    ) { Text("直接发起私聊", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold) }
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = { val aid = agentSheet.id; inspectingAgent = null; editingAgentId = aid },
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.bgSecondaryFill),
                        modifier = Modifier.fillMaxWidth().height(44.dp)
                    ) { Text("编辑 / 删除员工", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium) }
                }
                Spacer(Modifier.height(18.dp))
            }
        }
    }

    if (showHubSheet && !state.isSharedMember) {
        HubSheet(state = state, onImportBundle = onImportHubBundle, onDismiss = { showHubSheet = false })
    }
    if (!state.isNonOwner && state.teamCreateState.genesis.sheetOpen && genesisActions != null) {
        AgentGenesisSheet(state = state, actions = genesisActions, onConfirmedOpenThread = onOpenGroupThread, onDismiss = { genesisActions.closeSheet() })
    }
    if (showCreateAgentSheet && !state.isSharedMember) {
        CreateAgentSheet(
            state = state,
            onSubmit = onCreateAgent,
            onClearError = onClearTeamCreateError,
            onCreatedOpenThread = onOpenGroupThread,
            onDismiss = { showCreateAgentSheet = false }
        )
    }
    if (showCreateGroupSheet && !state.isSharedMember) {
        CreateGroupSheet(
            state = state,
            agents = agents,
            onSubmit = onCreateGroup,
            onClearError = onClearTeamCreateError,
            onCreatedOpenThread = onOpenGroupThread,
            onDismiss = { showCreateGroupSheet = false }
        )
    }
    val editAgent = editingAgentId?.let { id -> state.agents.firstOrNull { it.id == id } }
    if (editAgent != null && !state.isSharedMember) {
        EditAgentSheet(
            state = state, agent = editAgent, onLoadEngines = { agentControl.loadEngines() }, onUpdate = onUpdateAgent,
            onSwitchEngine = { aid, eng -> agentControl.switchAgentEngine(aid, eng) },
            onSetPermission = { aid, mode -> agentControl.setAgentPermission(aid, mode) },
            onDelete = onDeleteAgent, onDismiss = { editingAgentId = null }
        )
    }
    val manageGroup = managingGroupId?.let { id -> state.threads.firstOrNull { it.id == id } }
    if (manageGroup != null && !state.isSharedMember) {
        ManageGroupSheet(
            state = state,
            group = manageGroup,
            scopedAgents = agents,
            onRename = onRenameGroup,
            onUpdateMember = onUpdateGroupMember,
            onDeleteGroup = onDeleteGroup,
            onDismiss = { managingGroupId = null }
        )
    }
}

@Composable
private fun SegmentPill(title: String, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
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
private fun EmptyTeamHint(text: String) {
    val colors = LocalMuseDeskColors.current
    Box(modifier = Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) {
        Text(text, color = colors.inkSecondary, fontSize = 14.sp)
    }
}
