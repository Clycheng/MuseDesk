package cc.musedesk.app.ui.screens

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import cc.musedesk.app.core.ImagePreviewState
import cc.musedesk.app.core.formatFileSizeBytes
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val MAX_PREVIEW_EDGE_PX = 1600

internal fun computeSampleSize(width: Int, height: Int, maxEdge: Int = MAX_PREVIEW_EDGE_PX): Int {
    if (width <= 0 || height <= 0 || maxEdge <= 0) return 1
    var sample = 1
    var curMax = maxOf(width, height)
    while (curMax / 2 >= maxEdge) {
        sample *= 2
        curMax /= 2
    }
    return sample
}

internal fun decodeSampledBitmapFromDataUrl(dataUrl: String, maxEdge: Int = MAX_PREVIEW_EDGE_PX): Bitmap? {
    val comma = dataUrl.indexOf(',')
    if (comma < 0 || comma >= dataUrl.length - 1) return null
    val b64 = dataUrl.substring(comma + 1)
    val bytes = runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull() ?: return null
    if (bytes.isEmpty()) return null

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

    val decodeOpts = BitmapFactory.Options().apply {
        inSampleSize = computeSampleSize(bounds.outWidth, bounds.outHeight, maxEdge)
        inPreferredConfig = Bitmap.Config.RGB_565
    }
    return runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts) }.getOrNull()
}

private sealed interface DecodedPreview {
    data object Idle : DecodedPreview
    data object Decoding : DecodedPreview
    data class Ready(val bitmap: ImageBitmap) : DecodedPreview
    data class Unsupported(val message: String) : DecodedPreview
}

@Composable
fun ImagePreviewDialog(
    preview: ImagePreviewState,
    onShowToast: (String) -> Unit,
    onDismiss: () -> Unit,
    onNavigateIndex: ((Int) -> Unit)? = null
) {
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val isSvg = preview.mimeType.contains("svg", ignoreCase = true) ||
        preview.title.endsWith(".svg", ignoreCase = true) ||
        preview.dataUrl.startsWith("data:image/svg", ignoreCase = true)

    val decoded by produceState<DecodedPreview>(
        initialValue = DecodedPreview.Idle,
        key1 = preview.dataUrl,
        key2 = preview.isText,
        key3 = isSvg
    ) {
        if (preview.loading || preview.error.isNotBlank() || preview.isText || preview.dataUrl.isBlank()) {
            value = DecodedPreview.Idle
            return@produceState
        }
        if (isSvg) {
            value = DecodedPreview.Unsupported("暂不支持手机端直接渲染 SVG 矢量图，可在桌面端查看")
            return@produceState
        }
        value = DecodedPreview.Decoding
        val bmp = withContext(Dispatchers.Default) { decodeSampledBitmapFromDataUrl(preview.dataUrl) }
        value = if (bmp != null) {
            DecodedPreview.Ready(bmp.asImageBitmap())
        } else {
            DecodedPreview.Unsupported("该图片格式暂不支持手机端解码预览")
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(if (preview.isText) colors.bgElevated else Color(0xFF0B0E14))
                .statusBarsPadding()
        ) {
            val fg = if (preview.isText) colors.inkPrimary else Color.White
            val subFg = if (preview.isText) colors.inkSecondary else Color.White.copy(alpha = 0.72f)
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onDismiss) {
                    Icon(Icons.Rounded.Close, contentDescription = "关闭预览", tint = fg)
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        preview.title.ifBlank { "原图预览" },
                        color = fg,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    val meta = listOfNotNull(
                        preview.mimeType.takeIf { it.isNotBlank() },
                        preview.sizeBytes.takeIf { it > 0L }?.let(::formatFileSizeBytes)
                    ).joinToString(" · ")
                    if (meta.isNotBlank()) Text(meta, color = subFg, fontSize = 11.sp, maxLines = 1)
                }
                if (preview.isText && preview.textContent.isNotBlank()) {
                    IconButton(onClick = {
                        clipboard.setText(AnnotatedString(preview.textContent))
                        onShowToast("已复制附件文本内容")
                    }) {
                        Icon(Icons.Rounded.ContentCopy, contentDescription = "复制文本", tint = colors.accent)
                    }
                }
            }

            Box(
                modifier = Modifier.weight(1f).fillMaxWidth().padding(12.dp),
                contentAlignment = Alignment.Center
            ) {
                when {
                    preview.loading || decoded is DecodedPreview.Decoding -> {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(28.dp))
                            Text("正在加载原图…", color = subFg, fontSize = 13.sp)
                        }
                    }
                    preview.error.isNotBlank() -> {
                        Text(preview.error, color = colors.danger, fontSize = 13.sp)
                    }
                    preview.isText -> {
                        Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                            Text(
                                preview.textContent,
                                color = colors.inkPrimary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                                fontFamily = FontFamily.Monospace,
                                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                            )
                            Spacer(Modifier.size(24.dp))
                        }
                    }
                    decoded is DecodedPreview.Ready -> {
                        ZoomablePreviewImage(
                            bitmap = (decoded as DecodedPreview.Ready).bitmap,
                            contentDescription = preview.title,
                            resetKey = "${preview.currentIndex}:${preview.dataUrl.hashCode()}"
                        )
                    }
                    decoded is DecodedPreview.Unsupported -> {
                        Text((decoded as DecodedPreview.Unsupported).message, color = subFg, fontSize = 13.sp)
                    }
                }
            }
            if (!preview.isText && preview.gallery.size > 1 && onNavigateIndex != null) {
                PreviewGalleryNavBar(preview.currentIndex, preview.gallery.size, onNavigateIndex)
            }
        }
    }
}
