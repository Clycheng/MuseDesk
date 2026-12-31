package cc.musedesk.app.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.media.VoiceUiState
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
internal fun HoldToTalkPill(
    modifier: Modifier = Modifier,
    onVoicePressDown: () -> Unit,
    onVoiceReleaseCommit: () -> Unit,
    onVoiceCancel: () -> Unit,
    onHoldingCancelChanged: (Boolean) -> Unit,
    onHoldingChanged: (Boolean) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current
    val cancelThresholdPx = with(density) { 60.dp.toPx() }
    var isHolding by remember { mutableStateOf(false) }
    var isCancelZone by remember { mutableStateOf(false) }

    Box(
        modifier = modifier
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
        Text(
            text = label, color = if (isHolding && isCancelZone) colors.danger else colors.inkPrimary,
            fontSize = 15.sp, fontWeight = FontWeight.SemiBold
        )
    }
}

@Composable
fun VoiceRecordingOverlay(visible: Boolean, cancelMode: Boolean, voiceState: VoiceUiState, modifier: Modifier = Modifier) {
    val colors = LocalMuseDeskColors.current
    AnimatedVisibility(visible = visible, enter = fadeIn(), exit = fadeOut(), modifier = modifier) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = if (cancelMode) colors.danger.copy(alpha = 0.94f) else Color(0xE61C1C1E),
            shadowElevation = 12.dp
        ) {
            Column(modifier = Modifier.width(236.dp).padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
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
