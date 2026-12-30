package cc.musedesk.app.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Keyboard
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.OutgoingImageAttachment
import cc.musedesk.app.core.UiPolishHelpers
import cc.musedesk.app.media.VoiceUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
fun ChatInputBar(
    text: String,
    onTextChange: (String) -> Unit,
    pendingImages: List<OutgoingImageAttachment>,
    onRemoveImage: (Int) -> Unit,
    onPickImages: () -> Unit,
    onSendText: () -> Unit,
    groupAgents: List<AgentSummary>,
    voiceState: VoiceUiState,
    onVoicePressDown: () -> Unit,
    onVoiceReleaseCommit: () -> Unit,
    onVoiceCancel: () -> Unit,
    onHoldingCancelChanged: (Boolean) -> Unit,
    onHoldingChanged: (Boolean) -> Unit,
    focusNonce: Int = 0
) {
    val colors = LocalMuseDeskColors.current
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current
    val cancelThresholdPx = with(density) { 60.dp.toPx() }
    val focusRequester = remember { FocusRequester() }
    var voiceMode by remember { mutableStateOf(false) }
    var pendingFocus by remember { mutableStateOf(false) }
    var isHolding by remember { mutableStateOf(false) }
    var isCancelZone by remember { mutableStateOf(false) }
    LaunchedEffect(focusNonce) { if (focusNonce > 0) { voiceMode = false; pendingFocus = true } }
    LaunchedEffect(pendingFocus, voiceMode) {
        if (pendingFocus && !voiceMode) { pendingFocus = false; runCatching { focusRequester.requestFocus() } }
    }
    LaunchedEffect(voiceState.errorHint) {
        if (voiceMode && UiPolishHelpers.shouldFallbackVoiceToKeyboard(voiceState.errorHint)) voiceMode = false
    }
    val showMentionBar = !voiceMode && groupAgents.isNotEmpty() && text.endsWith("@")

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.bgSurface)
            .navigationBarsPadding()
            .imePadding()
    ) {
        HairlineDivider()

        if (showMentionBar) {
            LazyRow(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.bgCanvas)
                    .padding(vertical = 6.dp),
                contentPadding = PaddingValues(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(groupAgents, key = { it.id }) { agent ->
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(14.dp))
                            .background(colors.bgSurface)
                            .clickable { onTextChange("${text}${agent.name} ") }
                            .padding(horizontal = 10.dp, vertical = 5.dp)
                    ) {
                        Text("@${agent.name}", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }
        }

        if (pendingImages.isNotEmpty()) {
            LazyRow(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp, bottom = 2.dp),
                contentPadding = PaddingValues(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(pendingImages.indices.toList()) { idx ->
                    val img = pendingImages[idx]
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(colors.bgCanvas)
                            .padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = img.name,
                            color = colors.inkPrimary,
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(Modifier.width(4.dp))
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = "移除图片",
                            tint = colors.inkSecondary,
                            modifier = Modifier
                                .size(14.dp)
                                .clickable { onRemoveImage(idx) }
                        )
                    }
                }
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Left 40dp Mic <-> Keyboard toggle
            IconButton(
                onClick = { voiceMode = !voiceMode },
                modifier = Modifier.size(40.dp)
            ) {
                Icon(
                    imageVector = if (voiceMode) Icons.Rounded.Keyboard else Icons.Rounded.Mic,
                    contentDescription = if (voiceMode) "切换键盘输入" else "切换按住说话",
                    tint = colors.inkPrimary,
                    modifier = Modifier.size(23.dp)
                )
            }

            if (voiceMode) {
                // Full-width 42dp Hold-to-Talk Apple pill
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(42.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(
                            when {
                                isHolding && isCancelZone -> colors.danger.copy(alpha = 0.16f)
                                isHolding -> colors.accent.copy(alpha = 0.14f)
                                else -> colors.bgCanvas
                            }
                        )
                        .pointerInput(cancelThresholdPx) {
                            awaitEachGesture {
                                val down = awaitFirstDown(requireUnconsumed = false)
                                val startY = down.position.y
                                isHolding = true
                                isCancelZone = false
                                onHoldingChanged(true)
                                onHoldingCancelChanged(false)
                                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                onVoicePressDown()

                                var cancelled = false
                                while (true) {
                                    val event = awaitPointerEvent()
                                    val change = event.changes.firstOrNull { it.id == down.id } ?: break
                                    val dy = startY - change.position.y
                                    val nowCancel = dy > cancelThresholdPx
                                    if (nowCancel != cancelled) {
                                        cancelled = nowCancel
                                        isCancelZone = cancelled
                                        if (cancelled) haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                        onHoldingCancelChanged(cancelled)
                                    }
                                    if (!change.pressed) break
                                }
                                isHolding = false; isCancelZone = false
                                onHoldingChanged(false); onHoldingCancelChanged(false)
                                if (cancelled) onVoiceCancel() else onVoiceReleaseCommit()
                            }
                        },
                    contentAlignment = Alignment.Center
                ) {
                    val label = when {
                        isHolding && isCancelZone -> "松开 取消发送"
                        isHolding -> "松开 立即发送"
                        else -> "按住 说话"
                    }
                    Text(label, color = if (isHolding && isCancelZone) colors.danger else colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                }
            } else {
                // Text field
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(20.dp))
                        .background(colors.bgCanvas)
                        .padding(horizontal = 14.dp, vertical = 10.dp)
                ) {
                    if (text.isEmpty()) {
                        Text(
                            text = "发消息给 AI 团队…",
                            color = colors.inkSecondary,
                            fontSize = 16.sp
                        )
                    }
                    BasicTextField(
                        value = text,
                        onValueChange = onTextChange,
                        textStyle = TextStyle(
                            color = colors.inkPrimary,
                            fontSize = 16.sp,
                            lineHeight = 22.sp
                        ),
                        maxLines = 4,
                        cursorBrush = SolidColor(colors.accent),
                        modifier = Modifier.fillMaxWidth().focusRequester(focusRequester)
                    )
                }
            }

            Spacer(Modifier.width(6.dp))

            val canSend = !voiceMode && (text.isNotBlank() || pendingImages.isNotEmpty())
            if (canSend) {
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(CircleShape)
                        .background(colors.accent)
                        .clickable(onClick = onSendText),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.ArrowUpward,
                        contentDescription = "发送",
                        tint = Color.White,
                        modifier = Modifier.size(19.dp)
                    )
                }
            } else {
                IconButton(
                    onClick = onPickImages,
                    modifier = Modifier.size(40.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = "添加图片",
                        tint = colors.inkPrimary,
                        modifier = Modifier.size(24.dp)
                    )
                }
            }
        }
    }
}

@Composable
fun VoiceRecordingOverlay(
    visible: Boolean,
    cancelMode: Boolean,
    voiceState: VoiceUiState,
    modifier: Modifier = Modifier
) {
    val colors = LocalMuseDeskColors.current
    AnimatedVisibility(
        visible = visible,
        enter = fadeIn(),
        exit = fadeOut(),
        modifier = modifier
    ) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = if (cancelMode) colors.danger.copy(alpha = 0.94f) else Color(0xE61C1C1E),
            shadowElevation = 12.dp
        ) {
            Column(
                modifier = Modifier
                    .width(236.dp)
                    .padding(horizontal = 20.dp, vertical = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                // Live waveform driven by SpeechRecognizer RMS
                Row(
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.height(34.dp)
                ) {
                    val factors = listOf(0.45f, 0.85f, 1.0f, 0.7f, 0.9f, 0.55f)
                    factors.forEach { f ->
                        val h = (8f + 24f * (0.25f + voiceState.rmsDb * 0.75f) * f).dp
                        Box(
                            modifier = Modifier
                                .width(4.dp)
                                .height(h)
                                .clip(RoundedCornerShape(2.dp))
                                .background(Color.White)
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text(
                    text = voiceState.partialText.ifBlank { if (cancelMode) "已上滑，准备取消" else "正在聆听…" },
                    color = Color.White,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    text = if (cancelMode) "松开手指 取消发送" else "松开发送 · 上滑取消",
                    color = Color.White.copy(alpha = 0.82f),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium
                )
            }
        }
    }
}
