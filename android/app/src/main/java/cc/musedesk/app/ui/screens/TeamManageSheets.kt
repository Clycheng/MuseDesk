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
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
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
import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.state.AgentAdminStyleHelper
import cc.musedesk.app.state.AgentControlHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.TeamCreateHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EditAgentSheet(
    state: MuseDeskUiState,
    agent: AgentSummary,
    onLoadEngines: () -> Unit,
    onUpdate: (agentId: String, name: String, role: String) -> Unit,
    onSwitchEngine: (agentId: String, engine: String) -> Unit,
    onSetPermission: (agentId: String, permissionMode: String) -> Unit,
    onDelete: (agentId: String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedScopeMember) return
    val colors = LocalMuseDeskColors.current
    val adminStyleActions = LocalAgentAdminStyleActions.current
    var name by remember(agent.id) { mutableStateOf(agent.name) }
    var role by remember(agent.id) { mutableStateOf(agent.role) }
    var selectedEngine by remember(agent.id, agent.engine) { mutableStateOf(agent.engine) }
    var selectedPerm by remember(agent.id, agent.permissionMode) { mutableStateOf(AgentControlHelper.normalizePermissionMode(agent.permissionMode)) }
    val initialWsPath = remember(agent.id, agent.workspacePath, state.workspaces) {
        AgentAdminStyleHelper.resolveInitialWorkspacePath(agent, state.workspaces)
    }
    var selectedWsPath by remember(agent.id, initialWsPath) { mutableStateOf(initialWsPath) }
    var confirmDelete by remember(agent.id) { mutableStateOf(false) }
    LaunchedEffect(agent.id) { onLoadEngines() }
    val engines = remember(state.availableEngines, state.accessRole, state.accessMode) { AgentControlHelper.visibleEnginesForState(state) }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.bgCanvas, dragHandle = { SheetHandleBar() }) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).navigationBarsPadding().padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text("管理 AI 员工", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("员工名称") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(value = role, onValueChange = { role = it }, label = { Text("岗位职责") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TeamCreateHelper.ROLE_PRESETS.forEach { preset ->
                    val selected = role == preset
                    Text(
                        preset, color = if (selected) Color.White else colors.inkPrimary, fontSize = 12.sp,
                        modifier = Modifier.clip(RoundedCornerShape(14.dp)).background(if (selected) colors.accent else colors.bgSecondaryFill)
                            .clickable { role = preset }.padding(horizontal = 10.dp, vertical = 6.dp)
                    )
                }
            }
            Text("AI 引擎", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            if (engines.isEmpty()) {
                Text(
                    if (state.isIsolatedTenant) "当前暂无可用的宿主代理 API 引擎（隔离区不开放内置 CLI）" else "正在加载可用引擎（当前：${agent.engine.ifBlank { "默认" }}）",
                    color = colors.inkSecondary, fontSize = 12.sp
                )
            } else {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    engines.forEach { opt ->
                        val selected = selectedEngine == opt.id
                        Text(
                            opt.displayName, color = if (selected) Color.White else colors.inkPrimary, fontSize = 12.sp,
                            modifier = Modifier.clip(RoundedCornerShape(14.dp)).background(if (selected) colors.accent else colors.bgSecondaryFill)
                                .clickable { selectedEngine = opt.id }.padding(horizontal = 10.dp, vertical = 6.dp)
                        )
                    }
                }
            }
            Text("执行权限", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AgentControlHelper.PERMISSION_OPTIONS.forEach { (mode, label) ->
                    val selected = selectedPerm == mode
                    Text(
                        label, color = if (selected) Color.White else colors.inkPrimary, fontSize = 12.sp,
                        modifier = Modifier.clip(RoundedCornerShape(14.dp)).background(if (selected) colors.accent else colors.bgSecondaryFill)
                            .clickable { selectedPerm = mode }.padding(horizontal = 10.dp, vertical = 6.dp)
                    )
                }
            }
            AgentWorkspaceAndAdminSection(
                state = state,
                agent = agent,
                selectedWorkspacePath = selectedWsPath,
                initialWorkspacePath = initialWsPath,
                onSelectWorkspacePath = { selectedWsPath = it },
                onAdminUpdated = onDismiss
            )
            Button(
                onClick = {
                    if (name.trim() != agent.name || role.trim() != agent.role) onUpdate(agent.id, name, role)
                    if (selectedEngine.isNotBlank() && selectedEngine != agent.engine) onSwitchEngine(agent.id, selectedEngine)
                    if (selectedPerm != AgentControlHelper.normalizePermissionMode(agent.permissionMode)) onSetPermission(agent.id, selectedPerm)
                    if (AgentAdminStyleHelper.normalizePath(selectedWsPath) != AgentAdminStyleHelper.normalizePath(initialWsPath)) {
                        adminStyleActions?.setAgentWorkspace(agent.id, selectedWsPath)
                    }
                    onDismiss()
                },
                enabled = name.trim().isNotEmpty(),
                modifier = Modifier.fillMaxWidth().height(46.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
            ) { Text("保存修改", fontSize = 15.sp, fontWeight = FontWeight.Medium) }
            if (agent.isPlatformAdmin) {
                Text("平台秘书为系统常驻角色，不可直接删除。", color = colors.inkSecondary, fontSize = 12.sp)
            } else if (!confirmDelete) {
                OutlinedButton(onClick = { confirmDelete = true }, modifier = Modifier.fillMaxWidth().height(44.dp), shape = RoundedCornerShape(12.dp)) {
                    Text("删除该 AI 员工", color = colors.danger, fontSize = 14.sp)
                }
            } else {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = { confirmDelete = false }, modifier = Modifier.weight(1f)) { Text("取消") }
                    Button(onClick = { onDelete(agent.id); onDismiss() }, modifier = Modifier.weight(1f), colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = Color.White)) {
                        Text("确认永久删除")
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ManageGroupSheet(
    state: MuseDeskUiState,
    group: ThreadSummary,
    scopedAgents: List<AgentSummary>,
    onRename: (threadId: String, newName: String) -> Unit,
    onUpdateMember: (threadId: String, action: String, agentId: String) -> Unit,
    onDeleteGroup: (threadId: String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedScopeMember) return
    val colors = LocalMuseDeskColors.current
    var groupName by remember(group.id, group.name) { mutableStateOf(group.name) }
    var confirmDelete by remember(group.id) { mutableStateOf(false) }
    val memberSet = remember(group.members) { group.members.toSet() }
    val agentById = remember(state.agents) { state.agents.associateBy { it.id } }
    val addableAgents = remember(scopedAgents, memberSet) { scopedAgents.filterNot { memberSet.contains(it.id) } }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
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
            Text("管理协作群聊", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = groupName,
                    onValueChange = { groupName = it },
                    label = { Text("群聊名称") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                Button(
                    onClick = { onRename(group.id, groupName) },
                    enabled = groupName.trim().isNotEmpty() && groupName.trim() != group.name,
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
                ) {
                    Text("改名", fontSize = 13.sp)
                }
            }

            Text("当前群成员（${group.members.size} 人）", color = colors.inkSecondary, fontSize = 12.sp)
            InsetGroupedCard {
                group.members.forEachIndexed { idx, mid ->
                    val ag = agentById[mid]
                    val isLead = mid == group.leadAgentId
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        SquircleAvatar(label = ag?.name ?: mid, seed = mid, size = 34.dp, isSecretary = ag?.isPlatformAdmin == true)
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(ag?.name ?: mid, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(if (isLead) "当前组长" else (ag?.role.orEmpty().ifBlank { "群成员" }), color = if (isLead) colors.accent else colors.inkSecondary, fontSize = 11.sp)
                        }
                        if (!isLead) {
                            Text(
                                text = "设组长",
                                color = colors.accent,
                                fontSize = 12.sp,
                                modifier = Modifier.clickable { onUpdateMember(group.id, "setLead", mid) }.padding(horizontal = 6.dp, vertical = 4.dp)
                            )
                            Text(
                                text = "移出",
                                color = colors.danger,
                                fontSize = 12.sp,
                                modifier = Modifier.clickable { onUpdateMember(group.id, "remove", mid) }.padding(horizontal = 6.dp, vertical = 4.dp)
                            )
                        }
                    }
                    if (idx < group.members.lastIndex) HairlineDivider(startIndent = 56.dp)
                }
            }

            if (addableAgents.isNotEmpty()) {
                Text("拉入当前空间其他 AI 员工", color = colors.inkSecondary, fontSize = 12.sp)
                InsetGroupedCard {
                    addableAgents.forEachIndexed { idx, ag ->
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            SquircleAvatar(label = ag.name, seed = ag.id, size = 32.dp, isSecretary = ag.isPlatformAdmin)
                            Spacer(Modifier.width(10.dp))
                            Text(ag.name, color = colors.inkPrimary, fontSize = 14.sp, modifier = Modifier.weight(1f))
                            Text(
                                text = "+ 拉入",
                                color = colors.accent,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier.clickable { onUpdateMember(group.id, "add", ag.id) }.padding(horizontal = 8.dp, vertical = 4.dp)
                            )
                        }
                        if (idx < addableAgents.lastIndex) HairlineDivider(startIndent = 54.dp)
                    }
                }
            }

            if (!confirmDelete) {
                OutlinedButton(
                    onClick = { confirmDelete = true },
                    modifier = Modifier.fillMaxWidth().height(44.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Text("解散该协作群聊", color = colors.danger, fontSize = 14.sp)
                }
            } else {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = { confirmDelete = false }, modifier = Modifier.weight(1f)) {
                        Text("取消")
                    }
                    Button(
                        onClick = { onDeleteGroup(group.id); onDismiss() },
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = Color.White)
                    ) {
                        Text("确认永久解散")
                    }
                }
            }
        }
    }
}
