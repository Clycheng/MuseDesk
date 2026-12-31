package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.AccountPoolItem
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal enum class AccountPoolQuotaTone { UNKNOWN, DANGER, WARN, OK }

internal fun classifyQuotaTone(remainingPct: Int?): AccountPoolQuotaTone = when {
    remainingPct == null -> AccountPoolQuotaTone.UNKNOWN
    remainingPct <= 10 -> AccountPoolQuotaTone.DANGER
    remainingPct <= 20 -> AccountPoolQuotaTone.WARN
    else -> AccountPoolQuotaTone.OK
}

/** Default account slots are protected and cannot be deleted. */
internal fun canDeletePoolAccount(item: AccountPoolItem): Boolean = !item.isDefault

internal fun formatAccountPoolStatusLine(item: AccountPoolItem): String = if (item.loggedIn) {
    buildString {
        append(item.accountLabel.ifBlank { "已登录" })
        if (item.planLabel.isNotBlank()) append(" · ${item.planLabel}")
    }
} else {
    "未登录（需在宿主机终端执行登录命令）"
}

@Composable
internal fun AccountPoolCard(
    item: AccountPoolItem,
    isConnected: Boolean,
    probing: Boolean,
    mutating: Boolean,
    switching: Boolean,
    anySwitching: Boolean,
    onActivate: () -> Unit,
    onProbeOne: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    onCopyLoginCmd: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val rem = item.remainingPercent
    val quotaColor = when (classifyQuotaTone(rem)) {
        AccountPoolQuotaTone.UNKNOWN -> colors.inkTertiary
        AccountPoolQuotaTone.DANGER -> colors.danger
        AccountPoolQuotaTone.WARN -> colors.warn
        AccountPoolQuotaTone.OK -> colors.success
    }

    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.bgCanvas).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(item.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (item.isDefault) {
                Text("默认", color = colors.inkSecondary, fontSize = 10.sp, modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.bgSecondaryFill).padding(horizontal = 6.dp, vertical = 2.dp))
                Spacer(Modifier.width(5.dp))
            }
            if (item.active) {
                Text("当前生效", color = colors.success, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.success.copy(alpha = 0.14f)).padding(horizontal = 7.dp, vertical = 2.dp))
            }
        }

        Text(formatAccountPoolStatusLine(item), color = if (item.loggedIn) colors.inkSecondary else colors.warn, fontSize = 12.sp)

        if (rem != null) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("剩余 $rem%", color = quotaColor, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                if (item.resetsAt.isNotBlank()) Text("重置：${item.resetsAt}", color = colors.inkTertiary, fontSize = 11.sp)
            }
            LinearProgressIndicator(
                progress = { rem / 100f },
                color = quotaColor,
                trackColor = colors.bgSecondaryFill,
                modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp))
            )
        } else {
            Text("待探测 / 无配额数据", color = colors.inkTertiary, fontSize = 11.sp)
        }

        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onRename, enabled = isConnected && !mutating && !anySwitching) { Text("改名", color = colors.inkSecondary, fontSize = 12.sp) }
            if (canDeletePoolAccount(item)) {
                TextButton(onClick = onDelete, enabled = isConnected && !mutating && !anySwitching) { Text("删除", color = colors.danger, fontSize = 12.sp) }
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onProbeOne, enabled = isConnected && !probing) { Text("探测", color = colors.inkSecondary, fontSize = 12.sp) }
            if (!item.loggedIn && item.loginCmd.isNotBlank()) {
                TextButton(onClick = onCopyLoginCmd) {
                    Icon(Icons.Rounded.ContentCopy, contentDescription = null, tint = colors.accent, modifier = Modifier.size(14.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("复制命令", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            } else if (!item.active && item.loggedIn) {
                Button(
                    onClick = onActivate,
                    enabled = isConnected && !anySwitching && !mutating,
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                    modifier = Modifier.height(34.dp)
                ) { Text(if (switching) "切换中…" else "切换生效", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}
