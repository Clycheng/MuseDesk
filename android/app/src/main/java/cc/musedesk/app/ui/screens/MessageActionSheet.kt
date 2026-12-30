package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.material.icons.automirrored.rounded.Reply
import androidx.compose.material.icons.automirrored.rounded.ShortText
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.MessageActionHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MessageActionSheet(
    msg: ChatMessageItem,
    senderLabel: String,
    onQuoteReply: () -> Unit,
    onShowToast: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val summaryPreview = MessageActionHelper.extractCopyableSummary(msg)
    val showSummaryCopy = MessageActionHelper.hasDistinctSummary(msg)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 18.dp, vertical = 6.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.bgCanvas)
                    .padding(horizontal = 12.dp, vertical = 10.dp)
            ) {
                Text(senderLabel, color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                Spacer(Modifier.height(3.dp))
                Text(
                    text = summaryPreview.ifBlank { msg.text.trim() },
                    color = colors.inkPrimary,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(Modifier.height(6.dp))
            MessageActionRow(icon = Icons.Rounded.ContentCopy, label = "复制全文") {
                val full = MessageActionHelper.extractCopyableFullText(msg)
                if (full.isNotEmpty()) {
                    clipboard.setText(AnnotatedString(full))
                    onShowToast("已复制全文")
                }
                onDismiss()
            }
            if (showSummaryCopy) {
                HairlineDivider(startIndent = 52.dp)
                MessageActionRow(icon = Icons.AutoMirrored.Rounded.ShortText, label = "复制摘要") {
                    val summary = MessageActionHelper.extractCopyableSummary(msg)
                    if (summary.isNotEmpty()) {
                        clipboard.setText(AnnotatedString(summary))
                        onShowToast("已复制核心摘要")
                    }
                    onDismiss()
                }
            }
            HairlineDivider(startIndent = 52.dp)
            MessageActionRow(icon = Icons.AutoMirrored.Rounded.Reply, label = "引用回复") {
                onQuoteReply()
                onDismiss()
            }
        }
    }
}

@Composable
private fun MessageActionRow(icon: ImageVector, label: String, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(icon, contentDescription = null, tint = colors.accent, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(12.dp))
        Text(label, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
    }
}
