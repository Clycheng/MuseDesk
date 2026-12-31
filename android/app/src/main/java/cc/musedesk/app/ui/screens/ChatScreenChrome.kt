package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBackIos
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.StopCircle
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.UiPolishHelpers
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.media.VoiceUiState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkflowRelayHelper
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.NativeMarkdownView
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.WsStatusSlimBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun shouldShowChatGeneratingBar(
    isSharedMember: Boolean,
    typingAgentIds: List<String>,
    runStatus: String
): Boolean = !isSharedMember && (typingAgentIds.isNotEmpty() || runStatus == "running")

@Composable
internal fun ChatTopChrome(
    state: MuseDeskUiState,
    thread: ThreadSummary,
    agentNames: Map<String, String>,
    unreadOthers: Int,
    voiceState: VoiceUiState,
    onBack: () -> Unit,
    onOpenMenu: () -> Unit,
    onStopSpeak: () -> Unit,
    onReconnect: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val isConnected = state.wsState == WsConnState.CONNECTED

    Row(
        modifier = Modifier.fillMaxWidth().height(48.dp).background(colors.bgSurface).padding(horizontal = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Row(
            modifier = Modifier.clip(RoundedCornerShape(10.dp)).clickable(onClick = onBack).padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.AutoMirrored.Rounded.ArrowBackIos, contentDescription = "返回消息列表", tint = colors.accent, modifier = Modifier.size(18.dp))
            Text(text = if (unreadOthers > 0) "消息 ($unreadOthers)" else "消息", color = colors.accent, fontSize = 15.sp, fontWeight = FontWeight.Medium)
        }

        Column(modifier = Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(thread.name, color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val subtitle = UiPolishHelpers.formatChatSubtitle(thread, agentNames, state.workspaceName(thread.workspaceId))
            Text(subtitle, color = if (thread.typingAgentIds.isNotEmpty()) colors.accent else colors.inkSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }

        IconButton(onClick = onOpenMenu) {
            Icon(Icons.Rounded.MoreHoriz, contentDescription = "会话设置", tint = colors.inkPrimary)
        }
    }
    HairlineDivider()
    WsStatusSlimBar(state.wsState, state.wsNotice, onReconnect)
    if (thread.type == "group" && thread.workflow != null) {
        WorkflowProgressStrip(thread.workflow, agentNames, thread.id, state.isSharedMember, isConnected)
    }
    if (WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(thread, state.isNonOwner)) {
        RelayCheckpointBanner(thread, state.isNonOwner, isConnected)
    }
    if (voiceState.speaking) {
        Row(
            modifier = Modifier.fillMaxWidth().height(34.dp).background(colors.accent.copy(alpha = 0.12f)).clickable(onClick = onStopSpeak).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center
        ) {
            Icon(Icons.Rounded.StopCircle, contentDescription = "停止播报", tint = colors.accent, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
            Text("${voiceState.speakingLabel.ifBlank { "AI 语音播报中" }} · 点击停止", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
internal fun ChatGeneratingBar(isSharedMember: Boolean, thread: ThreadSummary, onInterrupt: () -> Unit) {
    if (!shouldShowChatGeneratingBar(isSharedMember, thread.typingAgentIds, thread.runStatus)) return
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier.fillMaxWidth().background(colors.bgSurface).padding(horizontal = 16.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text("AI 正在生成回复…", color = colors.inkSecondary, fontSize = 12.sp)
        Row(
            modifier = Modifier.clip(RoundedCornerShape(14.dp)).background(colors.danger.copy(alpha = 0.14f))
                .clickable(onClick = onInterrupt).padding(horizontal = 10.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.Rounded.StopCircle, contentDescription = "停止生成", tint = colors.danger, modifier = Modifier.size(15.dp))
            Spacer(Modifier.width(4.dp))
            Text("停止", color = colors.danger, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatBottomSheets(
    state: MuseDeskUiState,
    thread: ThreadSummary,
    actionTarget: Pair<ChatMessageItem, String>?,
    onQuoteReply: (ChatMessageItem, String) -> Unit,
    onDismissAction: () -> Unit,
    detailSheetTitle: String,
    detailSheetContent: String,
    onDismissDetail: () -> Unit,
    showMenuSheet: Boolean,
    onDismissMenu: () -> Unit,
    onOpenMemory: () -> Unit,
    onOpenDiff: () -> Unit,
    onClearThread: () -> Unit,
    onTogglePin: () -> Unit,
    onToggleAutoTts: (Boolean) -> Unit,
    onShowToast: (String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    actionTarget?.let { (targetMsg, sender) ->
        MessageActionSheet(
            msg = targetMsg,
            senderLabel = sender,
            onQuoteReply = { onQuoteReply(targetMsg, sender) },
            onShowToast = onShowToast,
            onDismiss = onDismissAction
        )
    }
    if (detailSheetContent.isNotBlank()) {
        ModalBottomSheet(
            onDismissRequest = onDismissDetail,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = colors.bgElevated,
            dragHandle = { SheetHandleBar() }
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().fillMaxHeight(0.84f)
                    .verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 32.dp)
            ) {
                Text(detailSheetTitle.ifBlank { "完整详情" }, color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(12.dp))
                NativeMarkdownView(markdown = detailSheetContent, textColor = colors.inkPrimary, fontSize = 14.sp, lineHeight = 22.sp)
            }
        }
    }
    if (showMenuSheet) {
        ChatMenuSheet(
            state = state, thread = thread, onOpenMemory = onOpenMemory, onOpenDiff = onOpenDiff,
            onClearThread = onClearThread, onTogglePin = onTogglePin, onToggleAutoTts = onToggleAutoTts, onDismiss = onDismissMenu
        )
    }
}
