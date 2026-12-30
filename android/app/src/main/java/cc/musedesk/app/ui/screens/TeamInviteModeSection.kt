package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.TeamScopeOption
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

/**
 * Dual-mode team invitation selector (`US-03T3`):
 * defaults to `isolated_tenant` (zero-knowledge independent tenant sandbox) while
 * preserving `shared_scope` workspace/group invite selection and inline workspace creation.
 */
@Composable
fun TeamInviteModeSection(
    accessMode: String,
    scopeType: String,
    workspaceChoices: List<TeamScopeOption>,
    groupChoices: List<TeamScopeOption>,
    activeChoices: List<TeamScopeOption>,
    resolvedChoice: TeamScopeOption,
    workspaceCreating: Boolean,
    workspaceCreateError: String,
    settledWorkspaceReqId: String,
    onSelectAccessMode: (String) -> Unit,
    onSelectScopeType: (String, String) -> Unit,
    onSelectScopeId: (String) -> Unit,
    onCreateWorkspace: (String) -> String?
) {
    val colors = LocalMuseDeskColors.current
    val isIsolated = accessMode == TEAM_ACCESS_MODE_ISOLATED_TENANT

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(colors.bgSecondaryFill)
            .padding(3.dp)
    ) {
        InvitePillTab(
            label = "独立零知情隔离区",
            selected = isIsolated,
            modifier = Modifier.weight(1f),
            onClick = { onSelectAccessMode(TEAM_ACCESS_MODE_ISOLATED_TENANT) }
        )
        InvitePillTab(
            label = "共享指定空间/群",
            selected = !isIsolated,
            modifier = Modifier.weight(1f),
            onClick = { onSelectAccessMode(TEAM_ACCESS_MODE_SHARED_SCOPE) }
        )
    }

    if (isIsolated) {
        InsetGroupedCard {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("推荐 · 物理级零知情硬隔离", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    text = "对方拥有独立的数据库、文件目录与员工空间，互不可见数据与对话；仅复用你主机已配置的 API 引擎算力，无法触碰本机 CLI/Shell 或主机设置。",
                    color = colors.inkSecondary,
                    fontSize = 12.sp,
                    lineHeight = 18.sp
                )
            }
        }
        return
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(colors.bgSecondaryFill)
            .padding(3.dp)
    ) {
        InvitePillTab(
            label = "按工作区共享",
            selected = scopeType == "workspace",
            modifier = Modifier.weight(1f),
            onClick = { onSelectScopeType("workspace", workspaceChoices.first().id) }
        )
        InvitePillTab(
            label = "按单群共享",
            selected = scopeType == "group",
            modifier = Modifier.weight(1f),
            onClick = {
                if (groupChoices.isNotEmpty()) onSelectScopeType("group", groupChoices.first().id)
            }
        )
    }

    InsetGroupedCard {
        activeChoices.forEachIndexed { idx, opt ->
            val chosen = opt.id == resolvedChoice.id
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { onSelectScopeId(opt.id) }
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(opt.name, color = colors.inkPrimary, fontSize = 15.sp, modifier = Modifier.weight(1f))
                if (chosen) Text("已选", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
            if (idx < activeChoices.lastIndex) HairlineDivider(startIndent = 14.dp)
        }
    }

    if (scopeType == "workspace") {
        QuickWorkspaceInlineForm(
            triggerLabel = "+ 新建专属空间",
            creating = workspaceCreating,
            errorText = workspaceCreateError,
            settledRequestId = settledWorkspaceReqId,
            onCreate = onCreateWorkspace
        )
    }
}

@Composable
private fun InvitePillTab(label: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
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
