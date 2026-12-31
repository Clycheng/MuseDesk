package cc.musedesk.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.ExternalLinkLauncher
import cc.musedesk.app.core.MarkdownBlock
import cc.musedesk.app.core.NativeMarkdownParser
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

/**
 * Pure Jetpack Compose Apple-minimalist Markdown renderer (zero WebView).
 * Supports headings, paragraphs, lists, quotes, rounded horizontal-scroll code blocks with one-tap copy,
 * horizontal-scroll GFM tables, and safe `http(s)://` links routed via [ExternalLinkLauncher].
 */
@Composable
fun NativeMarkdownView(
    markdown: String,
    textColor: Color,
    modifier: Modifier = Modifier,
    fontSize: TextUnit = 15.sp,
    lineHeight: TextUnit = 22.sp
) {
    val colors = LocalMuseDeskColors.current
    val context = LocalContext.current
    val blocks = remember(markdown) { NativeMarkdownParser.parse(markdown) }

    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        blocks.forEach { block ->
            when (block) {
                is MarkdownBlock.Heading -> {
                    val hSize = when (block.level) {
                        1 -> (fontSize.value + 4f).sp
                        2 -> (fontSize.value + 2.5f).sp
                        3 -> (fontSize.value + 1f).sp
                        else -> fontSize
                    }
                    Text(
                        text = buildInlineText(block.inlines, colors, context),
                        color = textColor,
                        fontSize = hSize,
                        lineHeight = (hSize.value + 7f).sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                is MarkdownBlock.Paragraph -> Text(
                    text = buildInlineText(block.inlines, colors, context),
                    color = textColor,
                    fontSize = fontSize,
                    lineHeight = lineHeight
                )

                is MarkdownBlock.BulletList -> {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        block.items.forEach { item ->
                            Row(verticalAlignment = Alignment.Top) {
                                Text("•", color = colors.inkSecondary, fontSize = fontSize, lineHeight = lineHeight, modifier = Modifier.padding(end = 7.dp))
                                Text(buildInlineText(item, colors, context), color = textColor, fontSize = fontSize, lineHeight = lineHeight, modifier = Modifier.weight(1f))
                            }
                        }
                    }
                }

                is MarkdownBlock.OrderedList -> {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        block.items.forEach { (marker, item) ->
                            Row(verticalAlignment = Alignment.Top) {
                                Text(marker, color = colors.inkSecondary, fontSize = fontSize, lineHeight = lineHeight, fontWeight = FontWeight.Medium, modifier = Modifier.padding(end = 6.dp))
                                Text(buildInlineText(item, colors, context), color = textColor, fontSize = fontSize, lineHeight = lineHeight, modifier = Modifier.weight(1f))
                            }
                        }
                    }
                }

                is MarkdownBlock.BlockQuote -> {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(IntrinsicSize.Min)
                            .clip(RoundedCornerShape(8.dp))
                            .background(colors.bgSecondaryFill.copy(alpha = 0.55f))
                            .padding(end = 10.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .width(3.dp)
                                .fillMaxHeight()
                                .background(colors.accent.copy(alpha = 0.65f))
                        )
                        Column(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            block.lines.forEach { qLine ->
                                Text(
                                    text = buildInlineText(qLine, colors, context),
                                    color = colors.inkSecondary,
                                    fontSize = (fontSize.value - 0.5f).sp,
                                    lineHeight = (lineHeight.value - 1f).sp
                                )
                            }
                        }
                    }
                }

                is MarkdownBlock.CodeBlock -> CodeBlockCard(block = block, colors = colors)

                is MarkdownBlock.Table -> GfmTableCard(block = block, colors = colors, context = context)

                MarkdownBlock.HorizontalRule -> HairlineDivider()
            }
        }
    }
}
