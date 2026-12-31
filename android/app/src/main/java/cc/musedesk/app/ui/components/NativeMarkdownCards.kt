package cc.musedesk.app.ui.components

import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material3.Icon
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.ExternalLinkLauncher
import cc.musedesk.app.core.MarkdownBlock
import cc.musedesk.app.core.MarkdownInline
import cc.musedesk.app.core.NativeMarkdownParser
import cc.musedesk.app.ui.theme.MuseDeskColors
import kotlinx.coroutines.delay

@Composable
internal fun CodeBlockCard(block: MarkdownBlock.CodeBlock, colors: MuseDeskColors) {
    val clipboard = LocalClipboardManager.current
    var copied by remember(block.code) { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { delay(1_600L); copied = false } }
    val cardBg = if (colors.isDark) Color(0xFF141416) else Color(0xFFF5F5F7)
    val headerBg = if (colors.isDark) Color(0xFF202024) else Color(0xFFEBEBF0)
    Surface(
        shape = RoundedCornerShape(10.dp), color = cardBg,
        border = BorderStroke(0.5.dp, colors.separator), modifier = Modifier.fillMaxWidth()
    ) {
        Column {
            Row(
                modifier = Modifier.fillMaxWidth().background(headerBg).padding(horizontal = 10.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = block.language.ifBlank { "code" }, color = colors.inkSecondary, fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f)
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.clip(RoundedCornerShape(6.dp))
                        .clickable { clipboard.setText(AnnotatedString(block.code)); copied = true }
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Icon(if (copied) Icons.Rounded.Check else Icons.Rounded.ContentCopy, "复制代码", tint = if (copied) colors.success else colors.inkSecondary, modifier = Modifier.size(13.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(if (copied) "已复制" else "复制", color = if (copied) colors.success else colors.inkSecondary, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                }
            }
            Box(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                    .padding(horizontal = 11.dp, vertical = 9.dp)
            ) {
                Text(text = block.code, color = colors.inkPrimary, fontSize = 12.5.sp, lineHeight = 18.sp, fontFamily = FontFamily.Monospace)
            }
        }
    }
}

@Composable
internal fun GfmTableCard(block: MarkdownBlock.Table, colors: MuseDeskColors, context: Context) {
    val colWidths = remember(block) { computeMarkdownColumnWidths(block) }
    val cardBg = if (colors.isDark) Color(0xFF161618) else Color(0xFFFAFAFC)
    val headerBg = if (colors.isDark) Color(0xFF232327) else Color(0xFFF0F0F5)
    Surface(
        shape = RoundedCornerShape(10.dp), color = cardBg,
        border = BorderStroke(0.5.dp, colors.separator), modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.horizontalScroll(rememberScrollState())) {
            Row(modifier = Modifier.background(headerBg)) {
                block.headers.forEachIndexed { idx, cell ->
                    Text(
                        text = buildInlineText(cell, colors, context), color = colors.inkPrimary,
                        fontSize = 12.5.sp, lineHeight = 18.sp, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.width(colWidths[idx]).padding(horizontal = 10.dp, vertical = 8.dp)
                    )
                }
            }
            block.rows.forEach { row ->
                HairlineDivider()
                Row {
                    row.forEachIndexed { idx, cell ->
                        Text(
                            text = buildInlineText(cell, colors, context), color = colors.inkPrimary,
                            fontSize = 12.5.sp, lineHeight = 18.sp,
                            modifier = Modifier.width(colWidths.getOrElse(idx) { 96.dp }).padding(horizontal = 10.dp, vertical = 7.dp)
                        )
                    }
                }
            }
        }
    }
}

internal fun buildInlineText(
    inlines: List<MarkdownInline>,
    colors: MuseDeskColors,
    context: Context
): AnnotatedString = buildAnnotatedString {
    val codeBg = colors.bgSecondaryFill.copy(alpha = if (colors.isDark) 0.9f else 0.75f)
    for (token in inlines) {
        when (token) {
            is MarkdownInline.Text -> append(token.text)
            is MarkdownInline.Bold -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(token.text) }
            is MarkdownInline.Italic -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(token.text) }
            is MarkdownInline.InlineCode -> withStyle(
                SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, background = codeBg, color = colors.inkPrimary)
            ) { append(" ${token.code} ") }
            is MarkdownInline.Link -> {
                val safe = NativeMarkdownParser.sanitizeLinkUrl(token.url)
                if (safe != null) {
                    val link = LinkAnnotation.Clickable(
                        tag = "url",
                        styles = TextLinkStyles(style = SpanStyle(color = colors.accent, textDecoration = TextDecoration.Underline)),
                        linkInteractionListener = { ExternalLinkLauncher.open(context, safe) }
                    )
                    withLink(link) { append(token.label) }
                } else {
                    append(token.label)
                }
            }
        }
    }
}

internal fun computeMarkdownColumnWidths(block: MarkdownBlock.Table): List<Dp> {
    val colCount = block.headers.size.coerceAtLeast(1)
    return List(colCount) { colIdx ->
        var maxUnits = markdownVisualUnits(block.headers.getOrNull(colIdx).orEmpty())
        for (row in block.rows) {
            maxUnits = maxOf(maxUnits, markdownVisualUnits(row.getOrNull(colIdx).orEmpty()))
        }
        ((maxUnits * 7.8f) + 24f).coerceIn(76f, 210f).dp
    }
}

internal fun markdownVisualUnits(inlines: List<MarkdownInline>): Float {
    var total = 0f
    for (t in inlines) {
        val s = when (t) {
            is MarkdownInline.Text -> t.text
            is MarkdownInline.Bold -> t.text
            is MarkdownInline.Italic -> t.text
            is MarkdownInline.InlineCode -> t.code
            is MarkdownInline.Link -> t.label
        }
        for (ch in s) total += if (ch.code > 0x2E7F) 1.75f else 1f
    }
    return total
}
