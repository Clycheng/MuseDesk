package cc.musedesk.app.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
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
import cc.musedesk.app.state.LocalMediaAndStepsActions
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
    stepsState: MessageStepsState = MessageStepsState(),
    isSharedMember: Boolean = false
) {
    val colors = LocalMuseDeskColors.current
    val haptic = LocalHapticFeedback.current
    val mediaSteps = LocalMediaAndStepsActions.current
    val flags = resolveBubbleSenderFlags(msg, currentUserId)
    val isUser = flags.isUser
    val isOtherMember = flags.isOtherMember
    val isOwnBubble = flags.isOwnBubble
    val senderLabel = remember(msg.from, msg.senderUserId, msg.senderName, msg.senderRole, currentUserId, agentName) {
        MessageActionHelper.resolveSenderLabel(msg, currentUserId, agentName)
    }
    val canLongPress = !msg.streaming && msg.text.isNotBlank()
    val split = remember(msg.text, msg.streaming) {
        if (isUser) null else MessageDetailsParser.split(msg.text, msg.streaming)
    }
    var inlineExpanded by remember(msg.id) { mutableStateOf(false) }
    val imageAttachments = remember(msg.attachments) { msg.attachments.filter(::isImageAttachment) }
    val otherAttachments = remember(msg.attachments) { msg.attachments.filterNot(::isImageAttachment) }
    val inlineImages = remember(msg.text, msg.streaming, msg.attachments, isSharedMember, isUser) {
        if (isUser || msg.streaming || isSharedMember) emptyList() else resolveBubbleInlineImages(msg.text, msg.attachments, isSharedMember)
    }

    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = if (isOwnBubble) Alignment.End else Alignment.Start
    ) {
        if (!isOwnBubble) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(start = 4.dp, bottom = 3.dp)) {
                val senderTitle = if (isOtherMember) msg.senderName.ifBlank { "协作成员" } else agentName
                Text(text = senderTitle, color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                if (isOtherMember) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = "成员",
                        color = colors.memberBubble,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clip(RoundedCornerShape(4.dp)).background(colors.memberBubble.copy(alpha = 0.14f)).padding(horizontal = 5.dp, vertical = 1.dp)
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
            topStart = 18.dp, topEnd = 18.dp,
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
                    Text(text = msg.text, color = textColor, fontSize = 15.sp, lineHeight = 22.sp)
                } else {
                    NativeMarkdownView(markdown = split?.summary ?: msg.text, textColor = textColor, fontSize = 15.sp, lineHeight = 22.sp)
                }
                if (msg.streaming) {
                    Spacer(Modifier.height(4.dp))
                    Text("生成中…", color = colors.accent, fontSize = 11.sp)
                }
                if (split != null && split.hasDetails) {
                    MessageDetailsSection(
                        split = split, agentName = agentName, inlineExpanded = inlineExpanded,
                        onToggleInline = { inlineExpanded = !inlineExpanded }, onOpenDetailsSheet = onOpenDetailsSheet
                    )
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
                if ((imageAttachments.isNotEmpty() && threadId.isNotBlank()) || inlineImages.isNotEmpty()) {
                    MessageImageGrid(
                        threadId = threadId, imageAttachments = if (threadId.isNotBlank()) imageAttachments else emptyList(),
                        inlineImages = inlineImages, isOwnBubble = isOwnBubble, isSharedMember = isSharedMember,
                        onOpenAttachment = { att, gal, idx -> mediaSteps?.openChatAttachment(threadId, att, gal, idx) },
                        onOpenWorkspaceImage = { ref, gal, idx -> mediaSteps?.openWorkspaceImage(ref.path, ref.name, gal, idx) }
                    )
                }
                if (otherAttachments.isNotEmpty() && threadId.isNotBlank()) {
                    MessageAttachmentsSection(
                        attachments = otherAttachments, isOwnBubble = isOwnBubble,
                        onOpenAttachment = { att -> mediaSteps?.openChatAttachment(threadId, att) }
                    )
                }
                if (!isUser && msg.dbId > 0L && threadId.isNotBlank() && (msg.hasSteps || msg.stepsCount > 0 || msg.stepsRaw.isNotBlank())) {
                    MessageExecutionStepsSection(
                        msg = msg, threadId = threadId, stepsState = stepsState,
                        onToggleSteps = { mediaSteps?.toggleOrFetchSteps(threadId, msg) }
                    )
                }
                if (!isUser && !msg.streaming && msg.text.isNotBlank()) {
                    Row(modifier = Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.End) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.VolumeUp,
                            contentDescription = "朗读摘要",
                            tint = colors.inkTertiary,
                            modifier = Modifier.size(16.dp).clickable(onClick = onSpeak)
                        )
                    }
                }
            }
        }
    }
}
