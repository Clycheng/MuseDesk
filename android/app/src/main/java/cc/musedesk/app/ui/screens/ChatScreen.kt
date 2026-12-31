package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.MessageActionHelper
import cc.musedesk.app.core.MessageDetailsParser
import cc.musedesk.app.core.OutgoingImageAttachment
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.UiPolishHelpers
import cc.musedesk.app.media.VoiceUiState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.NativeMarkdownView
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.WsStatusSlimBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    state: MuseDeskUiState,
    thread: ThreadSummary,
    pendingImages: List<OutgoingImageAttachment>,
    onRemoveImage: (Int) -> Unit,
    onPickImages: () -> Unit,
    voiceState: VoiceUiState,
    onBack: () -> Unit,
    onSendText: (String) -> Unit,
    onLoadOlder: () -> Unit,
    onRequestFullBody: (Long) -> Unit,
    onTogglePin: () -> Unit,
    onToggleAutoTts: (Boolean) -> Unit,
    onOpenMemory: () -> Unit,
    onOpenDiff: () -> Unit,
    onInterrupt: () -> Unit,
    onClearThread: () -> Unit,
    queueCallbacks: ThreadQueueCallbacks,
    onSpeakMessage: (String, String) -> Unit,
    onStopSpeak: () -> Unit,
    onVoicePressDown: () -> Unit,
    onVoiceReleaseCommit: () -> Unit,
    onVoiceCancel: () -> Unit,
    onShowToast: (String) -> Unit,
    onReconnect: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val listState = rememberLazyListState()
    var draftText by remember(thread.id) { mutableStateOf("") }
    var focusNonce by remember(thread.id) { mutableIntStateOf(0) }
    var actionTarget by remember(thread.id) { mutableStateOf<Pair<ChatMessageItem, String>?>(null) }
    var showMenuSheet by remember { mutableStateOf(false) }
    var detailSheetTitle by remember { mutableStateOf("") }
    var detailSheetContent by remember { mutableStateOf("") }
    var holdingVoice by remember { mutableStateOf(false) }
    var cancelVoiceZone by remember { mutableStateOf(false) }

    val agentNames = remember(state.agents) { state.agents.associate { it.id to it.name } }
    val groupAgents = remember(state.agents, thread.members) {
        if (thread.type != "group") emptyList()
        else state.agents.filter { thread.members.contains(it.id) }
    }
    val unreadOthers = remember(state.threads, state.readWatermarks, state.readTimestamps, state.openThreadId) {
        state.totalUnreadCount()
    }

    val tailMessageId = thread.messages.lastOrNull()?.id
    LaunchedEffect(thread.id, tailMessageId) {
        if (thread.messages.isNotEmpty()) {
            listState.animateScrollToItem(thread.messages.lastIndex)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgCanvas)
            .statusBarsPadding()
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // 48dp Apple Chat Top Bar
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .background(colors.bgSurface)
                    .padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(onClick = onBack)
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.ArrowBackIos,
                        contentDescription = "返回消息列表",
                        tint = colors.accent,
                        modifier = Modifier.size(18.dp)
                    )
                    Text(
                        text = if (unreadOthers > 0) "消息 ($unreadOthers)" else "消息",
                        color = colors.accent,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Medium
                    )
                }

                Column(
                    modifier = Modifier.weight(1f),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        text = thread.name,
                        color = colors.inkPrimary,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    val subtitle = UiPolishHelpers.formatChatSubtitle(thread, agentNames, state.workspaceName(thread.workspaceId))
                    Text(
                        text = subtitle,
                        color = if (thread.typingAgentIds.isNotEmpty()) colors.accent else colors.inkSecondary,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                IconButton(onClick = { showMenuSheet = true }) {
                    Icon(Icons.Rounded.MoreHoriz, contentDescription = "会话设置", tint = colors.inkPrimary)
                }
            }
            HairlineDivider()
            WsStatusSlimBar(state.wsState, state.wsNotice, onReconnect)
            if (thread.type == "group" && thread.workflow != null) {
                WorkflowProgressStrip(thread.workflow, agentNames, thread.id, state.isSharedMember, state.wsState == cc.musedesk.app.core.WsConnState.CONNECTED)
            }
            if (cc.musedesk.app.state.WorkflowRelayHelper.shouldMountRuntimeOrRelayBanner(thread, state.isNonOwner)) {
                RelayCheckpointBanner(thread, state.isNonOwner, state.wsState == cc.musedesk.app.core.WsConnState.CONNECTED)
            }

            // 34dp TTS Playing Banner
            if (voiceState.speaking) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(34.dp)
                        .background(colors.accent.copy(alpha = 0.12f))
                        .clickable(onClick = onStopSpeak)
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.StopCircle,
                        contentDescription = "停止播报",
                        tint = colors.accent,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = "${voiceState.speakingLabel.ifBlank { "AI 语音播报中" }} · 点击停止",
                        color = colors.accent,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            }

            // Messages Stream
            LazyColumn(
                state = listState,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (thread.hasMoreBefore) {
                    item(key = "load_older") {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 4.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            val loading = state.loadingThreadIds.contains(thread.id)
                            Text(
                                text = if (loading) "正在加载更早消息…" else "加载更早消息",
                                color = colors.accent,
                                fontSize = 13.sp,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable(enabled = !loading, onClick = onLoadOlder)
                                    .padding(horizontal = 12.dp, vertical = 6.dp)
                            )
                        }
                    }
                }

                items(thread.messages, key = { it.id }) { msg ->
                    MessageBubbleItem(
                        msg = msg,
                        currentUserId = state.user?.id.orEmpty(),
                        agentName = agentNames[msg.from] ?: msg.from,
                        onOpenDetailsSheet = { title, content ->
                            detailSheetTitle = title
                            detailSheetContent = content
                        },
                        onRequestFullBody = { onRequestFullBody(msg.dbId) },
                        onSpeak = {
                            val spoken = MessageDetailsParser.extractSpokenSummary(msg.text)
                            val who = agentNames[msg.from] ?: "AI 员工"
                            onSpeakMessage(spoken, "$who 语音播报中")
                        },
                        onLongPress = { sender -> actionTarget = msg to sender },
                        threadId = thread.id,
                        stepsState = state.filesState.messageSteps
                    )
                }
            }

            if (!state.isSharedMember && (thread.typingAgentIds.isNotEmpty() || thread.runStatus == "running")) {
                Row(
                    modifier = Modifier.fillMaxWidth().background(colors.bgSurface).padding(horizontal = 16.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text("AI 正在生成回复…", color = colors.inkSecondary, fontSize = 12.sp)
                    Row(
                        modifier = Modifier.clip(RoundedCornerShape(14.dp))
                            .background(colors.danger.copy(alpha = 0.14f))
                            .clickable(onClick = onInterrupt)
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.StopCircle, contentDescription = "停止生成", tint = colors.danger, modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("停止", color = colors.danger, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            ThreadQueueBar(
                items = thread.queuedMessages,
                canControl = !state.isNonOwner,
                isConnected = state.wsState == cc.musedesk.app.core.WsConnState.CONNECTED,
                callbacks = queueCallbacks
            )

            ChatInputBar(
                text = draftText,
                onTextChange = { draftText = it },
                pendingImages = pendingImages,
                onRemoveImage = onRemoveImage,
                onPickImages = onPickImages,
                onSendText = {
                    val toSend = draftText
                    draftText = ""
                    onSendText(toSend)
                },
                groupAgents = groupAgents,
                voiceState = voiceState,
                onVoicePressDown = onVoicePressDown,
                onVoiceReleaseCommit = onVoiceReleaseCommit,
                onVoiceCancel = onVoiceCancel,
                onHoldingCancelChanged = { cancelVoiceZone = it },
                onHoldingChanged = { holdingVoice = it },
                focusNonce = focusNonce
            )
        }

        VoiceRecordingOverlay(
            visible = holdingVoice || voiceState.listening,
            cancelMode = cancelVoiceZone,
            voiceState = voiceState,
            modifier = Modifier.align(Alignment.Center)
        )
    }

    actionTarget?.let { (targetMsg, sender) ->
        MessageActionSheet(
            msg = targetMsg,
            senderLabel = sender,
            onQuoteReply = { draftText = MessageActionHelper.formatQuoteReply(sender, targetMsg, draftText); focusNonce += 1 },
            onShowToast = onShowToast,
            onDismiss = { actionTarget = null }
        )
    }

    if (detailSheetContent.isNotBlank()) {
        ModalBottomSheet(
            onDismissRequest = { detailSheetContent = "" },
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
            state = state,
            thread = thread,
            onOpenMemory = onOpenMemory,
            onOpenDiff = onOpenDiff,
            onClearThread = onClearThread,
            onTogglePin = onTogglePin,
            onToggleAutoTts = onToggleAutoTts,
            onDismiss = { showMenuSheet = false }
        )
    }
}
