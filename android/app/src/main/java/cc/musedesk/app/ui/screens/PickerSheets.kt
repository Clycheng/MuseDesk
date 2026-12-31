package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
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
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.parseHexColor
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspacePickerSheet(
    workspaces: List<WorkspaceSummary>,
    selectedWorkspaceId: String,
    isSharedMember: Boolean = false,
    workspaceCreating: Boolean = false,
    workspaceCreateError: String = "",
    lastCreatedWorkspaceReqId: String = "",
    onCreateWorkspace: ((String, Boolean) -> String?)? = null,
    onEditWorkspace: ((WorkspaceSummary) -> Unit)? = null,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            Text(
                text = "切换工作区",
                color = colors.inkPrimary,
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp)
            )
            if (!isSharedMember && onCreateWorkspace != null) {
                QuickWorkspaceInlineForm(
                    triggerLabel = "+ 新建空间",
                    creating = workspaceCreating,
                    errorText = workspaceCreateError,
                    settledRequestId = lastCreatedWorkspaceReqId,
                    onCreate = { name -> onCreateWorkspace(name, true) },
                    onCreated = { onDismiss() },
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)
                )
            }
            WorkspaceOptionRow(
                title = "全部空间",
                subtitle = "汇总展示所有项目群聊与全局秘书",
                dotColor = colors.accent,
                selected = selectedWorkspaceId == "all",
                onClick = { onSelect("all"); onDismiss() }
            )
            HairlineDivider(startIndent = 48.dp)
            WorkspaceOptionRow(
                title = "通用空间",
                subtitle = "全局对话与日常助手",
                dotColor = Color(0xFF5856D6),
                selected = selectedWorkspaceId == ProtocolParser.GENERAL_WORKSPACE_ID,
                onClick = { onSelect(ProtocolParser.GENERAL_WORKSPACE_ID); onDismiss() }
            )
            for (ws in workspaces) {
                if (ws.id == ProtocolParser.GENERAL_WORKSPACE_ID) continue
                HairlineDivider(startIndent = 48.dp)
                WorkspaceOptionRow(
                    title = ws.name,
                    subtitle = ws.rootPath.ifBlank { "独立硬隔离空间" },
                    dotColor = parseHexColor(ws.accentColor, colors.accent),
                    selected = selectedWorkspaceId == ws.id,
                    onEdit = if (!isSharedMember && onEditWorkspace != null) { { onEditWorkspace(ws) } } else null,
                    onClick = { onSelect(ws.id); onDismiss() }
                )
            }
        }
    }
}

@Composable
private fun WorkspaceOptionRow(
    title: String,
    subtitle: String,
    dotColor: Color,
    selected: Boolean,
    onEdit: (() -> Unit)? = null,
    onClick: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(modifier = Modifier.size(12.dp).clip(CircleShape).background(dotColor))
        Spacer(Modifier.width(14.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.Medium)
            Text(subtitle, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (onEdit != null) {
            IconButton(onClick = onEdit, modifier = Modifier.size(34.dp)) {
                Icon(Icons.Rounded.Edit, contentDescription = "编辑工作区配置", tint = colors.inkSecondary, modifier = Modifier.size(17.dp))
            }
        }
        if (selected) Icon(Icons.Rounded.Check, contentDescription = "已选中", tint = colors.accent)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HostPickerSheet(
    hosts: List<HostSummary>,
    activeHostId: String,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val hostManage = LocalHostManageActions.current
    val manageState = hostManage?.manageState?.collectAsState()?.value
    var showPairSheet by remember { mutableStateOf(false) }
    var showJoinInviteSheet by remember { mutableStateOf(false) }
    var confirmUnbindHost by remember { mutableStateOf<HostSummary?>(null) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("选择主机", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                if (hostManage != null) {
                    TextButton(onClick = { showJoinInviteSheet = true }) {
                        Text("加入团队", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }
                    TextButton(onClick = { showPairSheet = true }) {
                        Text("+ 配对电脑", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }
            if (hosts.isEmpty()) {
                Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 14.dp)) {
                    Text("当前账号下暂无可用主机", color = colors.inkSecondary, fontSize = 14.sp)
                    if (hostManage != null) {
                        TextButton(onClick = { showPairSheet = true }) {
                            Text("立即生成配对码接入新电脑 ›", color = colors.accent, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        }
                        TextButton(onClick = { showJoinInviteSheet = true }) {
                            Text("粘贴团队邀请链接加入他人主机 ›", color = colors.accent, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            } else {
                hosts.forEachIndexed { idx, h ->
                    Row(
                        modifier = Modifier.fillMaxWidth().clickable { onDismiss(); onSelect(h.id) }.padding(horizontal = 20.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(modifier = Modifier.size(9.dp).clip(CircleShape).background(if (h.isOnline) colors.success else colors.inkTertiary))
                        Spacer(Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(h.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                            val sub = when {
                                h.isIsolatedTenant -> "独立零知情隔离区 · ${h.ownerName.ifBlank { "团队主机" }}"
                                h.isSharedMember -> "受邀协作 · ${h.sharedScope?.scopeName.orEmpty().ifBlank { h.ownerName }}"
                                else -> if (h.isOnline) "我的主机 · 在线" else "我的主机 · 离线"
                            }
                            Text(sub, color = colors.inkSecondary, fontSize = 12.sp)
                        }
                        if (!h.isNonOwner && hostManage != null) {
                            TextButton(enabled = manageState?.unbindingHostId.isNullOrBlank(), onClick = { confirmUnbindHost = h }) {
                                Text("解绑", color = colors.danger, fontSize = 12.sp)
                            }
                        }
                        if (h.id == activeHostId) Icon(Icons.Rounded.Check, contentDescription = "当前主机", tint = colors.accent)
                    }
                    if (idx < hosts.lastIndex) HairlineDivider(startIndent = 42.dp)
                }
            }
        }
    }

    if (showPairSheet && hostManage != null) {
        PairHostSheet(actions = hostManage, onDismiss = {
            showPairSheet = false
            if (hostManage.manageState.value.pairedHostName.isNotBlank()) onDismiss()
        })
    }
    if (showJoinInviteSheet && hostManage != null) {
        JoinTeamInviteSheet(actions = hostManage, onDismiss = {
            showJoinInviteSheet = false
            if (hostManage.manageState.value.joinedHostName.isNotBlank()) onDismiss()
        })
    }
    val target = confirmUnbindHost
    if (target != null && !target.isNonOwner && hostManage != null) {
        HostUnbindConfirmDialog(
            host = target,
            unbinding = manageState?.unbindingHostId == target.id,
            onConfirm = { hostManage.unbindHost(target.id) { ok, _ -> confirmUnbindHost = null; if (ok) onDismiss() } },
            onDismiss = { confirmUnbindHost = null }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThemePickerSheet(
    currentMode: ThemeMode,
    onSelect: (ThemeMode) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            Text(
                text = "选择外观主题",
                color = colors.inkPrimary,
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp)
            )
            listOf(
                ThemeMode.SYSTEM to "跟随系统",
                ThemeMode.LIGHT to "浅色模式",
                ThemeMode.DARK to "深色模式"
            ).forEachIndexed { idx, (mode, label) ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onSelect(mode); onDismiss() }
                        .padding(horizontal = 20.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(label, color = colors.inkPrimary, fontSize = 15.sp, modifier = Modifier.weight(1f))
                    if (currentMode == mode) {
                        Icon(Icons.Rounded.Check, contentDescription = "已选中", tint = colors.accent)
                    }
                }
                if (idx < 2) HairlineDivider(startIndent = 20.dp)
            }
        }
    }
}
