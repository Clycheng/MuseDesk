package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.AccountPoolSheetActions
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.LocalMediaAndStepsActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
fun ProfileTabScreen(
    state: MuseDeskUiState,
    onSelectHost: (String) -> Unit,
    onRefreshHosts: () -> Unit,
    onReconnect: () -> Unit,
    onToggleAutoTts: (Boolean) -> Unit,
    onSetThemeMode: (ThemeMode) -> Unit,
    onCheckVersion: (Boolean) -> Unit,
    onLoadTeamAccess: () -> Unit,
    onCreateInvite: (scopeType: String, scopeId: String, scopeName: String, accessMode: String) -> Unit,
    onRevokeInvite: (String) -> Unit,
    onRemoveMember: (memberId: String, wipeTenantData: Boolean) -> Unit,
    onUpdateMemberScope: (memberId: String, scopeType: String, scopeId: String, scopeName: String, onResult: (Boolean, String) -> Unit) -> Unit,
    onCreateWorkspace: (String, Boolean) -> String?,
    onRequestMaintenanceStatus: () -> Unit,
    onRunMaintenanceDryRun: () -> Unit,
    onRunMaintenanceClean: () -> Unit,
    onToggleMaintenanceAuto: (Boolean) -> Unit,
    onTriggerNodeUpgrade: () -> Unit,
    onResetNodeUpgrade: () -> Unit,
    accountPoolActions: AccountPoolSheetActions,
    onShowToast: (String) -> Unit,
    onLogout: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val mediaActions = LocalMediaAndStepsActions.current
    var showHostSheet by remember { mutableStateOf(false) }
    var showTeamSheet by remember { mutableStateOf(false) }
    var showThemeSheet by remember { mutableStateOf(false) }
    var showMaintenanceSheet by remember { mutableStateOf(false) }
    var showNodeUpgradeSheet by remember { mutableStateOf(false) }
    var showAccountPoolSheet by remember { mutableStateOf(false) }
    var showSkillsSheet by remember { mutableStateOf(false) }
    var showDiagnosticsSheet by remember { mutableStateOf(false) }
    var showSyncVaultSheet by remember { mutableStateOf(false) }
    var showCustomEnginesSheet by remember { mutableStateOf(false) }

    LaunchedEffect(state.activeHostId, state.wsState, state.isNonOwner) {
        if (!state.isNonOwner && state.latestVersion.isBlank()) onCheckVersion(true)
        if (!state.isNonOwner && state.wsState == WsConnState.CONNECTED && state.maintenanceState.status == "idle") {
            onRequestMaintenanceStatus()
        }
    }

    Column(modifier = Modifier.fillMaxSize().background(colors.bgCanvas)) {
        Row(
            modifier = Modifier.fillMaxWidth().height(52.dp).background(colors.bgSurface).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(text = "我的", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
        }
        HairlineDivider()

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            item { ProfileIdentityHostCard(state = state, onOpenHostSheet = { showHostSheet = true }) }

            item {
                ProfilePreferencesCard(
                    state = state,
                    onToggleAutoTts = onToggleAutoTts,
                    onOpenThemeSheet = { showThemeSheet = true }
                )
            }

            item {
                InsetGroupedCard {
                    ProfileOwnerOpsSection(
                        state = state,
                        onOpenNodeUpgrade = { showNodeUpgradeSheet = true },
                        onOpenMaintenance = { showMaintenanceSheet = true },
                        onOpenAccountPool = { showAccountPoolSheet = true },
                        onOpenArchive = accountPoolActions.onOpenArchive,
                        onOpenChannels = accountPoolActions.onOpenChannels,
                        onOpenSkills = { showSkillsSheet = true },
                        onOpenDiagnostics = { showDiagnosticsSheet = true },
                        onOpenSyncVault = { showSyncVaultSheet = true },
                        onOpenCustomEngines = { showCustomEnginesSheet = true },
                        onOpenTaskBoard = { mediaActions?.tasks?.openBoard(state.selectedWorkspaceId) },
                        onOpenDraftPlans = { mediaActions?.drafts?.openCenter(state.selectedWorkspaceId) },
                        onOpenEvalCenter = { mediaActions?.evals?.openCenter(state.selectedWorkspaceId) },
                        onOpenOrgGovernance = { mediaActions?.orgGov?.openCenter(state.selectedWorkspaceId) },
                        onOpenTeam = { showTeamSheet = true }
                    )
                    ProfileSettingRow("重新连接当前主机", if (state.wsState == WsConnState.CONNECTED) "在线" else "重连", onClick = onReconnect)
                    HairlineDivider(startIndent = 16.dp)
                    ProfileSettingRow("刷新主机列表", "${state.hosts.size} 台 ›", onClick = onRefreshHosts)
                }
            }

            item {
                ProfileAccountFooterCard(
                    serverUrl = state.serverUrl,
                    onShowToast = onShowToast,
                    onCheckVersion = { onCheckVersion(false) },
                    onLogout = onLogout
                )
            }
        }
    }

    if (showHostSheet) {
        HostPickerSheet(hosts = state.hosts, activeHostId = state.activeHostId, onSelect = onSelectHost, onDismiss = { showHostSheet = false })
    }
    if (showThemeSheet) {
        ThemePickerSheet(currentMode = state.themeMode, onSelect = onSetThemeMode, onDismiss = { showThemeSheet = false })
    }
    if (showTeamSheet && !state.isNonOwner) {
        TeamInviteSheet(
            state = state, onDismiss = { showTeamSheet = false }, onLoadAccess = onLoadTeamAccess,
            onCreateInvite = onCreateInvite, onRevokeInvite = onRevokeInvite, onRemoveMember = onRemoveMember,
            onUpdateMemberScope = onUpdateMemberScope, onCreateWorkspace = onCreateWorkspace, onCopiedToast = onShowToast
        )
    }
    ProfileOwnerSheets(
        state = state, accountPoolActions = accountPoolActions, mediaActions = mediaActions,
        showMaintenanceSheet = showMaintenanceSheet, onDismissMaintenance = { showMaintenanceSheet = false },
        onRequestMaintenanceStatus = onRequestMaintenanceStatus, onRunMaintenanceDryRun = onRunMaintenanceDryRun,
        onRunMaintenanceClean = onRunMaintenanceClean, onToggleMaintenanceAuto = onToggleMaintenanceAuto,
        showNodeUpgradeSheet = showNodeUpgradeSheet, onDismissNodeUpgrade = { showNodeUpgradeSheet = false },
        onTriggerNodeUpgrade = onTriggerNodeUpgrade, onResetNodeUpgrade = onResetNodeUpgrade,
        showAccountPoolSheet = showAccountPoolSheet, onDismissAccountPool = { showAccountPoolSheet = false },
        showSkillsSheet = showSkillsSheet, onDismissSkills = { showSkillsSheet = false },
        showDiagnosticsSheet = showDiagnosticsSheet, onDismissDiagnostics = { showDiagnosticsSheet = false },
        showSyncVaultSheet = showSyncVaultSheet, onDismissSyncVault = { showSyncVaultSheet = false },
        showCustomEnginesSheet = showCustomEnginesSheet, onDismissCustomEngines = { showCustomEnginesSheet = false },
        onShowToast = onShowToast
    )
}
