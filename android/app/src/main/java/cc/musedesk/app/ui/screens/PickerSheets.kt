package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.parseHexColor
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun canManageWorkspaceInPicker(isSharedMember: Boolean, hasCallback: Boolean): Boolean =
    !isSharedMember && hasCallback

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
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            Text(
                text = "切换工作区",
                color = colors.inkPrimary,
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp)
            )
            if (canManageWorkspaceInPicker(isSharedMember, onCreateWorkspace != null) && onCreateWorkspace != null) {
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
                    onEdit = if (canManageWorkspaceInPicker(isSharedMember, onEditWorkspace != null) && onEditWorkspace != null) {
                        { onEditWorkspace(ws) }
                    } else null,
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
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 14.dp),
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
fun ThemePickerSheet(
    currentMode: ThemeMode,
    onSelect: (ThemeMode) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            Text(
                text = "选择外观主题",
                color = colors.inkPrimary,
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp)
            )
            listOf(ThemeMode.SYSTEM to "跟随系统", ThemeMode.LIGHT to "浅色模式", ThemeMode.DARK to "深色模式").forEachIndexed { idx, (mode, label) ->
                Row(
                    modifier = Modifier.fillMaxWidth().clickable { onSelect(mode); onDismiss() }.padding(horizontal = 20.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(label, color = colors.inkPrimary, fontSize = 15.sp, modifier = Modifier.weight(1f))
                    if (currentMode == mode) Icon(Icons.Rounded.Check, contentDescription = "已选中", tint = colors.accent)
                }
                if (idx < 2) HairlineDivider(startIndent = 20.dp)
            }
        }
    }
}
