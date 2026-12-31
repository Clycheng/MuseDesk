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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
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
import cc.musedesk.app.BuildConfig
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun formatProfileHostRoleLabel(host: HostSummary?, wsState: WsConnState): String = when {
    host == null -> "点击刷新或切换主机"
    host.isIsolatedTenant -> "独立零知情隔离区 · 共享主机 API 算力"
    host.isSharedMember -> "受邀共享 · ${host.sharedScope?.scopeName.orEmpty().ifBlank { "团队协作" }}"
    wsState == WsConnState.CONNECTED -> "实时已连接 · ${host.os.ifBlank { "桌面节点" }}"
    else -> "未连接 · 点击重连或切换"
}

internal fun formatThemeModeLabel(mode: ThemeMode): String = when (mode) {
    ThemeMode.SYSTEM -> "跟随系统"
    ThemeMode.LIGHT -> "浅色"
    ThemeMode.DARK -> "深色"
}

@Composable
internal fun ProfileIdentityHostCard(state: MuseDeskUiState, onOpenHostSheet: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Row(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            SquircleAvatar(label = state.user?.label ?: "我", seed = state.user?.id ?: "self", size = 52.dp, cornerRadius = 14.dp)
            Spacer(Modifier.width(14.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = state.user?.label ?: "MuseDesk 用户",
                    color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = state.user?.email?.ifBlank { state.serverUrl } ?: state.serverUrl,
                    color = colors.inkSecondary, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis
                )
            }
        }
        HairlineDivider(startIndent = 16.dp)
        val host = state.activeHost
        Row(
            modifier = Modifier.fillMaxWidth().clickable(onClick = onOpenHostSheet).padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier.size(9.dp).clip(CircleShape)
                    .background(if (state.wsState == WsConnState.CONNECTED) colors.success else colors.warn)
            )
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(host?.name ?: "未绑定在线主机", color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                Text(formatProfileHostRoleLabel(host, state.wsState), color = colors.inkSecondary, fontSize = 12.sp)
            }
            Text("切换 ›", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
internal fun ProfilePreferencesCard(
    state: MuseDeskUiState,
    onToggleAutoTts: (Boolean) -> Unit,
    onOpenThemeSheet: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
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
        ProfileSettingRow(title = "外观主题", trailing = "${formatThemeModeLabel(state.themeMode)} ›", onClick = onOpenThemeSheet)
    }
}

@Composable
internal fun ProfileAccountFooterCard(
    serverUrl: String,
    onShowToast: (String) -> Unit,
    onCheckVersion: () -> Unit,
    onLogout: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        ProfileSettingRow("服务器地址", serverUrl.removePrefix("https://").removePrefix("http://")) { onShowToast("当前服务器：$serverUrl") }
        HairlineDivider(startIndent = 16.dp)
        ProfileSettingRow("原生版检查更新", "v${BuildConfig.VERSION_NAME} ›", onClick = onCheckVersion)
        HairlineDivider(startIndent = 16.dp)
        Row(
            modifier = Modifier.fillMaxWidth().clickable(onClick = onLogout).padding(horizontal = 16.dp, vertical = 14.dp),
            horizontalArrangement = Arrangement.Center
        ) {
            Text(text = "退出登录", color = colors.danger, fontSize = 15.sp, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
internal fun ProfileSettingRow(
    title: String,
    trailing: String,
    trailingColor: Color = LocalMuseDeskColors.current.inkSecondary,
    onClick: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(title, color = colors.inkPrimary, fontSize = 15.sp, modifier = Modifier.weight(1f))
        Text(text = trailing, color = trailingColor, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
