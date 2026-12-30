package cc.musedesk.app.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WeixinQrPhase
import cc.musedesk.app.core.WeixinQrState
import cc.musedesk.app.core.isSafeWeixinAuthUrl
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
fun WeixinAuthSection(
    wxQr: WeixinQrState,
    loggedIn: Boolean,
    isNonOwner: Boolean,
    isConnected: Boolean,
    saving: Boolean,
    onStartAuth: () -> Unit,
    onCancelAuth: () -> Unit
) {
    if (isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val context = LocalContext.current

    if (loggedIn && wxQr.phase == WeixinQrPhase.CONFIRMED) {
        Text(
            text = wxQr.message.ifBlank { "微信直连绑定成功！可直接通过微信指挥本机 AI。" },
            color = colors.success,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.fillMaxWidth().padding(top = 6.dp).clip(RoundedCornerShape(10.dp))
                .background(colors.success.copy(alpha = 0.12f)).padding(9.dp)
        )
        return
    }
    if (loggedIn) return

    Column(modifier = Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        when (wxQr.phase) {
            WeixinQrPhase.IDLE -> {
                Text("支持在手机直接完成微信授权绑定，无需切换电脑。", color = colors.inkSecondary, fontSize = 12.sp)
                Button(
                    onClick = onStartAuth, enabled = isConnected && !saving,
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent), modifier = Modifier.fillMaxWidth()
                ) { Text("手机授权绑定微信", color = Color.White, fontSize = 13.sp) }
            }

            WeixinQrPhase.LOADING -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                Text(wxQr.message.ifBlank { "获取授权链接中…" }, color = colors.inkSecondary, fontSize = 12.sp, modifier = Modifier.weight(1f))
                TextButton(onClick = onCancelAuth) { Text("取消", fontSize = 12.sp) }
            }

            WeixinQrPhase.WAIT, WeixinQrPhase.SCANED, WeixinQrPhase.RECOVERABLE_ERROR -> {
                val (badge, badgeColor) = when (wxQr.phase) {
                    WeixinQrPhase.SCANED -> "已扫码 · 请在微信点击确认" to colors.success
                    WeixinQrPhase.RECOVERABLE_ERROR -> "网络波动 · 自动重试中" to colors.warn
                    else -> "等待微信确认授权" to colors.accent
                }
                Text(
                    badge, color = badgeColor, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(badgeColor.copy(alpha = 0.14f)).padding(horizontal = 8.dp, vertical = 3.dp)
                )
                if (wxQr.message.isNotBlank()) Text(wxQr.message, color = colors.inkSecondary, fontSize = 12.sp)
                val safeUrl = wxQr.authUrl.takeIf { isSafeWeixinAuthUrl(it) }.orEmpty()
                if (safeUrl.isNotBlank()) {
                    Button(
                        onClick = { openSafeWeixinUrl(context, safeUrl) },
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent), modifier = Modifier.fillMaxWidth()
                    ) { Text("打开微信 / 浏览器授权", color = Color.White, fontSize = 13.sp) }
                    OutlinedButton(onClick = { copyWeixinAuthUrl(context, safeUrl) }, modifier = Modifier.fillMaxWidth()) {
                        Text("复制授权链接", fontSize = 12.sp)
                    }
                }
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = onStartAuth, enabled = isConnected) { Text("重新获取", fontSize = 12.sp) }
                    TextButton(onClick = onCancelAuth) { Text("取消", color = colors.inkSecondary, fontSize = 12.sp) }
                }
            }

            WeixinQrPhase.EXPIRED, WeixinQrPhase.ERROR -> {
                Text(
                    wxQr.message.ifBlank { if (wxQr.phase == WeixinQrPhase.EXPIRED) "授权链接已过期，请重新获取。" else "微信授权失败，请重试。" },
                    color = colors.danger, fontSize = 12.sp
                )
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = onStartAuth, enabled = isConnected && !saving,
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent), modifier = Modifier.weight(1f)
                    ) { Text("重新获取授权链接", color = Color.White, fontSize = 12.sp) }
                    OutlinedButton(onClick = onCancelAuth) { Text("取消", fontSize = 12.sp) }
                }
            }

            WeixinQrPhase.CONFIRMED -> Text(wxQr.message.ifBlank { "微信直连绑定成功！" }, color = colors.success, fontSize = 12.sp)
        }
    }
}

private fun openSafeWeixinUrl(context: Context, url: String) {
    if (!isSafeWeixinAuthUrl(url)) {
        Toast.makeText(context, "无效的微信授权链接", Toast.LENGTH_SHORT).show()
        return
    }
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
        Toast.makeText(context, "无法自动打开外部应用，请复制授权链接后在微信打开", Toast.LENGTH_SHORT).show()
    }
}

private fun copyWeixinAuthUrl(context: Context, url: String) {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    cm?.setPrimaryClip(ClipData.newPlainText("MuseDesk WeChat Auth", url))
    Toast.makeText(context, "已复制微信授权链接", Toast.LENGTH_SHORT).show()
}
