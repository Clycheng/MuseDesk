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
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import org.json.JSONObject

@OptIn(ExperimentalFoundationApi::class)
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

    Column(modifier = Modifier.fillMaxSize().background(colors.bgCanvas)) {
        Row(
            modifier = Modifier.fillMaxWidth().height(52.dp).background(colors.bgSurface).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(text = "团队", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.weight(1f))
            if (!state.isNonOwner) {
                Text("✨ 孵化", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent.copy(alpha = 0.14f)).clickable { genesisActions?.openSheet() }.padding(horizontal = 9.dp, vertical = 5.dp))
                Spacer(Modifier.width(6.dp))
            }
            if (!state.isSharedMember) {
                Text(if (segment == 0) "+ 拉群" else "+ 雇员工", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent).clickable { if (segment == 0) showCreateGroupSheet = true else showCreateAgentSheet = true }.padding(horizontal = 10.dp, vertical = 5.dp))
                Spacer(Modifier.width(8.dp))
                Text("Hub", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent.copy(alpha = 0.12f)).clickable { showHubSheet = true }.padding(horizontal = 10.dp, vertical = 5.dp))
                Spacer(Modifier.width(8.dp))
            }
            Text(text = state.workspaceName(state.selectedWorkspaceId), color = colors.inkSecondary, fontSize = 13.sp)
        }
        HairlineDivider()

        Box(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)
                .clip(RoundedCornerShape(10.dp)).background(colors.bgSecondaryFill).padding(3.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth()) {
                SegmentPill(title = "项目群聊 (${groups.size})", selected = segment == 0, modifier = Modifier.weight(1f), onClick = { segment = 0 })
                SegmentPill(title = "AI 员工 (${agents.size})", selected = segment == 1, modifier = Modifier.weight(1f), onClick = { segment = 1 })
            }
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (segment == 0) {
                if (groups.isEmpty()) {
                    item { EmptyTeamHint("当前空间暂无项目群聊") }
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
                    item { EmptyTeamHint("当前空间暂无已配置 AI 员工") }
                } else {
                    item {
                        InsetGroupedCard {
                            agents.forEachIndexed { idx, agent ->
                                val statusColor = if (agent.status == "running") colors.accent else colors.success
                                val sub = listOf(agent.role, agent.engine).filter { it.isNotBlank() }.joinToString(" · ").ifBlank { "AI 协作者" }
                                Row(
                                    modifier = Modifier.fillMaxWidth().height(60.dp)
                                        .combinedClickable(
                                            onClick = { if (state.isSharedMember) inspectingAgent = agent else onStartAgentDm(agent.id) },
                                            onLongClick = { inspectingAgent = agent }
                                        ).padding(horizontal = 14.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    SquircleAvatar(label = agent.name, seed = agent.id, size = 40.dp, cornerRadius = 10.dp, isSecretary = agent.isPlatformAdmin, badgeColor = statusColor)
                                    Spacer(Modifier.width(12.dp))
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(agent.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text(sub, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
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

    TeamTabSheets(
        state = state, agents = agents, genesisActions = genesisActions, agentControl = agentControl,
        inspectingAgent = inspectingAgent, onDismissInspect = { inspectingAgent = null }, onEditFromInspect = { editingAgentId = it },
        editingAgentId = editingAgentId, onDismissEditAgent = { editingAgentId = null },
        managingGroupId = managingGroupId, onDismissManageGroup = { managingGroupId = null },
        showHubSheet = showHubSheet, onDismissHub = { showHubSheet = false },
        showCreateAgentSheet = showCreateAgentSheet, onDismissCreateAgent = { showCreateAgentSheet = false },
        showCreateGroupSheet = showCreateGroupSheet, onDismissCreateGroup = { showCreateGroupSheet = false },
        onOpenGroupThread = onOpenGroupThread, onStartAgentDm = onStartAgentDm, onImportHubBundle = onImportHubBundle,
        onCreateAgent = onCreateAgent, onCreateGroup = onCreateGroup, onClearTeamCreateError = onClearTeamCreateError,
        onUpdateAgent = onUpdateAgent, onDeleteAgent = onDeleteAgent, onRenameGroup = onRenameGroup,
        onUpdateGroupMember = onUpdateGroupMember, onDeleteGroup = onDeleteGroup
    )
}
