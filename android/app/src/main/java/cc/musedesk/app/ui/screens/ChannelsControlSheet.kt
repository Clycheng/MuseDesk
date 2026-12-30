package cc.musedesk.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatChannelStateLabel
import cc.musedesk.app.state.ChannelsSheetActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChannelsControlSheet(
    state: MuseDeskUiState,
    actions: ChannelsSheetActions,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val ch = state.channelsState
    var feishuEnabled by remember(ch.loaded, ch.feishu.enabled) { mutableStateOf(ch.feishu.enabled) }
    var feishuDomain by remember(ch.loaded, ch.feishu.domain) { mutableStateOf(if (ch.feishu.domain == "lark") "lark" else "feishu") }
    var feishuAppId by remember(ch.loaded, ch.feishu.appId) { mutableStateOf(ch.feishu.appId) }
    var feishuSecret by remember { mutableStateOf("") }
    var confirmWxLogout by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { actions.onRefresh() }
    LaunchedEffect(ch.feishuSavedNonce) { if (ch.feishuSavedNonce > 0) feishuSecret = "" }
    DisposableEffect(Unit) { onDispose { feishuSecret = ""; actions.onCloseSheet() } }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.bgSurface
    ) {
        Column(modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 4.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("飞书 / 微信 IM 通道", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                    Text("外部消息自动转发至本机 AI 员工并回传结果", color = colors.inkSecondary, fontSize = 12.sp)
                }
                OutlinedButton(onClick = actions.onRefresh, enabled = !ch.loading, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)) {
                    if (ch.loading) CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp) else Text("刷新", fontSize = 12.sp)
                }
            }
            if (ch.error.isNotBlank()) Text(ch.error, color = colors.danger, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
            Spacer(Modifier.height(10.dp))
            LazyColumn(
                modifier = Modifier.fillMaxWidth().heightIn(max = 460.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(bottom = 14.dp)
            ) {
                // 1. Default Receive Thread
                item {
                    Surface(shape = RoundedCornerShape(14.dp), color = colors.bgCanvas, modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text("默认接收对话", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            Text("外部微信/飞书消息未指定群时默认路由到此对话", color = colors.inkSecondary, fontSize = 11.sp, modifier = Modifier.padding(top = 2.dp))
                            Spacer(Modifier.height(8.dp))
                            val options = buildList {
                                add("" to "自动 / 平台秘书")
                                state.threads.take(12).forEach { add(it.id to it.name) }
                            }
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(options, key = { it.first }) { (tid, label) ->
                                    val picked = ch.defaultThreadId == tid
                                    Surface(
                                        shape = RoundedCornerShape(16.dp),
                                        color = if (picked) colors.accent else colors.bgSurface,
                                        modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable(enabled = !ch.saving) { actions.onSetDefaultThread(tid) }
                                    ) {
                                        Text(
                                            label, color = if (picked) Color.White else colors.inkPrimary, fontSize = 12.sp,
                                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                // 2. Weixin Channel Card
                item {
                    val wxStatus = ch.statusOf("weixin")
                    val wxStateText = formatChannelStateLabel(wxStatus, ch.weixin.loggedIn)
                    Surface(shape = RoundedCornerShape(14.dp), color = colors.bgCanvas, modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("微信通道 · $wxStateText", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                    val sub = wxStatus?.accountLabel?.ifBlank { ch.weixin.userId.ifBlank { ch.weixin.botId } }.orEmpty()
                                    if (sub.isNotBlank()) Text("账号：$sub", color = colors.inkSecondary, fontSize = 12.sp)
                                }
                                if (ch.weixin.loggedIn) {
                                    Switch(checked = ch.weixin.enabled, enabled = !ch.saving, onCheckedChange = { actions.onToggleWeixin(it, false) })
                                }
                            }
                            if (!wxStatus?.lastError.isNullOrBlank()) {
                                Text(wxStatus!!.lastError, color = colors.danger, fontSize = 11.sp, modifier = Modifier.padding(top = 4.dp))
                            }
                            WeixinAuthSection(
                                wxQr = ch.wxQr,
                                loggedIn = ch.weixin.loggedIn,
                                isNonOwner = state.isNonOwner,
                                isConnected = state.wsState == WsConnState.CONNECTED,
                                saving = ch.saving,
                                onStartAuth = actions.onStartWeixinAuth,
                                onCancelAuth = actions.onCancelWeixinAuth
                            )
                            if (ch.weixin.loggedIn) {
                                Row(modifier = Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.End) {
                                    TextButton(onClick = { confirmWxLogout = true }, enabled = !ch.saving) {
                                        Text("解除微信绑定", color = colors.danger, fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }
                }

                // 3. Feishu / Lark Channel Card
                item {
                    val fsStatus = ch.statusOf("feishu")
                    val fsStateText = formatChannelStateLabel(fsStatus, ch.feishu.appId.isNotBlank() && ch.feishu.hasAppSecret)
                    Surface(shape = RoundedCornerShape(14.dp), color = colors.bgCanvas, modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("飞书 / Lark 机器人 · $fsStateText", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                    Text(if (ch.feishu.hasAppSecret) "已保存 App Secret（不回显明文）" else "尚未配置 App Secret", color = colors.inkSecondary, fontSize = 11.sp)
                                }
                                Switch(checked = feishuEnabled, enabled = !ch.saving, onCheckedChange = { feishuEnabled = it })
                            }
                            if (!fsStatus?.lastError.isNullOrBlank()) Text(fsStatus!!.lastError, color = colors.danger, fontSize = 11.sp)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf("feishu" to "飞书中国 (feishu)", "lark" to "Lark Global (lark)").forEach { (key, label) ->
                                    val active = feishuDomain == key
                                    Surface(
                                        shape = RoundedCornerShape(16.dp),
                                        color = if (active) colors.accent else colors.bgSurface,
                                        modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable(enabled = !ch.saving) { feishuDomain = key }
                                    ) { Text(label, color = if (active) Color.White else colors.inkPrimary, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) }
                                }
                            }
                            OutlinedTextField(
                                value = feishuAppId, onValueChange = { feishuAppId = it },
                                label = { Text("App ID", fontSize = 12.sp) }, singleLine = true, modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = feishuSecret, onValueChange = { feishuSecret = it },
                                label = { Text(if (ch.feishu.hasAppSecret) "App Secret（留空保持已存密钥不变）" else "App Secret（必填）", fontSize = 12.sp) },
                                visualTransformation = PasswordVisualTransformation(), singleLine = true, modifier = Modifier.fillMaxWidth()
                            )
                            if (ch.feishuError.isNotBlank()) Text(ch.feishuError, color = colors.danger, fontSize = 12.sp)
                            Button(
                                onClick = { actions.onSaveFeishu(feishuEnabled, feishuAppId, feishuSecret, feishuDomain) },
                                enabled = !ch.saving,
                                colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                                modifier = Modifier.fillMaxWidth()
                            ) { Text(if (ch.saving) "保存中…" else "保存飞书配置", fontSize = 13.sp) }
                        }
                    }
                }
            }
        }
    }

    if (confirmWxLogout) {
        AlertDialog(
            onDismissRequest = { confirmWxLogout = false },
            title = { Text("确认解除微信绑定？") },
            text = { Text("解绑将清除本机微信机器人凭证并停止接收微信消息，后续可随时在手机端重新授权绑定。") },
            confirmButton = {
                TextButton(onClick = { confirmWxLogout = false; actions.onToggleWeixin(false, true) }) {
                    Text("确认解绑", color = colors.danger)
                }
            },
            dismissButton = { TextButton(onClick = { confirmWxLogout = false }) { Text("取消") } }
        )
    }
}
