package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TeamManagementHelper
import cc.musedesk.app.core.TeamMemberItem
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceCreateHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TeamInviteSheet(
    state: MuseDeskUiState,
    onDismiss: () -> Unit,
    onLoadAccess: () -> Unit,
    onCreateInvite: (scopeType: String, scopeId: String, scopeName: String, accessMode: String) -> Unit,
    onRevokeInvite: (String) -> Unit,
    onRemoveMember: (memberId: String, wipeTenantData: Boolean) -> Unit,
    onUpdateMemberScope: (memberId: String, scopeType: String, scopeId: String, scopeName: String, onResult: (Boolean, String) -> Unit) -> Unit,
    onCreateWorkspace: (name: String, switchActive: Boolean) -> String?,
    onCopiedToast: (String) -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    var accessMode by remember { mutableStateOf(TEAM_ACCESS_MODE_ISOLATED_TENANT) }
    var scopeType by remember { mutableStateOf("workspace") }
    var selectedScopeId by remember(state.selectedWorkspaceId) { mutableStateOf(if (state.selectedWorkspaceId == "all") ProtocolParser.GENERAL_WORKSPACE_ID else state.selectedWorkspaceId) }
    var editingMember by remember { mutableStateOf<TeamMemberItem?>(null) }
    var editSubmitting by remember { mutableStateOf(false) }
    var editError by remember { mutableStateOf("") }
    var removingMember by remember { mutableStateOf<TeamMemberItem?>(null) }
    var handledCreatedReqId by remember { mutableStateOf(state.lastCreatedWorkspaceReqId) }
    LaunchedEffect(state.activeHostId) { onLoadAccess() }
    LaunchedEffect(state.lastCreatedWorkspaceReqId) {
        WorkspaceCreateHelper.resolveInviteScopeAutoSelect(handledCreatedReqId, state.lastCreatedWorkspaceReqId, state.lastCreatedWorkspaceId)?.let { newWsId ->
            handledCreatedReqId = state.lastCreatedWorkspaceReqId; scopeType = "workspace"; selectedScopeId = newWsId
        }
    }

    val workspaceChoices = remember(state.workspaces) { TeamManagementHelper.buildWorkspaceScopeOptions(state.workspaces) }
    val groupChoices = remember(state.threads) { TeamManagementHelper.buildGroupScopeOptions(state.threads) }
    val activeChoices = if (scopeType == "group" && groupChoices.isNotEmpty()) groupChoices else workspaceChoices
    val resolvedChoice = activeChoices.firstOrNull { it.id == selectedScopeId } ?: activeChoices.first()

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
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("团队管理中心", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    text = "${state.teamMembers.size} / ${state.teamMaxMembers} 席",
                    color = colors.accent,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 8.dp, vertical = 3.dp)
                )
            }
            Text(
                text = "支持邀请成员加入独立零知情隔离区（推荐），或仅共享指定工作区/群聊。",
                color = colors.inkSecondary,
                fontSize = 13.sp,
                modifier = Modifier.padding(horizontal = 4.dp)
            )

            TeamInviteModeSection(
                accessMode = accessMode,
                scopeType = scopeType,
                workspaceChoices = workspaceChoices,
                groupChoices = groupChoices,
                activeChoices = activeChoices,
                resolvedChoice = resolvedChoice,
                workspaceCreating = state.workspaceCreating,
                workspaceCreateError = state.workspaceCreateError,
                settledWorkspaceReqId = state.lastCreatedWorkspaceReqId,
                onSelectAccessMode = { accessMode = it },
                onSelectScopeType = { nextType, nextId -> scopeType = nextType; selectedScopeId = nextId },
                onSelectScopeId = { selectedScopeId = it },
                onCreateWorkspace = { name -> onCreateWorkspace(name, false) }
            )

            val isIsolatedInvite = accessMode == TEAM_ACCESS_MODE_ISOLATED_TENANT
            Button(
                onClick = { onCreateInvite(scopeType, resolvedChoice.id, resolvedChoice.name, accessMode) },
                enabled = !state.teamLoading,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(46.dp)
            ) {
                if (state.teamLoading) {
                    CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                } else {
                    Text(
                        text = if (isIsolatedInvite) "生成独立隔离区邀请链接" else "生成「${resolvedChoice.name}」邀请链接",
                        color = Color.White,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            if (state.lastCreatedInviteUrl.isNotBlank()) {
                InsetGroupedCard {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("一次性邀请链接（请直接发给协作者）", color = colors.inkSecondary, fontSize = 12.sp)
                        Text(
                            text = state.lastCreatedInviteUrl,
                            color = colors.accent,
                            fontSize = 13.sp,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Button(
                            onClick = {
                                clipboard.setText(AnnotatedString(state.lastCreatedInviteUrl))
                                onCopiedToast("邀请链接已复制")
                            },
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = colors.bgSecondaryFill,
                                contentColor = colors.inkPrimary
                            ),
                            elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("复制链接", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }

            // Active members
            Text(
                text = "已加入成员 (${state.teamMembers.size} / ${state.teamMaxMembers})",
                color = colors.inkSecondary,
                fontSize = 13.sp,
                modifier = Modifier.padding(horizontal = 4.dp)
            )
            InsetGroupedCard {
                if (state.teamMembers.isEmpty()) {
                    Text(
                        text = "暂无已加入成员",
                        color = colors.inkSecondary,
                        fontSize = 14.sp,
                        modifier = Modifier.padding(14.dp)
                    )
                } else {
                    state.teamMembers.forEachIndexed { idx, m ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(m.memberName, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                                Text(
                                    text = if (m.isIsolatedTenant) "独立隔离区 · 零知情硬隔离" else "${if (m.scopeType == "group") "共享单群" else "共享工作区"} · ${m.scopeName}",
                                    color = if (m.isIsolatedTenant) colors.accent else colors.inkSecondary,
                                    fontSize = 12.sp
                                )
                            }
                            if (!m.isIsolatedTenant) {
                                Text(
                                    text = "改范围",
                                    color = colors.accent,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Medium,
                                    modifier = Modifier
                                        .clickable { editSubmitting = false; editError = ""; editingMember = m }
                                        .padding(horizontal = 8.dp, vertical = 4.dp)
                                )
                            }
                            Text(
                                text = "移出",
                                color = colors.danger,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier
                                    .clickable { removingMember = m }
                                    .padding(horizontal = 8.dp, vertical = 4.dp)
                            )
                        }
                        if (idx < state.teamMembers.lastIndex) HairlineDivider(startIndent = 14.dp)
                    }
                }
            }

            if (state.teamInvites.isNotEmpty()) {
                Text(
                    text = "有效邀请链接 (${state.teamInvites.size})",
                    color = colors.inkSecondary,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(horizontal = 4.dp)
                )
                InsetGroupedCard {
                    state.teamInvites.forEachIndexed { idx, inv ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = if (inv.isIsolatedTenant) "独立零知情隔离区" else inv.scopeName,
                                    color = colors.inkPrimary,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Medium
                                )
                                Text(
                                    text = "${if (inv.isIsolatedTenant) "独立隔离区" else "共享范围"} · 已使用 ${inv.usedCount}/${inv.maxUses}",
                                    color = colors.inkSecondary,
                                    fontSize = 12.sp
                                )
                            }
                            Text(
                                text = "撤销",
                                color = colors.danger,
                                fontSize = 13.sp,
                                modifier = Modifier
                                    .clickable { onRevokeInvite(inv.id) }
                                    .padding(horizontal = 8.dp, vertical = 4.dp)
                            )
                        }
                        if (idx < state.teamInvites.lastIndex) HairlineDivider(startIndent = 14.dp)
                    }
                }
            }
        }
    }

    editingMember?.let { target ->
        EditTeamMemberScopeDialog(
            member = target,
            workspaceOptions = workspaceChoices,
            groupOptions = groupChoices,
            loading = editSubmitting || state.teamLoading,
            errorText = editError,
            onConfirm = { stype, sid, sname ->
                editSubmitting = true
                editError = ""
                onUpdateMemberScope(target.id, stype, sid, sname) { ok, err ->
                    editSubmitting = false
                    if (ok) {
                        editingMember = null
                        editError = ""
                    } else {
                        editError = err.ifBlank { "更新授权范围失败，请稍后重试" }
                    }
                }
            },
            onDismiss = { if (!editSubmitting) { editingMember = null; editError = "" } }
        )
    }

    removingMember?.let { target ->
        ConfirmRemoveMemberDialog(
            member = target,
            loading = state.teamLoading,
            onConfirm = { wipeData ->
                removingMember = null
                onRemoveMember(target.id, wipeData)
            },
            onDismiss = { removingMember = null }
        )
    }
}
