package cc.musedesk.app.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal const val MIN_PREVIEW_ZOOM = 1f
internal const val MAX_PREVIEW_ZOOM = 4f

internal fun clampPreviewZoom(scale: Float): Float = scale.coerceIn(MIN_PREVIEW_ZOOM, MAX_PREVIEW_ZOOM)

internal fun resolveGalleryTargetIndex(currentIndex: Int, delta: Int, total: Int): Int? {
    if (total <= 1 || delta == 0 || currentIndex !in 0 until total) return null
    val target = currentIndex + delta
    return target.takeIf { it in 0 until total }
}

@Composable
internal fun ZoomablePreviewImage(
    bitmap: ImageBitmap,
    contentDescription: String,
    resetKey: Any
) {
    var scale by remember(resetKey) { mutableFloatStateOf(MIN_PREVIEW_ZOOM) }
    var offset by remember(resetKey) { mutableStateOf(Offset.Zero) }
    var containerSize by remember { mutableStateOf(IntSize.Zero) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .onSizeChanged { containerSize = it }
            .pointerInput(resetKey) {
                detectTapGestures(
                    onDoubleTap = {
                        if (scale > 1.05f) {
                            scale = MIN_PREVIEW_ZOOM
                            offset = Offset.Zero
                        } else {
                            scale = 2.5f
                        }
                    }
                )
            }
            .pointerInput(resetKey) {
                detectTransformGestures { _, pan, zoom, _ ->
                    val nextScale = clampPreviewZoom(scale * zoom)
                    if (nextScale <= MIN_PREVIEW_ZOOM) {
                        scale = MIN_PREVIEW_ZOOM
                        offset = Offset.Zero
                    } else {
                        val maxX = (containerSize.width * (nextScale - 1f)) / 2f
                        val maxY = (containerSize.height * (nextScale - 1f)) / 2f
                        scale = nextScale
                        offset = Offset(
                            x = (offset.x + pan.x).coerceIn(-maxX, maxX),
                            y = (offset.y + pan.y).coerceIn(-maxY, maxY)
                        )
                    }
                }
            },
        contentAlignment = Alignment.Center
    ) {
        Image(
            bitmap = bitmap,
            contentDescription = contentDescription,
            contentScale = ContentScale.Fit,
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                    translationX = offset.x
                    translationY = offset.y
                }
        )
    }
}

@Composable
internal fun PreviewGalleryNavBar(
    currentIndex: Int,
    total: Int,
    onNavigate: (Int) -> Unit
) {
    if (total <= 1) return
    val prevIdx = resolveGalleryTargetIndex(currentIndex, -1, total)
    val nextIdx = resolveGalleryTargetIndex(currentIndex, 1, total)
    val displayPos = (currentIndex + 1).coerceIn(1, total)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        GalleryNavButton(label = "< 上一张", enabled = prevIdx != null) { prevIdx?.let(onNavigate) }
        Text(
            text = "$displayPos / $total",
            color = Color.White.copy(alpha = 0.86f),
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium
        )
        GalleryNavButton(label = "下一张 >", enabled = nextIdx != null) { nextIdx?.let(onNavigate) }
    }
}

@Composable
private fun GalleryNavButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    Text(
        text = label,
        color = if (enabled) Color.White else Color.White.copy(alpha = 0.32f),
        fontSize = 13.sp,
        fontWeight = FontWeight.Medium,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(Color.White.copy(alpha = if (enabled) 0.14f else 0.05f))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp)
    )
}
