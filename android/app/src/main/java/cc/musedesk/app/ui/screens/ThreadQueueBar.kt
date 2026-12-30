package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bolt
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.QueuedMessageItem
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

data class ThreadQueueCallbacks(
    val onSteerNow: () -> Unit,
    val onRemoveItem: (messageId: String) -> Unit,
    val onClearAll: () -> Unit
)

fun formatQueuedPreview(item: QueuedMessageItem): String {
    val clean = item.text.replace('\n', ' ').trim()
    return when {
        clean.isNotEmpty() && item.attachmentCount > 0 -> "$clean [附 ${item.attachmentCount} 张图片]"
        clean.isNotEmpty() -> clean
        item.attachmentCount > 0 -> "[附 ${item.attachmentCount} 张图片]"
        else -> "（待发送消息）"
    }
}

@Composable
fun ThreadQueueBar(
    items: List<QueuedMessageItem>,
    canControl: Boolean,
    isConnected: Boolean,
    callbacks: ThreadQueueCallbacks
) {
    if (items.isEmpty()) return
    val colors = LocalMuseDeskColors.current
    var expanded by remember(items.size) { mutableStateOf(items.size <= 1) }
    val shown = if (expanded) items else items.take(1)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.bgSurface)
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(colors.bgCanvas)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .weight(1f)
                    .clickable(enabled = items.size > 1) { expanded = !expanded }
            ) {
                Text(
                    text = "待发送队列（${items.size} 条）",
                    color = colors.accent,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )
                if (items.size > 1) {
                    Spacer(Modifier.width(2.dp))
                    Icon(
                        imageVector = if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                        contentDescription = if (expanded) "收起队列" else "展开全部",
                        tint = colors.inkSecondary,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
            if (canControl) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(colors.accent.copy(alpha = if (isConnected) 0.14f else 0.06f))
                            .clickable(enabled = isConnected, onClick = callbacks.onSteerNow)
                            .padding(horizontal = 8.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.Bolt, contentDescription = "立刻插队", tint = colors.accent, modifier = Modifier.size(13.dp))
                        Spacer(Modifier.width(2.dp))
                        Text("立刻插队", color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Text(
                        text = "清空",
                        color = if (isConnected) colors.danger else colors.inkTertiary,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(enabled = isConnected, onClick = callbacks.onClearAll)
                            .padding(horizontal = 6.dp, vertical = 3.dp)
                    )
                }
            }
        }

        shown.forEachIndexed { idx, item ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "${idx + 1}. ${formatQueuedPreview(item)}",
                    color = colors.inkPrimary,
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                if (canControl) {
                    IconButton(
                        onClick = { callbacks.onRemoveItem(item.id) },
                        enabled = isConnected,
                        modifier = Modifier.size(26.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = "移除排队消息",
                            tint = colors.inkSecondary,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                }
            }
        }
    }
}
