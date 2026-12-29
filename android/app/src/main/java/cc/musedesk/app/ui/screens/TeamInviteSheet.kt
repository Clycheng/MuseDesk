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
import cc.musedesk.app.state.MuseDeskUiState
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
    onCreateInvite: (scopeType: String, scopeId: String, scopeName: String) -> Unit,
    onRevokeInvite: (String) -> Unit,
    onRemoveMember: (String) -> Unit,
    onCopiedToast: (String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    var scopeType by remember { mutableStateOf("workspace") }
    var selectedScopeId by remember(state.selectedWorkspaceId) {
        mutableStateOf(
            if (state.selectedWorkspaceId == "all") ProtocolParser.GENERAL_WORKSPACE_ID
            else state.selectedWorkspaceId
        )
    }

    LaunchedEffect(state.activeHostId) {
        onLoadAccess()
    }

    val workspaceChoices = remember(state.workspaces) {
        val base = listOf(ProtocolParser.GENERAL_WORKSPACE_ID to "通用空间")
        val extra = state.workspaces
            .filter { it.id != ProtocolParser.GENERAL_WORKSPACE_ID }
            .map { it.id to it.name }
        base + extra
    }
    val groupChoices = remember(state.threads) {
        state.threads.filter { it.type == "group" }.map { it.id to it.name }
    }
    val activeChoices = if (scopeType == "group" && groupChoices.isNotEmpty()) groupChoices else workspaceChoices
    val resolvedChoice = activeChoices.firstOrNull { it.first == selectedScopeId } ?: activeChoices.first()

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
            Text(
                text = "邀请成员与同群协作",
                color = colors.inkPrimary,
                fontSize = 18.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 4.dp)
            )
            Text(
                text = "成员默认按工作区隔离加入，仅可查看与对话，无法修改你的主机或审批高危操作。",
                color = colors.inkSecondary,
                fontSize = 13.sp,
                modifier = Modifier.padding(horizontal = 4.dp)
            )

            // Scope type selector
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.bgSecondaryFill)
                    .padding(3.dp)
            ) {
                ScopeTabButton(
                    label = "按工作区共享",
                    selected = scopeType == "workspace",
                    modifier = Modifier.weight(1f),
                    onClick = {
                        scopeType = "workspace"
                        selectedScopeId = workspaceChoices.first().first
                    }
                )
                ScopeTabButton(
                    label = "按单群共享",
                    selected = scopeType == "group",
                    modifier = Modifier.weight(1f),
                    onClick = {
                        if (groupChoices.isNotEmpty()) {
                            scopeType = "group"
                            selectedScopeId = groupChoices.first().first
                        }
                    }
                )
            }

            // Target list
            InsetGroupedCard {
                activeChoices.forEachIndexed { idx, (id, name) ->
                    val chosen = id == resolvedChoice.first
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { selectedScopeId = id }
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = name,
                            color = colors.inkPrimary,
                            fontSize = 15.sp,
                            modifier = Modifier.weight(1f)
                        )
                        if (chosen) {
                            Text("已选", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                    if (idx < activeChoices.lastIndex) HairlineDivider(startIndent = 14.dp)
                }
            }

            Button(
                onClick = { onCreateInvite(scopeType, resolvedChoice.first, resolvedChoice.second) },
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
                        text = "生成「${resolvedChoice.second}」邀请链接",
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
                                    text = "${if (m.scopeType == "group") "单群" else "工作区"} · ${m.scopeName}",
                                    color = colors.inkSecondary,
                                    fontSize = 12.sp
                                )
                            }
                            Text(
                                text = "移出",
                                color = colors.danger,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier
                                    .clickable { onRemoveMember(m.id) }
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
                                Text(inv.scopeName, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                                Text(
                                    text = "已使用 ${inv.usedCount}/${inv.maxUses}",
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
}

@Composable
private fun ScopeTabButton(
    label: String,
    selected: Boolean,
    modifier: Modifier,
    onClick: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Box(
        modifier = modifier
            .height(34.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) colors.bgSurface else Color.Transparent)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label,
            color = if (selected) colors.inkPrimary else colors.inkSecondary,
            fontSize = 13.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal
        )
    }
}
