package cc.musedesk.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatMenuSheet(
    state: MuseDeskUiState,
    thread: ThreadSummary,
    onOpenMemory: () -> Unit,
    onTogglePin: () -> Unit,
    onToggleAutoTts: (Boolean) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            Text(
                text = thread.name,
                color = colors.inkPrimary,
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp)
            )
            if (!state.isSharedMember) {
                ChatMenuActionRow("对话记忆与新开一轮") {
                    onDismiss()
                    onOpenMemory()
                }
                HairlineDivider(startIndent = 20.dp)
            }
            if (!thread.isPlatformSecretary) {
                val pinned = state.pinnedThreadIds.contains(thread.id)
                ChatMenuActionRow(if (pinned) "取消置顶会话" else "置顶该会话") {
                    onTogglePin()
                    onDismiss()
                }
                HairlineDivider(startIndent = 20.dp)
            }
            ChatMenuActionRow(if (state.autoTtsEnabled) "关闭自动语音播报" else "开启自动语音播报") {
                onToggleAutoTts(!state.autoTtsEnabled)
                onDismiss()
            }
        }
    }
}

@Composable
private fun ChatMenuActionRow(title: String, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 14.dp)
    ) {
        Text(title, color = colors.inkPrimary, fontSize = 15.sp)
    }
}
