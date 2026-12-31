package cc.musedesk.app.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ImagePreviewEntry
import cc.musedesk.app.core.ImagePreviewSource
import cc.musedesk.app.core.MessageAttachmentItem
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import java.net.URLDecoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal data class InlineImageRef(val path: String, val name: String)

private val IMAGE_EXTENSIONS = setOf("png", "jpg", "jpeg", "webp", "gif")
private val INLINE_IMAGE_RE = Regex("""!?\[[^\]]*\]\((?:file://)?(/[^)\s]+)\)|file://(/[^\s)\]"'<>`]+)""")

internal fun isImageAttachment(att: MessageAttachmentItem): Boolean =
    att.mimeType.startsWith("image/", ignoreCase = true) ||
        att.name.substringAfterLast('.', "").lowercase() in IMAGE_EXTENSIONS

internal fun extractInlineFileImageRefs(text: String, limit: Int = 12): List<InlineImageRef> {
    if (text.isBlank() || limit <= 0) return emptyList()
    val seen = LinkedHashSet<String>()
    val result = mutableListOf<InlineImageRef>()
    for (match in INLINE_IMAGE_RE.findAll(text)) {
        val raw = (match.groupValues[1].ifEmpty { match.groupValues[2] })
            .substringBefore('#').substringBefore('?')
            .trimEnd('.', ',', ';', ':', '!', '?', '。', '，', '；', '：', '！', '？')
        if (raw.isBlank()) continue
        val decoded = runCatching { URLDecoder.decode(raw.replace("+", "%2B"), "UTF-8") }.getOrElse { raw }
        if (!decoded.startsWith("/") || decoded.contains('\u0000')) continue
        val ext = decoded.substringAfterLast('.', "").lowercase()
        if (ext !in IMAGE_EXTENSIONS || !seen.add(decoded)) continue
        result.add(InlineImageRef(path = decoded, name = decoded.substringAfterLast('/').ifBlank { decoded }))
        if (result.size >= limit) break
    }
    return result
}

internal fun resolveBubbleInlineImages(
    text: String,
    attachments: List<MessageAttachmentItem>,
    isSharedMember: Boolean
): List<InlineImageRef> {
    if (isSharedMember) return emptyList()
    val attachedNames = attachments.filter(::isImageAttachment).map { it.name.trim().lowercase() }.toSet()
    return extractInlineFileImageRefs(text).filter { it.name.trim().lowercase() !in attachedNames }
}

internal fun buildMessageImageGallery(
    threadId: String,
    attachments: List<MessageAttachmentItem>,
    inlineImages: List<InlineImageRef>
): List<ImagePreviewEntry> = buildList {
    attachments.filter(::isImageAttachment).forEach { att ->
        add(
            ImagePreviewEntry(
                source = ImagePreviewSource.CHAT_ATTACHMENT,
                title = att.name.ifBlank { att.id },
                attachmentId = att.id,
                mimeType = att.mimeType,
                previewUrl = att.previewUrl,
                threadId = threadId
            )
        )
    }
    inlineImages.forEach { ref ->
        add(ImagePreviewEntry(source = ImagePreviewSource.WORKSPACE_FILE, title = ref.name, path = ref.path))
    }
}

@Composable
internal fun MessageImageGrid(
    threadId: String,
    imageAttachments: List<MessageAttachmentItem>,
    inlineImages: List<InlineImageRef>,
    isOwnBubble: Boolean,
    isSharedMember: Boolean,
    onOpenAttachment: (MessageAttachmentItem, List<ImagePreviewEntry>, Int) -> Unit,
    onOpenWorkspaceImage: (InlineImageRef, List<ImagePreviewEntry>, Int) -> Unit
) {
    val safeInline = if (isSharedMember) emptyList() else inlineImages
    val gallery = remember(threadId, imageAttachments, safeInline) {
        buildMessageImageGallery(threadId, imageAttachments, safeInline)
    }
    if (gallery.isEmpty()) return
    val columns = if (gallery.size >= 3) 3 else if (gallery.size == 2) 2 else 1
    Spacer(Modifier.height(6.dp))
    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
        gallery.indices.chunked(columns).forEach { rowIndices ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                rowIndices.forEach { idx ->
                    val entry = gallery[idx]
                    ImageGridTile(entry, isOwnBubble, if (columns == 1) 1.5f else 1f, Modifier.weight(1f)) {
                        if (entry.source == ImagePreviewSource.CHAT_ATTACHMENT) {
                            imageAttachments.getOrNull(idx)?.let { onOpenAttachment(it, gallery, idx) }
                        } else if (!isSharedMember) {
                            safeInline.getOrNull(idx - imageAttachments.size)?.let { onOpenWorkspaceImage(it, gallery, idx) }
                        }
                    }
                }
                repeat(columns - rowIndices.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun ImageGridTile(
    entry: ImagePreviewEntry,
    isOwnBubble: Boolean,
    aspect: Float,
    modifier: Modifier,
    onClick: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val thumb by produceState<ImageBitmap?>(initialValue = null, key1 = entry.previewUrl) {
        value = if (entry.previewUrl.startsWith("data:image/", ignoreCase = true)) {
            withContext(Dispatchers.Default) { decodeSampledBitmapFromDataUrl(entry.previewUrl, 480)?.asImageBitmap() }
        } else null
    }
    val tileBg = if (isOwnBubble) Color.White.copy(alpha = 0.16f) else colors.bgSecondaryFill
    val fg = if (isOwnBubble) Color.White else colors.inkPrimary
    val subFg = if (isOwnBubble) Color.White.copy(alpha = 0.8f) else colors.accent
    Box(
        modifier = modifier.aspectRatio(aspect).clip(RoundedCornerShape(10.dp)).background(tileBg).clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        if (thumb != null) {
            Image(bitmap = thumb!!, contentDescription = entry.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp), modifier = Modifier.padding(6.dp)) {
                Icon(Icons.Rounded.Image, contentDescription = entry.title, tint = subFg, modifier = Modifier.size(22.dp))
                Text(entry.title, color = fg, fontSize = 11.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("点击加载原图", color = subFg, fontSize = 10.sp, maxLines = 1)
            }
        }
    }
}
