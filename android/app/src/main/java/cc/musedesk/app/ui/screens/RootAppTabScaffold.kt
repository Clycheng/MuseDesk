package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.PersonOutline
import androidx.compose.material.icons.rounded.ChatBubble
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.MainTab
import cc.musedesk.app.core.UiPolishHelpers
import cc.musedesk.app.state.MuseDeskController
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.RedBadge
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

/**
 * 4-Tab main scaffold extracted from `MuseDeskRootApp`.
 * Preserves Owner-only guards for `ArchiveSessionsSheet` and `ChannelsControlSheet`.
 */
@Composable
internal fun RootAppTabScaffold(
    state: MuseDeskUiState,
    controller: MuseDeskController
) {
    var showArchiveSheet by remember { mutableStateOf(false) }
    var showChannelsSheet by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding()
    ) {
        Box(modifier = Modifier.weight(1f)) {
            when (state.activeTab) {
                MainTab.MESSAGES -> MessagesTabScreen(
                    state = state,
                    onSelectWorkspace = controller::selectWorkspace,
                    onCreateWorkspace = controller::createWorkspace,
                    onUpdateSearch = controller::updateWorkspaceSearch,
                    onClearSearch = controller::clearWorkspaceSearch,
                    scheduleActions = controller.scheduleSheetActions(),
                    docsActions = controller.workspaceDocsSheetActions(),
                    rulesActions = controller.rulesActions.asSheetActions(),
                    filesActions = controller.filesActions.asSheetActions(),
                    workspaceConfigActions = controller.workspaceConfigActions.asSheetActions(),
                    onOpenThread = controller::openThread,
                    onTogglePin = controller::togglePinThread,
                    onMarkRead = controller::markThreadRead,
                    onOpenTeamTab = { controller.selectTab(MainTab.TEAM) },
                    onShowToast = controller::showToast,
                    onReconnect = controller::reconnectWs
                )
                MainTab.TEAM -> TeamTabScreen(
                    state = state,
                    onOpenGroupThread = controller::openThread,
                    onStartAgentDm = controller::openOrStartDmWithAgent,
                    onImportHubBundle = controller::importHubBundle,
                    onCreateAgent = controller::createAgent,
                    onCreateGroup = controller::createGroup,
                    onClearTeamCreateError = controller::clearTeamCreateError,
                    onUpdateAgent = controller::updateAgent,
                    onDeleteAgent = controller::deleteAgent,
                    agentControl = controller.agentControl,
                    onRenameGroup = controller::renameGroup,
                    onUpdateGroupMember = controller::updateGroupMember,
                    onDeleteGroup = controller::deleteGroup
                )
                MainTab.APPROVALS -> ApprovalsTabScreen(
                    state = state,
                    onApprove = { controller.answerApproval(it, true) },
                    onReject = { controller.answerApproval(it, false) },
                    onOpenThread = controller::openThread
                )
                MainTab.PROFILE -> ProfileTabScreen(
                    state = state,
                    onSelectHost = controller::selectHost,
                    onRefreshHosts = { controller.refreshHosts(autoConnect = false) },
                    onReconnect = controller::reconnectWs,
                    onToggleAutoTts = controller::setAutoTtsEnabled,
                    onSetThemeMode = controller::setThemeMode,
                    onCheckVersion = controller::checkVersionUpdate,
                    onLoadTeamAccess = controller::loadTeamAccess,
                    onCreateInvite = controller::createTeamInvite,
                    onRevokeInvite = controller::revokeTeamInvite,
                    onRemoveMember = controller::removeTeamMember,
                    onUpdateMemberScope = controller::updateTeamMemberScope,
                    onCreateWorkspace = controller::createWorkspace,
                    onRequestMaintenanceStatus = controller::requestMaintenanceStatus,
                    onRunMaintenanceDryRun = { controller.runMaintenanceDryRun(false) },
                    onRunMaintenanceClean = controller::runMaintenanceClean,
                    onToggleMaintenanceAuto = controller::updateMaintenanceAutoEnabled,
                    onTriggerNodeUpgrade = controller::triggerNodeUpgrade,
                    onResetNodeUpgrade = controller::resetNodeUpgrade,
                    accountPoolActions = controller.accountPoolActions.asSheetActions(
                        onOpenArchive = { showArchiveSheet = true },
                        onOpenChannels = { showChannelsSheet = true }
                    ),
                    onShowToast = controller::showToast,
                    onLogout = controller::logout
                )
            }
        }
        AppleBottomTabBar(
            activeTab = state.activeTab,
            unreadCount = state.totalUnreadCount(),
            approvalCount = state.approvalBadgeCount(),
            onSelectTab = controller::selectTab
        )
        if (showArchiveSheet && !state.isNonOwner) {
            ArchiveSessionsSheet(
                state = state,
                actions = controller.accountPoolActions.archive.asSheetActions(),
                onOpenThread = controller::openThread,
                onDismiss = { showArchiveSheet = false }
            )
        }
        if (showChannelsSheet && !state.isNonOwner) {
            ChannelsControlSheet(state, controller.accountPoolActions.channels.asSheetActions()) { showChannelsSheet = false }
        }
    }
}

@Composable
private fun AppleBottomTabBar(
    activeTab: MainTab,
    unreadCount: Int,
    approvalCount: Int,
    onSelectTab: (MainTab) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.tabBarFrost)
            .navigationBarsPadding()
    ) {
        HairlineDivider()
        Row(modifier = Modifier.fillMaxWidth().height(52.dp), verticalAlignment = Alignment.CenterVertically) {
            TabBarItem("消息", if (activeTab == MainTab.MESSAGES) Icons.Rounded.ChatBubble else Icons.Outlined.ChatBubbleOutline, activeTab == MainTab.MESSAGES, unreadCount, Modifier.weight(1f)) { onSelectTab(MainTab.MESSAGES) }
            TabBarItem("团队", if (activeTab == MainTab.TEAM) Icons.Rounded.Groups else Icons.Outlined.Groups, activeTab == MainTab.TEAM, 0, Modifier.weight(1f)) { onSelectTab(MainTab.TEAM) }
            TabBarItem(UiPolishHelpers.TAB_APPROVALS_LABEL, if (activeTab == MainTab.APPROVALS) Icons.Rounded.CheckCircle else Icons.Outlined.CheckCircle, activeTab == MainTab.APPROVALS, approvalCount, Modifier.weight(1f)) { onSelectTab(MainTab.APPROVALS) }
            TabBarItem(UiPolishHelpers.TAB_PROFILE_LABEL, if (activeTab == MainTab.PROFILE) Icons.Rounded.Person else Icons.Outlined.PersonOutline, activeTab == MainTab.PROFILE, 0, Modifier.weight(1f)) { onSelectTab(MainTab.PROFILE) }
        }
    }
}

@Composable
private fun TabBarItem(
    label: String,
    icon: ImageVector,
    selected: Boolean,
    badgeCount: Int,
    modifier: Modifier,
    onClick: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val tint = if (selected) colors.accent else colors.inkSecondary
    Column(
        modifier = modifier.height(52.dp).clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Box {
            Icon(imageVector = icon, contentDescription = label, tint = tint, modifier = Modifier.size(23.dp))
            if (badgeCount > 0) {
                RedBadge(count = badgeCount, modifier = Modifier.align(Alignment.TopEnd).offset(x = 10.dp, y = (-5).dp))
            }
        }
        Text(text = label, color = tint, fontSize = 10.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
    }
}
