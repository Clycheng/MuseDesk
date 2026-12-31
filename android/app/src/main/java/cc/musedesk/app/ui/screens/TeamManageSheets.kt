package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.state.AgentAdminStyleHelper
import cc.musedesk.app.state.AgentControlHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.TeamCreateHelper
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

/** Platform secretary is a resident system agent and cannot be deleted. */
internal fun canDeleteManagedAgent(agent: AgentSummary): Boolean = !agent.isPlatformAdmin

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
                state = state, agent = agent, selectedWorkspacePath = selectedWsPath,
                initialWorkspacePath = initialWsPath, onSelectWorkspacePath = { selectedWsPath = it }, onAdminUpdated = onDismiss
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
            if (!canDeleteManagedAgent(agent)) {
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
