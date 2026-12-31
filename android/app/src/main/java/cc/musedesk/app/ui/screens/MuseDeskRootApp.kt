package cc.musedesk.app.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.OutgoingImageAttachment
import cc.musedesk.app.media.NativeVoiceController
import cc.musedesk.app.state.LocalMediaAndStepsActions
import cc.musedesk.app.state.MuseDeskController
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import cc.musedesk.app.ui.theme.MuseDeskMotion
import cc.musedesk.app.ui.theme.MuseDeskTheme
import kotlinx.coroutines.delay

@Composable
fun MuseDeskRootApp(
    controller: MuseDeskController,
    voiceController: NativeVoiceController,
    pendingImages: List<OutgoingImageAttachment>,
    onRemovePendingImage: (Int) -> Unit,
    onClearPendingImages: () -> Unit,
    onLaunchPhotoPicker: () -> Unit
) {
    val state by controller.uiState.collectAsState()
    val voiceState by voiceController.state.collectAsState()

    val bannerNotice = state.toastMessage.ifBlank { voiceState.errorHint }
    LaunchedEffect(bannerNotice) {
        if (bannerNotice.isNotBlank()) {
            delay(2600L)
            if (state.toastMessage.isNotBlank()) controller.clearToast()
            if (voiceState.errorHint.isNotBlank()) voiceController.clearErrorHint()
        }
    }

    MuseDeskTheme(themeMode = state.themeMode) {
        CompositionLocalProvider(LocalMediaAndStepsActions provides controller.filesActions.mediaSteps) {
            val colors = LocalMuseDeskColors.current
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(colors.bgCanvas)
            ) {
                if (!state.isLoggedIn) {
                    LoginScreen(
                        state = state,
                        onLogin = controller::loginWithEmail,
                        onRegister = controller::registerWithEmail,
                        onSelfHostedLogin = controller::loginSelfHosted
                    )
                } else {
                    val activeThread = state.openThread
                    BackHandler(enabled = activeThread != null) {
                        voiceController.stopSpeaking()
                        onClearPendingImages()
                        controller.closeThread()
                    }

                    AnimatedContent(
                        targetState = activeThread,
                        contentKey = { it?.id ?: "__tabs__" },
                        transitionSpec = {
                            if (targetState != null) {
                                (slideInHorizontally(MuseDeskMotion.appleSpring()) { it } + fadeIn()) togetherWith
                                    (slideOutHorizontally(MuseDeskMotion.appleSpring()) { -it / 4 } + fadeOut())
                            } else {
                                (slideInHorizontally(MuseDeskMotion.appleSpring()) { -it / 4 } + fadeIn()) togetherWith
                                    (slideOutHorizontally(MuseDeskMotion.appleSpring()) { it } + fadeOut())
                            }
                        },
                        label = "root_nav"
                    ) { thread ->
                        if (thread != null) {
                            var showMemorySheet by remember(thread.id) { mutableStateOf(false) }
                            var showDiffSheet by remember(thread.id) { mutableStateOf(false) }
                            ChatScreen(
                                state = state,
                                thread = thread,
                                pendingImages = pendingImages,
                                onRemoveImage = onRemovePendingImage,
                                onPickImages = onLaunchPhotoPicker,
                                voiceState = voiceState,
                                onBack = {
                                    voiceController.stopSpeaking()
                                    onClearPendingImages()
                                    controller.closeThread()
                                },
                                onSendText = { txt ->
                                    controller.sendMessage(thread.id, txt, voiceOrigin = false, attachments = pendingImages)
                                    onClearPendingImages()
                                },
                                onLoadOlder = { controller.loadOlderMessages(thread.id) },
                                onRequestFullBody = { dbId -> controller.requestFullMessageBody(thread.id, dbId) },
                                onTogglePin = { controller.togglePinThread(thread.id) },
                                onToggleAutoTts = controller::setAutoTtsEnabled,
                                onOpenMemory = { if (!state.isSharedMember) showMemorySheet = true },
                                onOpenDiff = { if (!state.isNonOwner) showDiffSheet = true },
                                onInterrupt = { controller.agentControl.interruptThread(thread.id) },
                                onClearThread = { controller.agentControl.clearThread(thread.id) },
                                queueCallbacks = ThreadQueueCallbacks(
                                    onSteerNow = { controller.agentControl.steerQueueNow(thread.id) },
                                    onRemoveItem = { mid -> controller.agentControl.removeQueuedMessage(thread.id, mid) },
                                    onClearAll = { controller.agentControl.clearThreadQueue(thread.id) }
                                ),
                                onSpeakMessage = voiceController::speakSummary,
                                onStopSpeak = voiceController::stopSpeaking,
                                onVoicePressDown = voiceController::startListening,
                                onVoiceReleaseCommit = voiceController::stopAndCommit,
                                onVoiceCancel = voiceController::cancelListening,
                                onShowToast = controller::showToast,
                                onReconnect = controller::reconnectWs
                            )
                            if (showMemorySheet && !state.isSharedMember) {
                                val mem = controller.memoryActions
                                ThreadMemorySheet(
                                    state = state, threadId = thread.id, threadName = thread.name,
                                    onRefresh = { mem.loadMemory(thread.id) },
                                    onAdd = { slot, content, locked -> mem.upsertMemory(thread.id, slot, content, locked) },
                                    onToggleLock = { id, locked -> mem.toggleLock(thread.id, id, locked) },
                                    onSetStatus = { id, status -> mem.setStatus(thread.id, id, status) },
                                    onDelete = { id -> mem.deleteMemory(thread.id, id) },
                                    onHandoff = { mem.triggerHandoff(thread.id) },
                                    onToggleAutoHandoff = { en -> mem.setAutoHandoff(thread.id, en) },
                                    onDismiss = { showMemorySheet = false }
                                )
                            }
                            if (showDiffSheet && !state.isNonOwner) {
                                val diff = controller.diffActions
                                WorkspaceDiffSheet(
                                    state = state, threadId = thread.id, threadName = thread.name,
                                    onRefresh = { diff.loadDiff(thread.id) },
                                    onCommit = { msg -> diff.commitDiff(thread.id, msg) },
                                    onClearCommitError = diff::clearCommitError,
                                    onClose = { showDiffSheet = false; diff.closeDiff() }
                                )
                            }
                        } else {
                            RootAppTabScaffold(state = state, controller = controller)
                        }
                    }
                }

                if (bannerNotice.isNotBlank()) {
                    Surface(
                        shape = RoundedCornerShape(20.dp),
                        color = Color(0xE61C1C1E),
                        shadowElevation = 6.dp,
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .statusBarsPadding()
                            .padding(top = 56.dp, start = 20.dp, end = 20.dp)
                    ) {
                        Text(
                            text = bannerNotice,
                            color = Color.White,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 9.dp)
                        )
                    }
                }
                if (state.filesState.imagePreview.open) {
                    ImagePreviewDialog(
                        preview = state.filesState.imagePreview,
                        onShowToast = controller::showToast,
                        onDismiss = { controller.filesActions.mediaSteps.closeImagePreview() },
                        onNavigateIndex = { idx -> controller.filesActions.mediaSteps.openGalleryEntry(idx) }
                    )
                }
            }
        }
    }
}
