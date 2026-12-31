package cc.musedesk.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.formatAccountPoolEntryTrailing
import cc.musedesk.app.core.formatArchiveEntryTrailing
import cc.musedesk.app.core.formatChannelsEntryTrailing
import cc.musedesk.app.core.formatCustomEnginesEntryTrailing
import cc.musedesk.app.core.formatDiagnosticsEntryTrailing
import cc.musedesk.app.core.formatDraftPlanEntryTrailing
import cc.musedesk.app.core.formatEvalCenterEntryTrailing
import cc.musedesk.app.core.formatOrgGovernanceEntryTrailing
import cc.musedesk.app.core.formatSkillsEntryTrailing
import cc.musedesk.app.core.formatSyncEntryTrailing
import cc.musedesk.app.core.formatTaskBoardEntryTrailing
import cc.musedesk.app.state.HostMaintenanceHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.NodeUpgradeHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

/**
 * Owner-only host operations entries rendered inside `ProfileTabScreen`.
 * Strictly zero-rendered when `state.isNonOwner == true`.
 */
@Composable
fun ProfileOwnerOpsSection(
    state: MuseDeskUiState,
    onOpenNodeUpgrade: () -> Unit,
    onOpenMaintenance: () -> Unit,
    onOpenAccountPool: () -> Unit,
    onOpenArchive: () -> Unit,
    onOpenChannels: () -> Unit,
    onOpenSkills: () -> Unit,
    onOpenDiagnostics: () -> Unit,
    onOpenSyncVault: () -> Unit,
    onOpenCustomEngines: () -> Unit,
    onOpenTaskBoard: () -> Unit,
    onOpenDraftPlans: () -> Unit,
    onOpenEvalCenter: () -> Unit,
    onOpenOrgGovernance: () -> Unit,
    onOpenTeam: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val hasNodeUpdate = NodeUpgradeHelper.hasNewerNodeVersion(state.activeHost, state.latestVersion)
    ProfileOpsRow(
        title = "宿主机节点远程热升级",
        trailing = NodeUpgradeHelper.formatEntryTrailing(state.activeHost, state.latestVersion, state.nodeUpgradeState),
        trailingColor = if (hasNodeUpdate || state.nodeUpgradeState.isInProgress) colors.accent else colors.inkSecondary,
        onClick = onOpenNodeUpgrade
    )
    HairlineDivider(startIndent = 16.dp)
    val maintReport = state.maintenanceState.report
    ProfileOpsRow(
        title = "存储与自维护管家",
        trailing = HostMaintenanceHelper.formatEntryTrailing(maintReport),
        trailingColor = if (maintReport?.disk?.lowDiskAlert == true) colors.warn else colors.inkSecondary,
        onClick = onOpenMaintenance
    )
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow(
        title = "AI 多账号池与额度",
        trailing = formatAccountPoolEntryTrailing(state.accountPool),
        trailingColor = if (state.accountPool.autoRotate) colors.accent else colors.inkSecondary,
        onClick = onOpenAccountPool
    )
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("历史 CLI 会话档案馆", formatArchiveEntryTrailing(state.archiveState), colors.inkSecondary, onOpenArchive)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("飞书 / 微信通道", formatChannelsEntryTrailing(state.channelsState), colors.inkSecondary, onOpenChannels)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("本机 Skill 技能库", formatSkillsEntryTrailing(state.skillsState), colors.inkSecondary, onOpenSkills)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("宿主机诊断与体检", formatDiagnosticsEntryTrailing(state.diagnosticsState), colors.inkSecondary, onOpenDiagnostics)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("端到端加密云同步", formatSyncEntryTrailing(state.syncVaultState), colors.inkSecondary, onOpenSyncVault)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("AI 引擎与供应商", formatCustomEnginesEntryTrailing(state.customEnginesState), colors.inkSecondary, onOpenCustomEngines)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("工作区任务看板", formatTaskBoardEntryTrailing(state.teamCreateState.tasks), colors.inkSecondary, onOpenTaskBoard)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("组织草案计划中心", formatDraftPlanEntryTrailing(state.teamCreateState.drafts), colors.inkSecondary, onOpenDraftPlans)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("多员工评估评审中心", formatEvalCenterEntryTrailing(state.teamCreateState.evals), colors.inkSecondary, onOpenEvalCenter)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("组织事实包与中继白名单", formatOrgGovernanceEntryTrailing(state.teamCreateState.orgGov), colors.inkSecondary, onOpenOrgGovernance)
    HairlineDivider(startIndent = 16.dp)
    ProfileOpsRow("团队管理中心", if (state.teamMembers.isNotEmpty()) "${state.teamMembers.size} 人 ›" else "管理 ›", colors.inkSecondary, onOpenTeam)
    HairlineDivider(startIndent = 16.dp)
}

@Composable
private fun ProfileOpsRow(title: String, trailing: String, trailingColor: Color, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(title, color = colors.inkPrimary, fontSize = 15.sp, modifier = Modifier.weight(1f))
        Text(trailing, color = trailingColor, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
