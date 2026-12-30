package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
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
import cc.musedesk.app.core.HostManageHelpers
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.PairPlatform
import cc.musedesk.app.state.HostManageActions
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

val LocalHostManageActions = staticCompositionLocalOf<HostManageActions?> { null }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PairHostSheet(
    actions: HostManageActions,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val st by actions.manageState.collectAsState()
    var platform by remember { mutableStateOf(PairPlatform.MAC_LINUX) }
    var copiedLabel by remember { mutableStateOf("") }

    LaunchedEffect(Unit) { actions.startPairCode() }
    LaunchedEffect(st.pairedHostName) {
        if (st.pairedHostName.isNotBlank()) onDismiss()
    }
    DisposableEffect(Unit) {
        onDispose { actions.cancelPairPolling() }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("配对接入新电脑", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text("在电脑终端运行下方命令，手机将自动接入", color = colors.inkSecondary, fontSize = 12.sp)
                }
                TextButton(enabled = !st.pairLoading, onClick = { copiedLabel = ""; actions.startPairCode() }) {
                    Text("换一个", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PlatformChip("macOS / Linux", platform == PairPlatform.MAC_LINUX) { platform = PairPlatform.MAC_LINUX; copiedLabel = "" }
                PlatformChip("Windows (PowerShell)", platform == PairPlatform.WINDOWS) { platform = PairPlatform.WINDOWS; copiedLabel = "" }
            }

            when {
                st.pairedHostName.isNotBlank() -> {
                    Text("已成功接入「${st.pairedHostName}」，正在切入工作台…", color = colors.success, fontSize = 13.sp, modifier = Modifier.padding(vertical = 12.dp))
                }
                st.pairLoading -> {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = colors.accent)
                        Spacer(Modifier.width(10.dp))
                        Text("正在生成一次性配对码…", color = colors.inkSecondary, fontSize = 13.sp)
                    }
                }
                st.pairError.isNotBlank() -> {
                    Text(st.pairError, color = colors.danger, fontSize = 13.sp)
                    Button(
                        onClick = { actions.startPairCode() },
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("重新获取配对码", color = Color.White) }
                }
                st.pair != null -> {
                    val pair = st.pair!!
                    val cmd = HostManageHelpers.resolveInstallCommand(pair, platform, actions.currentServerUrl())
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("配对码：${pair.code}", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, fontFamily = FontFamily.Monospace)
                        if (st.countdownText.isNotBlank()) {
                            Text(if (st.expired) "已过期" else "有效倒计时 ${st.countdownText}", color = if (st.expired) colors.danger else colors.inkSecondary, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                        }
                    }

                    Box(
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas).border(1.dp, colors.separator, RoundedCornerShape(12.dp)).padding(12.dp)
                    ) {
                        Text(cmd, color = colors.inkPrimary, fontSize = 12.sp, lineHeight = 18.sp, fontFamily = FontFamily.Monospace)
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        Button(
                            enabled = !st.expired,
                            onClick = { clipboard.setText(AnnotatedString(cmd)); copiedLabel = "cmd" },
                            colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                            modifier = Modifier.weight(1f)
                        ) { Text(if (copiedLabel == "cmd") "已复制命令 ✓" else "一键复制命令", color = Color.White, fontSize = 13.sp) }
                        OutlinedButton(
                            enabled = !st.expired,
                            onClick = { clipboard.setText(AnnotatedString(pair.code)); copiedLabel = "code" }
                        ) { Text(if (copiedLabel == "code") "已复制 ✓" else "复制码", fontSize = 13.sp) }
                    }

                    Text(
                        text = if (st.expired) "配对码已过期，请点击右上角「换一个」重新生成" else "正在等待新电脑上线（每 2 秒自动检测）…",
                        color = if (st.expired) colors.danger else colors.inkSecondary,
                        fontSize = 12.sp
                    )
                }
            }
            Spacer(Modifier.height(4.dp))
        }
    }
}

@Composable
private fun PlatformChip(label: String, selected: Boolean, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) colors.accent else colors.bgCanvas)
            .border(1.dp, if (selected) colors.accent else colors.separator, RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp)
    ) {
        Text(
            text = label,
            color = if (selected) Color.White else colors.inkPrimary,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal
        )
    }
}

@Composable
fun HostUnbindConfirmDialog(
    host: HostSummary,
    unbinding: Boolean,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    AlertDialog(
        onDismissRequest = { if (!unbinding) onDismiss() },
        containerColor = colors.bgElevated,
        title = { Text("解绑主机「${host.name}」？", color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Text(
                text = "解绑后将立即断开该电脑与账号的连接并清理手机本地缓存，不会删除电脑上的任何本地文件。如需重新接入，可再次生成配对码绑定。",
                color = colors.inkSecondary,
                fontSize = 13.sp,
                lineHeight = 19.sp
            )
        },
        confirmButton = {
            TextButton(enabled = !unbinding, onClick = onConfirm) {
                Text(if (unbinding) "解绑中…" else "确认解绑", color = colors.danger, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(enabled = !unbinding, onClick = onDismiss) {
                Text("取消", color = colors.inkSecondary)
            }
        }
    )
}
