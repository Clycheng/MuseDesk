package cc.musedesk.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.TeamInviteItem
import cc.musedesk.app.core.TeamMemberItem
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

/** Isolated tenants cannot have their shared scope edited; only shared-scope members allow scope changes. */
internal fun canEditMemberScope(member: TeamMemberItem): Boolean = !member.isIsolatedTenant

internal fun resolveMemberScopeLabel(member: TeamMemberItem): String = when {
    member.isIsolatedTenant -> "独立隔离区 · 零知情硬隔离"
    else -> {
        val kind = if (member.scopeType == "group") "共享单群" else "共享工作区"
        val target = member.scopeName.trim()
        if (target.isEmpty()) kind else "$kind · $target"
    }
}

@Composable
internal fun GeneratedInviteUrlCard(inviteUrl: String, onCopy: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("一次性邀请链接（请直接发给协作者）", color = colors.inkSecondary, fontSize = 12.sp)
            Text(
                text = inviteUrl,
                color = colors.accent,
                fontSize = 13.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
            Button(
                onClick = onCopy,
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

@Composable
internal fun TeamMembersListSection(
    members: List<TeamMemberItem>,
    maxMembers: Int,
    onEditScope: (TeamMemberItem) -> Unit,
    onRemoveMember: (TeamMemberItem) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Text(
        text = "已加入成员 (${members.size} / $maxMembers)",
        color = colors.inkSecondary,
        fontSize = 13.sp,
        modifier = Modifier.padding(horizontal = 4.dp)
    )
    InsetGroupedCard {
        if (members.isEmpty()) {
            Text("暂无已加入成员", color = colors.inkSecondary, fontSize = 14.sp, modifier = Modifier.padding(14.dp))
        } else {
            members.forEachIndexed { idx, m ->
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(m.memberName, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                        Text(
                            text = resolveMemberScopeLabel(m),
                            color = if (m.isIsolatedTenant) colors.accent else colors.inkSecondary,
                            fontSize = 12.sp
                        )
                    }
                    if (canEditMemberScope(m)) {
                        Text(
                            text = "改范围",
                            color = colors.accent,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.clickable { onEditScope(m) }.padding(horizontal = 8.dp, vertical = 4.dp)
                        )
                    }
                    Text(
                        text = "移出",
                        color = colors.danger,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier.clickable { onRemoveMember(m) }.padding(horizontal = 8.dp, vertical = 4.dp)
                    )
                }
                if (idx < members.lastIndex) HairlineDivider(startIndent = 14.dp)
            }
        }
    }
}

@Composable
internal fun TeamActiveInvitesSection(
    invites: List<TeamInviteItem>,
    onRevokeInvite: (String) -> Unit
) {
    if (invites.isEmpty()) return
    val colors = LocalMuseDeskColors.current
    Text(
        text = "有效邀请链接 (${invites.size})",
        color = colors.inkSecondary,
        fontSize = 13.sp,
        modifier = Modifier.padding(horizontal = 4.dp)
    )
    InsetGroupedCard {
        invites.forEachIndexed { idx, inv ->
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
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
                    modifier = Modifier.clickable { onRevokeInvite(inv.id) }.padding(horizontal = 8.dp, vertical = 4.dp)
                )
            }
            if (idx < invites.lastIndex) HairlineDivider(startIndent = 14.dp)
        }
    }
}
