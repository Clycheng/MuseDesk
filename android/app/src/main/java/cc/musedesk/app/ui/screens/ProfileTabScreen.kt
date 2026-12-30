package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.BuildConfig
import cc.musedesk.app.core.AccountPoolSheetActions
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatAccountPoolEntryTrailing
import cc.musedesk.app.core.formatArchiveEntryTrailing
import cc.musedesk.app.state.HostMaintenanceHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.NodeUpgradeHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SquircleAvatar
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
    var showHostSheet by remember { mutableStateOf(false) }
    var showTeamSheet by remember { mutableStateOf(false) }
    var showThemeSheet by remember { mutableStateOf(false) }
    var showMaintenanceSheet by remember { mutableStateOf(false) }
    var showNodeUpgradeSheet by remember { mutableStateOf(false) }
    var showAccountPoolSheet by remember { mutableStateOf(false) }

    LaunchedEffect(state.activeHostId, state.wsState, state.isNonOwner) {
        if (!state.isNonOwner && state.latestVersion.isBlank()) onCheckVersion(true)
        if (!state.isNonOwner && state.wsState == WsConnState.CONNECTED && state.maintenanceState.status == "idle") {
            onRequestMaintenanceStatus()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgCanvas)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .background(colors.bgSurface)
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "我的",
                color = colors.inkPrimary,
                fontSize = 18.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
        HairlineDivider()

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            // Identity + Active Host Card
            item {
                InsetGroupedCard {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        SquircleAvatar(
                            label = state.user?.label ?: "我",
                            seed = state.user?.id ?: "self",
                            size = 52.dp,
                            cornerRadius = 14.dp
                        )
                        Spacer(Modifier.width(14.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = state.user?.label ?: "MuseDesk 用户",
                                color = colors.inkPrimary,
                                fontSize = 17.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Spacer(Modifier.height(2.dp))
                            Text(
                                text = state.user?.email?.ifBlank { state.serverUrl } ?: state.serverUrl,
                                color = colors.inkSecondary,
                                fontSize = 13.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                    HairlineDivider(startIndent = 16.dp)
                    val host = state.activeHost
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { showHostSheet = true }
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(9.dp)
                                .clip(CircleShape)
                                .background(
                                    if (state.wsState == WsConnState.CONNECTED) colors.success else colors.warn
                                )
                        )
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = host?.name ?: "未绑定在线主机",
                                color = colors.inkPrimary,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Medium
                            )
                            val roleLabel = when {
                                host == null -> "点击刷新或切换主机"
                                host.isIsolatedTenant -> "独立零知情隔离区 · 共享主机 API 算力"
                                host.isSharedMember -> "受邀共享 · ${host.sharedScope?.scopeName.orEmpty().ifBlank { "团队协作" }}"
                                state.wsState == WsConnState.CONNECTED -> "实时已连接 · ${host.os.ifBlank { "桌面节点" }}"
                                else -> "未连接 · 点击重连或切换"
                            }
                            Text(roleLabel, color = colors.inkSecondary, fontSize = 12.sp)
                        }
                        Text("切换 ›", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }

            // Group 1: Voice & Appearance
            item {
                InsetGroupedCard {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("语音自动播报", color = colors.inkPrimary, fontSize = 15.sp)
                            Text("AI 回复完成后自动朗读 3 行核心摘要", color = colors.inkSecondary, fontSize = 12.sp)
                        }
                        Switch(
                            checked = state.autoTtsEnabled,
                            onCheckedChange = onToggleAutoTts,
                            colors = SwitchDefaults.colors(checkedTrackColor = colors.success)
                        )
                    }
                    HairlineDivider(startIndent = 16.dp)
                    val themeLabel = when (state.themeMode) {
                        ThemeMode.SYSTEM -> "跟随系统"
                        ThemeMode.LIGHT -> "浅色"
                        ThemeMode.DARK -> "深色"
                    }
                    SettingRow(
                        title = "外观主题",
                        trailing = "$themeLabel ›",
                        onClick = { showThemeSheet = true }
                    )
                }
            }

            // Group 2: Team Collaboration & Host Operations
            item {
                InsetGroupedCard {
                    if (!state.isNonOwner) {
                        val hasNodeUpdate = NodeUpgradeHelper.hasNewerNodeVersion(state.activeHost, state.latestVersion)
                        SettingRow(
                            title = "宿主机节点远程热升级",
                            trailing = NodeUpgradeHelper.formatEntryTrailing(state.activeHost, state.latestVersion, state.nodeUpgradeState),
                            trailingColor = if (hasNodeUpdate || state.nodeUpgradeState.isInProgress) colors.accent else colors.inkSecondary,
                            onClick = { showNodeUpgradeSheet = true }
                        )
                        HairlineDivider(startIndent = 16.dp)
                        val maintReport = state.maintenanceState.report
                        SettingRow(
                            title = "存储与自维护管家",
                            trailing = HostMaintenanceHelper.formatEntryTrailing(maintReport),
                            trailingColor = if (maintReport?.disk?.lowDiskAlert == true) colors.warn else colors.inkSecondary,
                            onClick = { showMaintenanceSheet = true }
                        )
                        HairlineDivider(startIndent = 16.dp)
                        SettingRow(
                            title = "AI 多账号池与额度",
                            trailing = formatAccountPoolEntryTrailing(state.accountPool),
                            trailingColor = if (state.accountPool.autoRotate) colors.accent else colors.inkSecondary,
                            onClick = { showAccountPoolSheet = true }
                        )
                        HairlineDivider(startIndent = 16.dp)
                        SettingRow("历史 CLI 会话档案馆", formatArchiveEntryTrailing(state.archiveState), onClick = accountPoolActions.onOpenArchive)
                        HairlineDivider(startIndent = 16.dp)
                        SettingRow(
                            title = "团队管理中心",
                            trailing = if (state.teamMembers.isNotEmpty()) "${state.teamMembers.size} 人 ›" else "管理 ›",
                            onClick = { showTeamSheet = true }
                        )
                        HairlineDivider(startIndent = 16.dp)
                    }
                    SettingRow(
                        title = "重新连接当前主机",
                        trailing = if (state.wsState == WsConnState.CONNECTED) "在线" else "重连",
                        onClick = onReconnect
                    )
                    HairlineDivider(startIndent = 16.dp)
                    SettingRow(
                        title = "刷新主机列表",
                        trailing = "${state.hosts.size} 台 ›",
                        onClick = onRefreshHosts
                    )
                }
            }

            // Group 3: Server & Version & Logout
            item {
                InsetGroupedCard {
                    SettingRow(
                        title = "服务器地址",
                        trailing = state.serverUrl.removePrefix("https://").removePrefix("http://"),
                        onClick = { onShowToast("当前服务器：${state.serverUrl}") }
                    )
                    HairlineDivider(startIndent = 16.dp)
                    SettingRow(
                        title = "原生版检查更新",
                        trailing = "v${BuildConfig.VERSION_NAME} ›",
                        onClick = { onCheckVersion(false) }
                    )
                    HairlineDivider(startIndent = 16.dp)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(onClick = onLogout)
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        horizontalArrangement = Arrangement.Center
                    ) {
                        Text(
                            text = "退出登录",
                            color = colors.danger,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
            }
        }
    }

    if (showHostSheet) {
        HostPickerSheet(
            hosts = state.hosts,
            activeHostId = state.activeHostId,
            onSelect = onSelectHost,
            onDismiss = { showHostSheet = false }
        )
    }

    if (showThemeSheet) {
        ThemePickerSheet(
            currentMode = state.themeMode,
            onSelect = onSetThemeMode,
            onDismiss = { showThemeSheet = false }
        )
    }

    if (showTeamSheet && !state.isNonOwner) {
        TeamInviteSheet(
            state = state,
            onDismiss = { showTeamSheet = false },
            onLoadAccess = onLoadTeamAccess,
            onCreateInvite = onCreateInvite,
            onRevokeInvite = onRevokeInvite,
            onRemoveMember = onRemoveMember,
            onUpdateMemberScope = onUpdateMemberScope,
            onCreateWorkspace = onCreateWorkspace,
            onCopiedToast = onShowToast
        )
    }

    if (showMaintenanceSheet && !state.isNonOwner) {
        HostMaintenanceSheet(
            state = state,
            onDismiss = { showMaintenanceSheet = false },
            onRefreshStatus = onRequestMaintenanceStatus,
            onRunDryRun = onRunMaintenanceDryRun,
            onRunClean = onRunMaintenanceClean,
            onToggleAuto = onToggleMaintenanceAuto,
            onShowToast = onShowToast
        )
    }

    if (showNodeUpgradeSheet && !state.isNonOwner) {
        NodeUpgradeSheet(
            state = state,
            onDismiss = { showNodeUpgradeSheet = false },
            onTriggerUpgrade = onTriggerNodeUpgrade,
            onResetUpgrade = onResetNodeUpgrade,
            onShowToast = onShowToast
        )
    }
    if (showAccountPoolSheet && !state.isNonOwner) {
        AccountPoolSheet(state = state, actions = accountPoolActions, onShowToast = onShowToast, onDismiss = { showAccountPoolSheet = false })
    }
}

@Composable
private fun SettingRow(title: String, trailing: String, trailingColor: Color = LocalMuseDeskColors.current.inkSecondary, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(title, color = colors.inkPrimary, fontSize = 15.sp, modifier = Modifier.weight(1f))
        Text(text = trailing, color = trailingColor, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
