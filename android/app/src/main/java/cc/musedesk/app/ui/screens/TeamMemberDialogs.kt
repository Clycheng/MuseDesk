package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import cc.musedesk.app.core.TeamMemberItem
import cc.musedesk.app.core.TeamScopeOption
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
fun EditTeamMemberScopeDialog(
    member: TeamMemberItem,
    workspaceOptions: List<TeamScopeOption>,
    groupOptions: List<TeamScopeOption>,
    loading: Boolean,
    errorText: String = "",
    onConfirm: (scopeType: String, scopeId: String, scopeName: String) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    var scopeType by remember(member.id) {
        mutableStateOf(if (member.scopeType == "group" && groupOptions.isNotEmpty()) "group" else "workspace")
    }
    var selectedId by remember(member.id) { mutableStateOf(member.scopeId) }
    val activeOptions = if (scopeType == "group" && groupOptions.isNotEmpty()) groupOptions else workspaceOptions
    val resolved = activeOptions.firstOrNull { it.id == selectedId } ?: activeOptions.firstOrNull()
    val unchanged = resolved != null && scopeType == member.scopeType && resolved.id == member.scopeId

    AlertDialog(
        onDismissRequest = { if (!loading) onDismiss() },
        containerColor = colors.bgElevated,
        title = { Text("调整授权范围 · ${member.memberName}", color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("保存后对方将自动重连并立即按新范围生效。", color = colors.inkSecondary, fontSize = 12.sp)
                Row(
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgSecondaryFill).padding(3.dp)
                ) {
                    DialogScopePill("工作区", scopeType == "workspace", !loading, Modifier.weight(1f)) {
                        scopeType = "workspace"
                        selectedId = workspaceOptions.firstOrNull()?.id.orEmpty()
                    }
                    DialogScopePill("单群", scopeType == "group", !loading && groupOptions.isNotEmpty(), Modifier.weight(1f)) {
                        if (groupOptions.isNotEmpty()) {
                            scopeType = "group"
                            selectedId = groupOptions.first().id
                        }
                    }
                }
                Column(
                    modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp).clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).verticalScroll(rememberScrollState())
                ) {
                    if (activeOptions.isEmpty()) {
                        Text("暂无可选范围", color = colors.inkTertiary, fontSize = 13.sp, modifier = Modifier.padding(12.dp))
                    } else {
                        activeOptions.forEachIndexed { idx, opt ->
                            val picked = resolved?.id == opt.id
                            Row(
                                modifier = Modifier.fillMaxWidth().clickable(enabled = !loading) { selectedId = opt.id }.padding(horizontal = 12.dp, vertical = 11.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(opt.name, color = colors.inkPrimary, fontSize = 14.sp, modifier = Modifier.weight(1f))
                                if (picked) Text("已选", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            }
                            if (idx < activeOptions.lastIndex) HairlineDivider(startIndent = 12.dp)
                        }
                    }
                }
                if (errorText.isNotBlank()) {
                    Text(
                        text = errorText,
                        color = colors.danger,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(colors.danger.copy(alpha = 0.1f)).padding(horizontal = 10.dp, vertical = 7.dp)
                    )
                }
            }
        },
        confirmButton = {
            val canSave = !loading && resolved != null && !unchanged
            TextButton(enabled = canSave, onClick = { resolved?.let { onConfirm(scopeType, it.id, it.name) } }) {
                Text(if (loading) "保存中…" else "保存范围", color = if (canSave) colors.accent else colors.inkTertiary, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(enabled = !loading, onClick = onDismiss) { Text("取消", color = colors.inkSecondary) }
        }
    )
}

@Composable
fun ConfirmRemoveMemberDialog(
    member: TeamMemberItem,
    loading: Boolean,
    onConfirm: (wipeTenantData: Boolean) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    var wipeTenantData by remember(member.id) { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!loading) onDismiss() },
        containerColor = colors.bgElevated,
        title = { Text("确认移出「${member.memberName}」？", color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = if (member.isIsolatedTenant) {
                        "移出后将立即断开对方连接并收回独立隔离区访问权限；如需再次加入可重新生成邀请链接。"
                    } else {
                        "移出后将立即断开对方连接，收回「${member.scopeName}」访问权限；如需再次协作可重新生成邀请链接。"
                    },
                    color = colors.inkSecondary, fontSize = 13.sp, lineHeight = 19.sp
                )
                if (member.isIsolatedTenant) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(colors.bgCanvas)
                            .clickable(enabled = !loading) { wipeTenantData = !wipeTenantData }
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(checked = wipeTenantData, enabled = !loading, onCheckedChange = { wipeTenantData = it })
                        Text("同时清空该成员独立隔离区数据（不可恢复）", color = colors.inkPrimary, fontSize = 13.sp)
                    }
                    if (wipeTenantData) {
                        Text(
                            text = "高危提示：将永久删除该成员在宿主机上的隔离数据库、文件目录与历史记录，且无法找回。",
                            color = colors.danger,
                            fontSize = 12.sp,
                            lineHeight = 17.sp,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(colors.danger.copy(alpha = 0.1f))
                                .padding(horizontal = 10.dp, vertical = 7.dp)
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = !loading, onClick = { onConfirm(member.isIsolatedTenant && wipeTenantData) }) {
                Text(if (member.isIsolatedTenant && wipeTenantData) "确认移出并清空" else "确认移出", color = colors.danger, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(enabled = !loading, onClick = onDismiss) { Text("取消", color = colors.inkSecondary) }
        }
    )
}

@Composable
private fun DialogScopePill(label: String, selected: Boolean, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Box(
        modifier = modifier.height(32.dp).clip(RoundedCornerShape(8.dp)).background(if (selected) colors.bgSurface else Color.Transparent).clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Text(label, color = if (selected) colors.inkPrimary else colors.inkSecondary, fontSize = 13.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
    }
}
