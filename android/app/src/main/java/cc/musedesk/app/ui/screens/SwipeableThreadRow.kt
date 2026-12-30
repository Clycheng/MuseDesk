package cc.musedesk.app.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.UiPolishHelpers
import cc.musedesk.app.ui.theme.MuseDeskMotion
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

private val SWIPE_PIN_BLUE = Color(0xFF007AFF)
private val SWIPE_READ_ORANGE = Color(0xFFFF9500)

/**
 * WeChat-style native horizontal left-swipe wrapper revealing Pin (#007AFF) and Mark Read (#FF9500)
 * action blocks while preserving long-press context menu compatibility on the foreground row.
 */
@Composable
fun SwipeableThreadRow(
    canTogglePin: Boolean,
    isPinned: Boolean,
    onTogglePin: () -> Unit,
    onMarkRead: () -> Unit,
    content: @Composable (isRevealed: Boolean, closeSwipe: () -> Unit) -> Unit
) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val actionWidthDp = if (canTogglePin) 144.dp else 76.dp
    val maxRevealPx = with(density) { actionWidthDp.toPx() }
    val offsetX = remember(canTogglePin) { Animatable(0f) }

    fun closeSwipe() {
        scope.launch { offsetX.animateTo(0f, MuseDeskMotion.appleSpring()) }
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(72.dp)
    ) {
        // Right-aligned WeChat dual action blocks behind foreground
        Row(
            modifier = Modifier
                .align(Alignment.CenterEnd)
                .fillMaxHeight()
        ) {
            if (canTogglePin) {
                Box(
                    modifier = Modifier
                        .width(72.dp)
                        .fillMaxHeight()
                        .background(SWIPE_PIN_BLUE)
                        .clickable {
                            closeSwipe()
                            onTogglePin()
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = if (isPinned) "取消置顶" else "置顶",
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            }
            Box(
                modifier = Modifier
                    .width(if (canTogglePin) 72.dp else 76.dp)
                    .fillMaxHeight()
                    .background(SWIPE_READ_ORANGE)
                    .clickable {
                        closeSwipe()
                        onMarkRead()
                    },
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "标已读",
                    color = Color.White,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium
                )
            }
        }

        // Foreground sliding row
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(72.dp)
                .offset { IntOffset(offsetX.value.roundToInt(), 0) }
                .pointerInput(maxRevealPx) {
                    detectHorizontalDragGestures(
                        onHorizontalDrag = { _, dragAmount ->
                            scope.launch {
                                val next = UiPolishHelpers.clampSwipeOffset(offsetX.value + dragAmount, maxRevealPx)
                                offsetX.snapTo(next)
                            }
                        },
                        onDragEnd = {
                            val target = UiPolishHelpers.resolveSwipeTargetOffset(offsetX.value, maxRevealPx)
                            scope.launch { offsetX.animateTo(target, MuseDeskMotion.appleSpring()) }
                        },
                        onDragCancel = {
                            val target = UiPolishHelpers.resolveSwipeTargetOffset(offsetX.value, maxRevealPx)
                            scope.launch { offsetX.animateTo(target, MuseDeskMotion.appleSpring()) }
                        }
                    )
                }
        ) {
            content(offsetX.value < -4f, ::closeSwipe)
        }
    }
}
