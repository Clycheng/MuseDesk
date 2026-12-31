package cc.musedesk.app.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.components.formatRelativeTime
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun formatThreadPreview(rawPreview: String, threadType: String): String =
    rawPreview
        .replace("<!--MUSEDESK_DETAILS-->", " ")
        .replace("\n", " ")
        .trim()
        .ifBlank { if (threadType == "group") "团队群聊" else "点击开始对话" }

internal fun shouldShowMessagesSchedules(isSharedMember: Boolean): Boolean = !isSharedMember

internal fun shouldShowNeedsUserBadge(needsUser: Boolean, isSharedMember: Boolean): Boolean =
    needsUser && !isSharedMember

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ThreadMessageRow(
    thread: ThreadSummary,
    isPinned: Boolean,
    isUnread: Boolean,
    hasPendingApproval: Boolean,
    showNeedsUser: Boolean,
    onClick: () -> Unit,
    onTogglePin: () -> Unit,
    onMarkRead: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    var showMenu by remember { mutableStateOf(false) }
    val rowBg = if (isPinned) colors.bgPinnedRow else colors.bgSurface
    val isRunning = thread.typingAgentIds.isNotEmpty() || thread.runStatus == "running"

    SwipeableThreadRow(
        canTogglePin = !thread.isPlatformSecretary,
        isPinned = isPinned,
        onTogglePin = onTogglePin,
        onMarkRead = onMarkRead
    ) { isRevealed, closeSwipe ->
        Box(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(72.dp)
                    .background(rowBg)
                    .combinedClickable(
                        onClick = { if (isRevealed) closeSwipe() else onClick() },
                        onLongClick = { if (isRevealed) closeSwipe() else showMenu = true }
                    )
                    .padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box {
                    SquircleAvatar(
                        label = thread.name,
                        seed = thread.id,
                        size = 48.dp,
                        cornerRadius = 12.dp,
                        isGroup = thread.type == "group",
                        isSecretary = thread.isPlatformSecretary
                    )
                    if (isUnread) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .size(10.dp)
                                .clip(CircleShape)
                                .background(colors.danger)
                        )
                    }
                }
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = thread.name, color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.Medium,
                            maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)
                        )
                        if (isPinned) {
                            Icon(Icons.Rounded.PushPin, contentDescription = "已置顶", tint = colors.inkTertiary, modifier = Modifier.size(13.dp))
                            Spacer(Modifier.width(4.dp))
                        }
                        Text(text = formatRelativeTime(thread.lastMessageAt), color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (hasPendingApproval) {
                            Text("[待拍板] ", color = Color(0xFFFF5E3A), fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        } else if (isRunning) {
                            Text("正在处理… ", color = colors.accent, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        } else if (showNeedsUser) {
                            Text(
                                text = "待回复", color = colors.warn, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.padding(end = 6.dp).clip(RoundedCornerShape(6.dp))
                                    .background(colors.warn.copy(alpha = 0.14f)).padding(horizontal = 6.dp, vertical = 1.dp)
                            )
                        }
                        Text(
                            text = formatThreadPreview(thread.lastMessagePreview, thread.type),
                            color = colors.inkSecondary, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
            DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                if (!thread.isPlatformSecretary) {
                    DropdownMenuItem(
                        text = { Text(if (isPinned) "取消置顶" else "置顶会话") },
                        onClick = { showMenu = false; onTogglePin() }
                    )
                }
                DropdownMenuItem(text = { Text("标为已读") }, onClick = { showMenu = false; onMarkRead() })
            }
        }
    }
}
