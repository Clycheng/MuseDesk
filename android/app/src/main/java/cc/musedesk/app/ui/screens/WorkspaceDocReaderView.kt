package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.SharedDocItem
import cc.musedesk.app.core.formatSourceEngineLabel
import cc.musedesk.app.core.visibleDocSourcePath
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.NativeMarkdownView
import cc.musedesk.app.ui.components.formatRelativeTime
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun formatDocsScopeLabel(state: MuseDeskUiState): String = when {
    state.isIsolatedTenant -> "独立隔离区 · ${state.workspaceName(state.selectedWorkspaceId)}"
    state.isSharedMember -> "已授权 · ${state.sharedScope?.scopeName.orEmpty().ifBlank { "团队协作" }}"
    else -> state.workspaceName(state.selectedWorkspaceId)
}

@Composable
internal fun SharedDocListRow(
    doc: SharedDocItem,
    canManage: Boolean,
    isConnected: Boolean,
    pinning: Boolean,
    onClick: () -> Unit,
    onTogglePin: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Column(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 12.dp, horizontal = 4.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (doc.pinned) {
                Icon(Icons.Rounded.PushPin, contentDescription = "置顶", tint = colors.accent, modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(5.dp))
            }
            Text(doc.title, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(8.dp))
            Text(
                formatSourceEngineLabel(doc.sourceEngine), color = colors.inkSecondary, fontSize = 11.sp,
                modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.bgSecondaryFill).padding(horizontal = 6.dp, vertical = 2.dp)
            )
            if (canManage) {
                IconButton(onClick = onTogglePin, enabled = isConnected && !pinning, modifier = Modifier.size(30.dp)) {
                    Icon(
                        Icons.Rounded.PushPin,
                        contentDescription = if (doc.pinned) "取消置顶" else "置顶注入 L0",
                        tint = if (doc.pinned) colors.accent else colors.inkTertiary,
                        modifier = Modifier.size(15.dp)
                    )
                }
            }
        }
        if (doc.summary.isNotBlank()) {
            Text(doc.summary, color = colors.inkSecondary, fontSize = 13.sp, lineHeight = 18.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(doc.workspaceName.ifBlank { "当前空间" }, color = colors.inkTertiary, fontSize = 11.sp)
            if (doc.updatedAt > 0L) Text(formatRelativeTime(doc.updatedAt), color = colors.inkTertiary, fontSize = 11.sp)
        }
    }
}

@Composable
internal fun DocReaderView(
    state: MuseDeskUiState,
    canManage: Boolean,
    isConnected: Boolean,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onTogglePin: (SharedDocItem) -> Unit,
    onCopy: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val docsState = state.docsState
    val doc = docsState.activeDoc
    val safePath = visibleDocSourcePath(doc, state.isNonOwner)
    val canCopy = !docsState.reading && docsState.activeContent.isNotBlank()
    val pinning = doc != null && docsState.pinningDocIds.contains(doc.id)

    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "返回列表", tint = colors.inkPrimary)
        }
        Text(doc?.title ?: "共享文档", color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        if (canManage && doc != null) {
            TextButton(onClick = { onTogglePin(doc) }, enabled = isConnected && !pinning) {
                Icon(Icons.Rounded.PushPin, contentDescription = null, tint = if (doc.pinned) colors.accent else colors.inkSecondary, modifier = Modifier.size(15.dp))
                Spacer(Modifier.width(3.dp))
                Text(if (doc.pinned) "已置顶" else "置顶 L0", color = if (doc.pinned) colors.accent else colors.inkSecondary, fontSize = 12.sp)
            }
        }
        IconButton(onClick = onCopy, enabled = canCopy) {
            Icon(Icons.Rounded.ContentCopy, contentDescription = "复制全文", tint = if (canCopy) colors.accent else colors.inkTertiary, modifier = Modifier.size(20.dp))
        }
    }
    if (doc != null) {
        Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(formatSourceEngineLabel(doc.sourceEngine), color = colors.accent, fontSize = 11.sp, modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 7.dp, vertical = 2.dp))
            if (!canManage && doc.pinned) {
                Text("已置顶", color = colors.accent, fontSize = 11.sp, modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 7.dp, vertical = 2.dp))
            }
            if (doc.updatedAt > 0L) Text(formatRelativeTime(doc.updatedAt), color = colors.inkTertiary, fontSize = 12.sp)
        }
    }
    if (!state.isNonOwner && safePath.isNotBlank()) {
        Text(safePath, color = colors.inkTertiary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
    }
    HairlineDivider()
    when {
        docsState.reading -> DocsCenteredStatus(loading = true, message = "正在读取文档内容…")
        docsState.readError.isNotBlank() -> DocsCenteredStatus(loading = false, message = docsState.readError, isError = true, retryLabel = "重试读取", onRetry = onRetry)
        docsState.activeContent.isBlank() -> DocsCenteredStatus(loading = false, message = "该文档暂无正文内容")
        else -> Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 12.dp)) {
            NativeMarkdownView(markdown = docsState.activeContent, textColor = colors.inkPrimary)
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
internal fun DocsCenteredStatus(loading: Boolean, message: String, isError: Boolean = false, retryLabel: String = "", onRetry: (() -> Unit)? = null) {
    val colors = LocalMuseDeskColors.current
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (loading) CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
            Text(message, color = if (isError) colors.danger else colors.inkSecondary, fontSize = 13.sp)
            if (onRetry != null && retryLabel.isNotBlank()) {
                TextButton(onClick = onRetry) { Text(retryLabel, color = colors.accent, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}
