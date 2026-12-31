package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Forum
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkspaceSearchDocHit
import cc.musedesk.app.core.WorkspaceSearchMessageHit
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.components.formatRelativeTime
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun filterLocalMatchedThreads(
    threads: List<ThreadSummary>,
    selectedWorkspaceId: String,
    cleanQuery: String,
    limit: Int = 12
): List<ThreadSummary> {
    if (cleanQuery.isEmpty()) return emptyList()
    val qLower = cleanQuery.lowercase()
    return threads.filter { t ->
        val wsOk = selectedWorkspaceId == "all" || t.workspaceId == selectedWorkspaceId
        wsOk && (t.name.lowercase().contains(qLower) || t.lastMessagePreview.lowercase().contains(qLower))
    }.sortedByDescending { it.lastMessageAt }.take(limit)
}

internal fun formatSearchScopeBadge(
    isSharedMember: Boolean,
    sharedScopeName: String,
    workspaceName: String
): String = if (isSharedMember) {
    "已授权范围 · ${sharedScopeName.ifBlank { "受邀协作" }}"
} else {
    "仅搜：$workspaceName"
}

internal fun sanitizeSearchPreview(preview: String): String =
    preview.replace("<!--MUSEDESK_DETAILS-->", " ").trim()

@Composable
internal fun SearchSectionHeader(title: String, count: Int) {
    val colors = LocalMuseDeskColors.current
    Text(
        "$title ($count)",
        color = colors.inkSecondary,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(top = 8.dp, bottom = 2.dp)
    )
}

@Composable
internal fun SearchThreadHitRow(thread: ThreadSummary, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        SquircleAvatar(label = thread.name, seed = thread.id, size = 34.dp, cornerRadius = 9.dp, isGroup = thread.type == "group", isSecretary = thread.isPlatformSecretary)
        Spacer(Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(thread.name, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (thread.lastMessagePreview.isNotBlank()) {
                Text(sanitizeSearchPreview(thread.lastMessagePreview), color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
internal fun SearchMessageHitRow(hit: WorkspaceSearchMessageHit, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.Forum, contentDescription = null, tint = colors.accent, modifier = Modifier.size(14.dp))
            Spacer(Modifier.width(6.dp))
            Text(hit.threadName, color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (hit.ts > 0L) Text(formatRelativeTime(hit.ts), color = colors.inkSecondary, fontSize = 11.sp)
        }
        val line = if (hit.sender.isNotBlank()) "${hit.sender}: ${hit.snippet}" else hit.snippet
        Text(line, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
internal fun SearchDocHitCard(doc: WorkspaceSearchDocHit, expanded: Boolean, onToggleExpand: () -> Unit, onCopySummary: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Column(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).clickable(onClick = onToggleExpand).padding(horizontal = 12.dp, vertical = 10.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.Description, contentDescription = null, tint = colors.accent, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(8.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(doc.title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val meta = listOf(doc.sourceEngine.ifBlank { "共享文档" }, formatRelativeTime(doc.updatedAt)).filter { it.isNotBlank() }.joinToString(" · ")
                Text(meta, color = colors.inkSecondary, fontSize = 11.sp)
            }
            Icon(if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, contentDescription = null, tint = colors.inkSecondary, modifier = Modifier.size(18.dp))
        }
        if (expanded) {
            Spacer(Modifier.height(8.dp)); HairlineDivider(); Spacer(Modifier.height(8.dp))
            Text(doc.summary.ifBlank { "暂无摘要内容" }, color = colors.inkPrimary, fontSize = 13.sp, lineHeight = 19.sp)
            Spacer(Modifier.height(6.dp))
            Row(
                modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(colors.accent.copy(alpha = 0.12f)).clickable(onClick = onCopySummary).padding(horizontal = 10.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Rounded.ContentCopy, contentDescription = null, tint = colors.accent, modifier = Modifier.size(13.dp))
                Spacer(Modifier.width(5.dp))
                Text("复制摘要", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            }
        }
    }
}
