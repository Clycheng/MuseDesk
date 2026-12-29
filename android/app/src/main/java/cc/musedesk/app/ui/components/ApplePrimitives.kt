package cc.musedesk.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.abs

private val AVATAR_PALETTE = listOf(
    Color(0xFF007AFF),
    Color(0xFF34C759),
    Color(0xFF5856D6),
    Color(0xFFFF9500),
    Color(0xFFAF52DE),
    Color(0xFF00B8A9),
    Color(0xFF2E7D32)
)

fun avatarColorFor(seed: String): Color {
    val idx = abs(seed.hashCode()) % AVATAR_PALETTE.size
    return AVATAR_PALETTE[idx]
}

fun parseHexColor(hex: String, fallback: Color = Color(0xFF007AFF)): Color {
    return runCatching {
        Color(android.graphics.Color.parseColor(hex.trim()))
    }.getOrDefault(fallback)
}

@Composable
fun SquircleAvatar(
    label: String,
    seed: String,
    size: Dp = 48.dp,
    cornerRadius: Dp = 12.dp,
    isGroup: Boolean = false,
    isSecretary: Boolean = false,
    badgeColor: Color? = null
) {
    val colors = LocalMuseDeskColors.current
    val bg = when {
        isSecretary -> colors.accent
        isGroup -> Color(0xFF5856D6)
        else -> avatarColorFor(seed)
    }
    val glyph = when {
        isSecretary -> "秘"
        label.isBlank() -> "M"
        else -> label.trim().take(1).uppercase(Locale.getDefault())
    }
    Box(modifier = Modifier.size(size)) {
        Box(
            modifier = Modifier
                .size(size)
                .clip(RoundedCornerShape(cornerRadius))
                .background(bg.copy(alpha = if (colors.isDark) 0.88f else 0.94f)),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = glyph,
                color = Color.White,
                fontSize = if (size >= 44.dp) 18.sp else 15.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1
            )
        }
        if (badgeColor != null) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .size(11.dp)
                    .clip(CircleShape)
                    .background(colors.bgSurface)
                    .padding(2.dp)
                    .clip(CircleShape)
                    .background(badgeColor)
            )
        }
    }
}

@Composable
fun HairlineDivider(startIndent: Dp = 0.dp) {
    val colors = LocalMuseDeskColors.current
    HorizontalDivider(
        modifier = Modifier.padding(start = startIndent),
        thickness = 0.5.dp,
        color = colors.separator
    )
}

@Composable
fun RedBadge(count: Int, modifier: Modifier = Modifier) {
    if (count <= 0) return
    val colors = LocalMuseDeskColors.current
    val text = if (count > 99) "99+" else count.toString()
    Box(
        modifier = modifier
            .height(18.dp)
            .widthIn(min = 18.dp)
            .clip(RoundedCornerShape(9.dp))
            .background(colors.danger)
            .padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = text,
            color = Color.White,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1
        )
    }
}

@Composable
fun WsStatusSlimBar(
    wsState: WsConnState,
    notice: String,
    onReconnect: () -> Unit
) {
    if (wsState == WsConnState.IDLE || (wsState == WsConnState.CONNECTED && notice.isBlank())) return
    val colors = LocalMuseDeskColors.current
    val (bg, fg, label) = when (wsState) {
        WsConnState.CONNECTED -> Triple(colors.warn.copy(alpha = 0.15f), colors.warn, notice)
        WsConnState.CONNECTING -> Triple(colors.accent.copy(alpha = 0.12f), colors.accent, "正在连接主机…")
        WsConnState.RECONNECTING -> Triple(colors.warn.copy(alpha = 0.15f), colors.warn, "连接已断开，正在重连 · 点此重试")
        WsConnState.REVOKED -> Triple(colors.danger.copy(alpha = 0.14f), colors.danger, notice.ifBlank { "你已被移出该共享协作" })
        else -> Triple(colors.danger.copy(alpha = 0.12f), colors.danger, notice.ifBlank { "主机未连接 · 点此重连" })
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(28.dp)
            .background(bg)
            .clickable(onClick = onReconnect)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center
    ) {
        Text(
            text = label,
            color = fg,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
fun InsetGroupedCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = colors.bgSurface,
        tonalElevation = 0.dp
    ) {
        Column(content = content)
    }
}

@Composable
fun SheetHandleBar() {
    val colors = LocalMuseDeskColors.current
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 10.dp, bottom = 6.dp),
        contentAlignment = Alignment.Center
    ) {
        Box(
            modifier = Modifier
                .width(36.dp)
                .height(4.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(colors.inkTertiary.copy(alpha = 0.55f))
        )
    }
}

fun formatRelativeTime(tsMillis: Long): String {
    if (tsMillis <= 0L) return ""
    val now = Calendar.getInstance()
    val target = Calendar.getInstance().apply { timeInMillis = tsMillis }
    val sameYear = now.get(Calendar.YEAR) == target.get(Calendar.YEAR)
    val sameDay = sameYear && now.get(Calendar.DAY_OF_YEAR) == target.get(Calendar.DAY_OF_YEAR)
    if (sameDay) {
        return SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(tsMillis))
    }
    val yesterday = (now.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -1) }
    if (
        yesterday.get(Calendar.YEAR) == target.get(Calendar.YEAR) &&
        yesterday.get(Calendar.DAY_OF_YEAR) == target.get(Calendar.DAY_OF_YEAR)
    ) {
        return "昨天"
    }
    return SimpleDateFormat(if (sameYear) "MM/dd" else "yy/MM/dd", Locale.getDefault()).format(Date(tsMillis))
}
