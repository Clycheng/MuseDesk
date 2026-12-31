package cc.musedesk.app.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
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
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.MessageActionHelper
import cc.musedesk.app.core.MessageDetailsParser
import cc.musedesk.app.core.MessageStepsState
import cc.musedesk.app.core.messageStepsKey
import cc.musedesk.app.state.LocalMediaAndStepsActions
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.NativeMarkdownView
import cc.musedesk.app.ui.components.formatRelativeTime
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MessageBubbleItem(
    msg: ChatMessageItem,
    currentUserId: String,
    agentName: String,
    onOpenDetailsSheet: (String, String) -> Unit,
    onRequestFullBody: () -> Unit,
    onSpeak: () -> Unit,
    onLongPress: (String) -> Unit = {},
    threadId: String = "",
    stepsState: MessageStepsState = MessageStepsState()
) {
    val colors = LocalMuseDeskColors.current
    val haptic = LocalHapticFeedback.current
    val mediaSteps = LocalMediaAndStepsActions.current
    val isUser = msg.from == "user"
    val isOtherMember = isUser && (
        (msg.senderUserId.isNotBlank() && currentUserId.isNotBlank() && msg.senderUserId != currentUserId) ||
            (msg.senderRole == "member" && currentUserId.isNotBlank() && msg.senderUserId != currentUserId)
    )
    val isOwnBubble = isUser && !isOtherMember
    val senderLabel = remember(msg.from, msg.senderUserId, msg.senderName, msg.senderRole, currentUserId, agentName) {
        MessageActionHelper.resolveSenderLabel(msg, currentUserId, agentName)
    }
    val canLongPress = !msg.streaming && msg.text.isNotBlank()
    val split = remember(msg.text, msg.streaming) {
        if (isUser) null else MessageDetailsParser.split(msg.text, msg.streaming)
    }
    var inlineExpanded by remember(msg.id) { mutableStateOf(false) }

    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = if (isOwnBubble) Alignment.End else Alignment.Start
    ) {
        if (!isOwnBubble) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(start = 4.dp, bottom = 3.dp)
            ) {
                val senderTitle = if (isOtherMember) msg.senderName.ifBlank { "协作成员" } else agentName
                Text(
                    text = senderTitle,
                    color = colors.inkSecondary,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium
                )
                if (isOtherMember) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = "成员",
                        color = colors.memberBubble,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(colors.memberBubble.copy(alpha = 0.14f))
                            .padding(horizontal = 5.dp, vertical = 1.dp)
                    )
                }
                if (msg.ts > 0L) {
                    Spacer(Modifier.width(6.dp))
                    Text(formatRelativeTime(msg.ts), color = colors.inkTertiary, fontSize = 11.sp)
                }
            }
        }

        val bubbleColor = when {
            isOwnBubble -> colors.accent
            isOtherMember -> colors.memberBubble
            else -> colors.bgSurface
        }
        val textColor = if (isOwnBubble || isOtherMember) Color.White else colors.inkPrimary
        val bubbleShape = RoundedCornerShape(
            topStart = 18.dp,
            topEnd = 18.dp,
            bottomStart = if (isOwnBubble) 18.dp else 4.dp,
            bottomEnd = if (isOwnBubble) 4.dp else 18.dp
        )

        Surface(
            shape = bubbleShape,
            color = bubbleColor,
            tonalElevation = 0.dp,
            modifier = Modifier
                .widthIn(max = 310.dp)
                .clip(bubbleShape)
                .combinedClickable(
                    enabled = canLongPress,
                    onClick = {},
                    onLongClick = {
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        onLongPress(senderLabel)
                    }
                )
        ) {
            Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                if (isUser) {
                    Text(
                        text = msg.text,
                        color = textColor,
                        fontSize = 15.sp,
                        lineHeight = 22.sp
                    )
                } else {
                    NativeMarkdownView(
                        markdown = split?.summary ?: msg.text,
                        textColor = textColor,
                        fontSize = 15.sp,
                        lineHeight = 22.sp
                    )
                }
                if (msg.streaming) {
                    Spacer(Modifier.height(4.dp))
                    Text("生成中…", color = colors.accent, fontSize = 11.sp)
                }

                if (split != null && split.hasDetails) {
                    Spacer(Modifier.height(8.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        if (split.hiddenRiskFlags.isNotEmpty()) {
                            Text(
                                text = "⚠ 含风险项 (${split.hiddenRiskFlags.joinToString("·")})",
                                color = colors.danger,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(colors.danger.copy(alpha = 0.12f))
                                    .padding(horizontal = 6.dp, vertical = 2.dp)
                            )
                        }
                        Text(
                            text = when {
                                split.shouldUseSheet -> "查看完整详情 →"
                                inlineExpanded -> "收起详情"
                                else -> "展开详情"
                            },
                            color = colors.accent,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.clickable {
                                if (split.shouldUseSheet) {
                                    onOpenDetailsSheet("$agentName · 完整详情", split.details)
                                } else {
                                    inlineExpanded = !inlineExpanded
                                }
                            }
                        )
                    }
                    if (!split.shouldUseSheet && inlineExpanded) {
                        Spacer(Modifier.height(8.dp))
                        HairlineDivider()
                        Spacer(Modifier.height(8.dp))
                        NativeMarkdownView(
                            markdown = split.details,
                            textColor = colors.inkSecondary,
                            fontSize = 13.5.sp,
                            lineHeight = 20.sp
                        )
                    }
                }

                if (msg.textTruncated && msg.dbId > 0L) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "加载完整正文 →",
                        color = if (isOwnBubble) Color.White else colors.accent,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier.clickable(onClick = onRequestFullBody)
                    )
                }

                if (msg.attachments.isNotEmpty() && threadId.isNotBlank()) {
                    Spacer(Modifier.height(6.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        msg.attachments.forEach { att ->
                            val isImg = att.mimeType.startsWith("image/", ignoreCase = true)
                            Text(
                                text = "${if (isImg) "🖼" else "📎"} ${att.name.ifBlank { att.id }}",
                                color = if (isOwnBubble) Color.White else colors.accent,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (isOwnBubble) Color.White.copy(alpha = 0.16f) else colors.bgSecondaryFill)
                                    .clickable { mediaSteps?.openChatAttachment(threadId, att) }
                                    .padding(horizontal = 8.dp, vertical = 4.dp)
                            )
                        }
                    }
                }

                if (!isUser && msg.dbId > 0L && threadId.isNotBlank() && (msg.hasSteps || msg.stepsCount > 0 || msg.stepsRaw.isNotBlank())) {
                    val sKey = messageStepsKey(threadId, msg.dbId)
                    val sLoading = sKey in stepsState.loadingKeys
                    val sExpanded = sKey in stepsState.expandedKeys
                    val sEntries = stepsState.stepsByKey[sKey].orEmpty()
                    val sErr = stepsState.errorByKey[sKey].orEmpty()
                    val countHint = if (msg.stepsCount > 0) " (${msg.stepsCount})" else if (sEntries.isNotEmpty()) " (${sEntries.size})" else ""
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = when {
                            sLoading -> "正在加载执行轨迹…"
                            sExpanded -> "收起执行轨迹$countHint"
                            else -> "查看执行轨迹$countHint →"
                        },
                        color = colors.accent,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier.clickable(enabled = !sLoading) { mediaSteps?.toggleOrFetchSteps(threadId, msg) }
                    )
                    if (sErr.isNotBlank()) {
                        Text(sErr, color = colors.danger, fontSize = 11.sp, modifier = Modifier.padding(top = 3.dp))
                    }
                    if (sExpanded && sEntries.isNotEmpty()) {
                        Column(
                            modifier = Modifier.fillMaxWidth().padding(top = 5.dp)
                                .clip(RoundedCornerShape(8.dp)).background(colors.bgCanvas).padding(8.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            sEntries.take(20).forEach { entry ->
                                val line = listOfNotNull(entry.name.takeIf { it.isNotBlank() }, entry.summary.takeIf { it.isNotBlank() }).joinToString(" · ")
                                Text(line, color = colors.inkSecondary, fontSize = 11.sp, lineHeight = 16.sp)
                            }
                        }
                    }
                }

                if (!isUser && !msg.streaming && msg.text.isNotBlank()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 6.dp),
                        horizontalArrangement = Arrangement.End
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.VolumeUp,
                            contentDescription = "朗读摘要",
                            tint = colors.inkTertiary,
                            modifier = Modifier
                                .size(16.dp)
                                .clickable(onClick = onSpeak)
                        )
                    }
                }
            }
        }
    }
}
