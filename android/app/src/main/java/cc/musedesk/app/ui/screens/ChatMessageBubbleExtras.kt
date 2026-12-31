package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.MessageAttachmentItem
import cc.musedesk.app.core.MessageDetailsParser
import cc.musedesk.app.core.MessageStepsState
import cc.musedesk.app.core.StepLogEntry
import cc.musedesk.app.core.messageStepsKey
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.NativeMarkdownView
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal data class BubbleSenderFlags(
    val isUser: Boolean,
    val isOtherMember: Boolean,
    val isOwnBubble: Boolean
)

internal fun resolveBubbleSenderFlags(msg: ChatMessageItem, currentUserId: String): BubbleSenderFlags {
    val isUser = msg.from == "user"
    val isOtherMember = isUser && (
        (msg.senderUserId.isNotBlank() && currentUserId.isNotBlank() && msg.senderUserId != currentUserId) ||
            (msg.senderRole == "member" && currentUserId.isNotBlank() && msg.senderUserId != currentUserId)
    )
    return BubbleSenderFlags(isUser = isUser, isOtherMember = isOtherMember, isOwnBubble = isUser && !isOtherMember)
}

internal fun formatStepsToggleLabel(loading: Boolean, expanded: Boolean, count: Int): String {
    val countHint = if (count > 0) " ($count)" else ""
    return when {
        loading -> "正在加载执行轨迹…"
        expanded -> "收起执行轨迹$countHint"
        else -> "查看执行轨迹$countHint →"
    }
}

internal fun formatStepEntryLine(entry: StepLogEntry): String =
    listOfNotNull(entry.name.takeIf { it.isNotBlank() }, entry.summary.takeIf { it.isNotBlank() }).joinToString(" · ")

@Composable
internal fun MessageDetailsSection(
    split: MessageDetailsParser.SplitResult,
    agentName: String,
    inlineExpanded: Boolean,
    onToggleInline: () -> Unit,
    onOpenDetailsSheet: (String, String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Spacer(Modifier.height(8.dp))
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (split.hiddenRiskFlags.isNotEmpty()) {
            Text(
                text = "⚠ 含风险项 (${split.hiddenRiskFlags.joinToString("·")})",
                color = colors.danger,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.danger.copy(alpha = 0.12f)).padding(horizontal = 6.dp, vertical = 2.dp)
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
                if (split.shouldUseSheet) onOpenDetailsSheet("$agentName · 完整详情", split.details)
                else onToggleInline()
            }
        )
    }
    if (!split.shouldUseSheet && inlineExpanded) {
        Spacer(Modifier.height(8.dp))
        HairlineDivider()
        Spacer(Modifier.height(8.dp))
        NativeMarkdownView(markdown = split.details, textColor = colors.inkSecondary, fontSize = 13.5.sp, lineHeight = 20.sp)
    }
}

@Composable
internal fun MessageAttachmentsSection(
    attachments: List<MessageAttachmentItem>,
    isOwnBubble: Boolean,
    onOpenAttachment: (MessageAttachmentItem) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Spacer(Modifier.height(6.dp))
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        attachments.forEach { att ->
            val isImg = att.mimeType.startsWith("image/", ignoreCase = true)
            Text(
                text = "${if (isImg) "🖼" else "📎"} ${att.name.ifBlank { att.id }}",
                color = if (isOwnBubble) Color.White else colors.accent,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (isOwnBubble) Color.White.copy(alpha = 0.16f) else colors.bgSecondaryFill)
                    .clickable { onOpenAttachment(att) }
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            )
        }
    }
}

@Composable
internal fun MessageExecutionStepsSection(
    msg: ChatMessageItem,
    threadId: String,
    stepsState: MessageStepsState,
    onToggleSteps: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val sKey = messageStepsKey(threadId, msg.dbId)
    val sLoading = sKey in stepsState.loadingKeys
    val sExpanded = sKey in stepsState.expandedKeys
    val sEntries = stepsState.stepsByKey[sKey].orEmpty()
    val sErr = stepsState.errorByKey[sKey].orEmpty()
    val displayCount = if (msg.stepsCount > 0) msg.stepsCount else sEntries.size
    Spacer(Modifier.height(6.dp))
    Text(
        text = formatStepsToggleLabel(sLoading, sExpanded, displayCount),
        color = colors.accent,
        fontSize = 12.sp,
        fontWeight = FontWeight.Medium,
        modifier = Modifier.clickable(enabled = !sLoading) { onToggleSteps() }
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
                Text(formatStepEntryLine(entry), color = colors.inkSecondary, fontSize = 11.sp, lineHeight = 16.sp)
            }
        }
    }
}
