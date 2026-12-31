package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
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
    val focusRequester = remember { FocusRequester() }
    var voiceMode by remember { mutableStateOf(false) }
    var pendingFocus by remember { mutableStateOf(false) }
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
                modifier = Modifier.fillMaxWidth().background(colors.bgCanvas).padding(vertical = 6.dp),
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
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 2.dp),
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
                        Text(img.name, color = colors.inkPrimary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Spacer(Modifier.width(4.dp))
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = "移除图片",
                            tint = colors.inkSecondary,
                            modifier = Modifier.size(14.dp).clickable { onRemoveImage(idx) }
                        )
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = { voiceMode = !voiceMode }, modifier = Modifier.size(40.dp)) {
                Icon(
                    imageVector = if (voiceMode) Icons.Rounded.Keyboard else Icons.Rounded.Mic,
                    contentDescription = if (voiceMode) "切换键盘输入" else "切换按住说话",
                    tint = colors.inkPrimary,
                    modifier = Modifier.size(23.dp)
                )
            }

            if (voiceMode) {
                HoldToTalkPill(
                    modifier = Modifier.weight(1f),
                    onVoicePressDown = onVoicePressDown,
                    onVoiceReleaseCommit = onVoiceReleaseCommit,
                    onVoiceCancel = onVoiceCancel,
                    onHoldingCancelChanged = onHoldingCancelChanged,
                    onHoldingChanged = onHoldingChanged
                )
            } else {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(20.dp))
                        .background(colors.bgCanvas)
                        .padding(horizontal = 14.dp, vertical = 10.dp)
                ) {
                    if (text.isEmpty()) {
                        Text(text = "发消息给 AI 团队…", color = colors.inkSecondary, fontSize = 16.sp)
                    }
                    BasicTextField(
                        value = text,
                        onValueChange = onTextChange,
                        textStyle = TextStyle(color = colors.inkPrimary, fontSize = 16.sp, lineHeight = 22.sp),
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
                    modifier = Modifier.size(34.dp).clip(CircleShape).background(colors.accent).clickable(onClick = onSendText),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(imageVector = Icons.Rounded.ArrowUpward, contentDescription = "发送", tint = Color.White, modifier = Modifier.size(19.dp))
                }
            } else {
                IconButton(onClick = onPickImages, modifier = Modifier.size(40.dp)) {
                    Icon(imageVector = Icons.Rounded.Add, contentDescription = "添加图片", tint = colors.inkPrimary, modifier = Modifier.size(24.dp))
                }
            }
        }
    }
}
