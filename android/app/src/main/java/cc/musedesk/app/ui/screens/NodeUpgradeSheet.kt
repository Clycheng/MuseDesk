package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.NodeUpgradeHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NodeUpgradeSheet(
    state: MuseDeskUiState,
    onDismiss: () -> Unit,
    onTriggerUpgrade: () -> Unit,
    onResetUpgrade: () -> Unit,
    onShowToast: (String) -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val host = state.activeHost
    val up = state.nodeUpgradeState
    val isOnline = state.wsState == WsConnState.CONNECTED
    val curVer = NodeUpgradeHelper.formatVersionTag(up.currentVersion.ifBlank { host?.nodeVersion.orEmpty() }).ifBlank { "未知版本" }
    val latestVer = NodeUpgradeHelper.formatVersionTag(up.targetVersion.ifBlank { state.latestVersion }).ifBlank { "检查中…" }
    val hasUpdate = NodeUpgradeHelper.hasNewerNodeVersion(host, state.latestVersion)

    ModalBottomSheet(
        onDismissRequest = {
            if (!up.isInProgress) onResetUpgrade()
            onDismiss()
        },
        containerColor = colors.bgCanvas,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .navigationBarsPadding()
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("宿主机节点远程热升级", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Text(
                text = "${host?.name?.ifBlank { "当前主机" } ?: "未绑定主机"} · 保留全部本地会话与配置，零丢数平滑重启",
                color = colors.inkSecondary,
                fontSize = 12.sp
            )

            InsetGroupedCard {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text("当前节点版本", color = colors.inkSecondary, fontSize = 12.sp)
                        Text(curVer, color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text("云端最新版本", color = colors.inkSecondary, fontSize = 12.sp)
                        Text(
                            text = latestVer,
                            color = if (hasUpdate) colors.accent else colors.success,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
                if (up.isInProgress) {
                    HairlineDivider(startIndent = 14.dp)
                    Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(up.message.ifBlank { "正在安全升级中…" }, color = colors.inkPrimary, fontSize = 13.sp)
                        LinearProgressIndicator(
                            progress = { (up.percent.coerceIn(0, 100) / 100f) },
                            modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)),
                            color = colors.accent,
                            trackColor = colors.bgSecondaryFill
                        )
                    }
                }
            }

            if (up.phase == "completed") {
                NoticeBanner(text = up.message.ifBlank { "宿主机已升级至最新版本" }, fg = colors.success, bg = colors.success.copy(alpha = 0.12f))
            } else if (up.phase == "busy") {
                NoticeBanner(text = up.message, fg = colors.warn, bg = colors.warn.copy(alpha = 0.14f))
            } else if (up.phase == "error" && up.message.isNotBlank()) {
                NoticeBanner(text = up.message, fg = colors.danger, bg = colors.danger.copy(alpha = 0.10f))
            }

            val canTrigger = isOnline && !up.isInProgress && up.code != "cloud_sandbox_disabled"
            Button(
                onClick = onTriggerUpgrade,
                enabled = canTrigger,
                modifier = Modifier.fillMaxWidth().height(46.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
            ) {
                val btnText = when {
                    up.phase == "restarting" -> "宿主机重启重连中…"
                    up.isInProgress -> "正在安全升级（${up.percent}%）…"
                    !isOnline -> "主机离线，暂不可远程升级"
                    hasUpdate -> "一键安全热升级至 $latestVer"
                    else -> "检查并热升级宿主机节点"
                }
                Text(btnText, fontSize = 15.sp, fontWeight = FontWeight.Medium)
            }

            InsetGroupedCard {
                Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("离线终端升级命令（兜底）", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                        Text(
                            text = "复制",
                            color = colors.accent,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.clickable {
                                clipboard.setText(AnnotatedString(NodeUpgradeHelper.OFFLINE_UPGRADE_CMD))
                                onShowToast("已复制：${NodeUpgradeHelper.OFFLINE_UPGRADE_CMD}")
                            }
                        )
                    }
                    Text(
                        text = NodeUpgradeHelper.OFFLINE_UPGRADE_CMD,
                        color = colors.inkSecondary,
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace
                    )
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = "不会覆盖 node.json 或清空本地对话记录，旧版节点也可直接执行。",
                        color = colors.inkTertiary,
                        fontSize = 11.sp
                    )
                }
            }
        }
    }
}

@Composable
private fun NoticeBanner(text: String, fg: Color, bg: Color) {
    Text(
        text = text,
        color = fg,
        fontSize = 12.sp,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .padding(10.dp)
    )
}
