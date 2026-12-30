package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.SyncVaultSheetActions
import cc.musedesk.app.core.SyncVaultState
import cc.musedesk.app.core.VaultStatsItem
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatSyncBytes
import cc.musedesk.app.core.formatSyncTimestamp
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SyncVaultSheet(
    state: MuseDeskUiState,
    actions: SyncVaultSheetActions,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val sv = state.syncVaultState
    val isOnline = state.wsState == WsConnState.CONNECTED
    var passphrase by remember { mutableStateOf("") }
    var showPass by remember { mutableStateOf(false) }
    var savePass by remember { mutableStateOf(true) }
    var confirmPull by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }

    LaunchedEffect(state.activeHostId, state.wsState) {
        passphrase = ""
        if (isOnline && !sv.isBusy) actions.onRefresh()
    }
    LaunchedEffect(sv.passphraseClearNonce) { passphrase = "" }
    DisposableEffect(Unit) { onDispose { passphrase = ""; actions.onCloseSheet() } }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.bgCanvas,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp).navigationBarsPadding().padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("端到端加密云同步保险箱", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text("PBKDF2 + AES-256-GCM 零知识加密 · 仅存密文", color = colors.inkSecondary, fontSize = 12.sp)
                }
                OutlinedButton(onClick = actions.onRefresh, enabled = isOnline && !sv.isBusy, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                    if (sv.loading) CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp) else Text("刷新", fontSize = 12.sp)
                }
            }

            if (sv.error.isNotBlank()) {
                Text(sv.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.10f)).padding(10.dp))
            }
            if (sv.notice.isNotBlank()) {
                Text(sv.notice, color = colors.success, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.success.copy(alpha = 0.12f)).padding(10.dp))
            }

            SyncVaultComparisonCard(sv)

            InsetGroupedCard {
                Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("同步口令", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                        TextButton(onClick = { showPass = !showPass }, contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)) {
                            Text(if (showPass) "隐藏" else "显示", fontSize = 12.sp)
                        }
                    }
                    OutlinedTextField(
                        value = passphrase,
                        onValueChange = { passphrase = it },
                        singleLine = true,
                        visualTransformation = if (showPass) VisualTransformation.None else PasswordVisualTransformation(),
                        placeholder = {
                            Text(if (sv.hasPassphrase) "主机已安全记住口令，留空沿用" else "输入加密同步口令（主机本地加解密）", fontSize = 12.sp)
                        },
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("主机本地 0600 记住口令", color = colors.inkPrimary, fontSize = 13.sp)
                            Text("仅存宿主机本地配置，绝不上传明文口令", color = colors.inkSecondary, fontSize = 11.sp)
                        }
                        Switch(checked = savePass, enabled = !sv.isBusy, onCheckedChange = { savePass = it }, colors = SwitchDefaults.colors(checkedTrackColor = colors.success))
                    }
                }
            }

            InsetGroupedCard {
                Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(
                        onClick = { actions.onPush(passphrase, savePass) },
                        enabled = isOnline && !sv.isBusy,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
                    ) { Text(if (sv.busyAction == "push") "正在加密推送…" else "一键加密备份到云端") }
                    OutlinedButton(
                        onClick = { confirmPull = true },
                        enabled = isOnline && !sv.isBusy && sv.cloud.exists,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp)
                    ) { Text(if (sv.busyAction == "pull") "正在拉取解密…" else "从云端拉取并恢复到本机") }
                    HairlineDivider()
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("开启自动加密云同步", color = colors.inkPrimary, fontSize = 14.sp)
                            Text("员工、文档或记忆变更后自动增量加密备份", color = colors.inkSecondary, fontSize = 11.sp)
                        }
                        Switch(
                            checked = sv.autoSync,
                            enabled = isOnline && !sv.isBusy,
                            onCheckedChange = { next -> actions.onSetAuto(next, passphrase) },
                            colors = SwitchDefaults.colors(checkedTrackColor = colors.success)
                        )
                    }
                    HairlineDivider()
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("清除云端密文（不影响宿主机本地数据）", color = colors.inkSecondary, fontSize = 12.sp, modifier = Modifier.weight(1f))
                        TextButton(
                            onClick = { confirmDelete = true },
                            enabled = isOnline && !sv.isBusy && sv.cloud.exists,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp)
                        ) { Text(if (sv.busyAction == "delete") "删除中…" else "删除云端密文", color = if (sv.cloud.exists && isOnline && !sv.isBusy) colors.danger else colors.inkTertiary, fontSize = 12.sp) }
                    }
                }
            }
        }
    }

    if (confirmPull) {
        AlertDialog(
            onDismissRequest = { confirmPull = false },
            title = { Text("确认从云端拉取并恢复？") },
            text = { Text("宿主机将使用同步口令解密云端密文，并将员工、会话、消息、文档与记忆合并写回宿主机本地库。") },
            confirmButton = {
                TextButton(onClick = { confirmPull = false; actions.onPull(passphrase, savePass) }) { Text("确认拉取恢复", color = colors.accent) }
            },
            dismissButton = { TextButton(onClick = { confirmPull = false }) { Text("取消") } }
        )
    }
    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("确认彻底删除云端密文？") },
            text = { Text("将立即清除云端存储的加密保险箱密文（不可恢复），宿主机本地数据不受任何影响。") },
            confirmButton = {
                TextButton(onClick = { confirmDelete = false; actions.onDeleteCloud() }) { Text("确认删除", color = colors.danger) }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("取消") } }
        )
    }
}

@Composable
private fun SyncVaultComparisonCard(sv: SyncVaultState) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("本机 vs 云端保险箱", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                val (badge, tint) = when {
                    sv.inSync -> "已同步" to colors.success
                    sv.cloud.exists -> "云端有备份" to colors.accent
                    else -> "尚未备份" to colors.warn
                }
                Surface(shape = RoundedCornerShape(999.dp), color = tint.copy(alpha = 0.14f)) {
                    Text(badge, color = tint, fontSize = 11.sp, fontWeight = FontWeight.Medium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
                }
            }
            SyncStatsRow("本机 (${sv.hostName.ifBlank { "宿主机" }})", sv.local)
            HairlineDivider()
            if (sv.cloud.exists) {
                val meta = buildList {
                    if (sv.cloud.sourceHost.isNotBlank()) add("来自 ${sv.cloud.sourceHost}")
                    add(formatSyncBytes(sv.cloud.sizeBytes))
                    add(formatSyncTimestamp(sv.cloud.updatedAt))
                }.joinToString(" · ")
                SyncStatsRow("云端密文（$meta）", sv.cloud.stats)
            } else {
                Text(sv.cloud.error.ifBlank { "云端暂无加密备份，输入口令后可一键加密上传" }, color = colors.inkSecondary, fontSize = 12.sp)
            }
            if (sv.lastPushAt > 0L || sv.lastPullAt > 0L) {
                Text("最近推送：${formatSyncTimestamp(sv.lastPushAt)}  ·  最近拉取：${formatSyncTimestamp(sv.lastPullAt)}", color = colors.inkTertiary, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun SyncStatsRow(title: String, stats: VaultStatsItem) {
    val colors = LocalMuseDeskColors.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, color = colors.inkPrimary, fontSize = 12.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text("员工 ${stats.agents} · 会话 ${stats.threads} · 消息 ${stats.messages} · 文档 ${stats.docs} · 记忆 ${stats.memoryItems}", color = colors.inkSecondary, fontSize = 11.sp)
    }
}
