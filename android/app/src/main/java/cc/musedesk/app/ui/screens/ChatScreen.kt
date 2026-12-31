package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.MessageActionHelper
import cc.musedesk.app.core.MessageDetailsParser
import cc.musedesk.app.core.OutgoingImageAttachment
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.media.VoiceUiState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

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
        if (thread.type != "group") emptyList() else state.agents.filter { thread.members.contains(it.id) }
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

    Box(modifier = Modifier.fillMaxSize().background(colors.bgCanvas).statusBarsPadding()) {
        Column(modifier = Modifier.fillMaxSize()) {
            ChatTopChrome(
                state = state, thread = thread, agentNames = agentNames, unreadOthers = unreadOthers,
                voiceState = voiceState, onBack = onBack, onOpenMenu = { showMenuSheet = true },
                onStopSpeak = onStopSpeak, onReconnect = onReconnect
            )

            LazyColumn(
                state = listState,
                modifier = Modifier.weight(1f).fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (thread.hasMoreBefore) {
                    item(key = "load_older") {
                        Box(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
                            val loading = state.loadingThreadIds.contains(thread.id)
                            Text(
                                text = if (loading) "正在加载更早消息…" else "加载更早消息",
                                color = colors.accent,
                                fontSize = 13.sp,
                                modifier = Modifier.clip(RoundedCornerShape(12.dp))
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
                        onOpenDetailsSheet = { title, content -> detailSheetTitle = title; detailSheetContent = content },
                        onRequestFullBody = { onRequestFullBody(msg.dbId) },
                        onSpeak = {
                            val spoken = MessageDetailsParser.extractSpokenSummary(msg.text)
                            val who = agentNames[msg.from] ?: "AI 员工"
                            onSpeakMessage(spoken, "$who 语音播报中")
                        },
                        onLongPress = { sender -> actionTarget = msg to sender },
                        threadId = thread.id,
                        stepsState = state.filesState.messageSteps,
                        isSharedMember = state.isSharedMember
                    )
                }
            }

            ChatGeneratingBar(isSharedMember = state.isSharedMember, thread = thread, onInterrupt = onInterrupt)

            ThreadQueueBar(
                items = thread.queuedMessages,
                canControl = !state.isNonOwner,
                isConnected = state.wsState == WsConnState.CONNECTED,
                callbacks = queueCallbacks
            )

            ChatInputBar(
                text = draftText,
                onTextChange = { draftText = it },
                pendingImages = pendingImages,
                onRemoveImage = onRemoveImage,
                onPickImages = onPickImages,
                onSendText = { val toSend = draftText; draftText = ""; onSendText(toSend) },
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

    ChatBottomSheets(
        state = state,
        thread = thread,
        actionTarget = actionTarget,
        onQuoteReply = { targetMsg, sender ->
            draftText = MessageActionHelper.formatQuoteReply(sender, targetMsg, draftText)
            focusNonce += 1
        },
        onDismissAction = { actionTarget = null },
        detailSheetTitle = detailSheetTitle,
        detailSheetContent = detailSheetContent,
        onDismissDetail = { detailSheetContent = "" },
        showMenuSheet = showMenuSheet,
        onDismissMenu = { showMenuSheet = false },
        onOpenMemory = onOpenMemory,
        onOpenDiff = onOpenDiff,
        onClearThread = onClearThread,
        onTogglePin = onTogglePin,
        onToggleAutoTts = onToggleAutoTts,
        onShowToast = onShowToast
    )
}
