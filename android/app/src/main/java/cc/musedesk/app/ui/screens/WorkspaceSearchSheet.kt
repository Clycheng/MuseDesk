package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Forum
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkspaceSearchDocHit
import cc.musedesk.app.core.WorkspaceSearchMessageHit
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.components.formatRelativeTime
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceSearchSheet(
    state: MuseDeskUiState,
    onQueryChange: (String) -> Unit,
    onOpenThread: (String) -> Unit,
    onShowToast: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var expandedDocIds by remember { mutableStateOf(emptySet<String>()) }
    val search = state.searchState
    val cleanQuery = search.query.trim()

    val matchedThreads = remember(state.threads, state.selectedWorkspaceId, cleanQuery) {
        if (cleanQuery.isEmpty()) emptyList()
        else {
            val qLower = cleanQuery.lowercase()
            state.threads.filter { t ->
                val wsOk = state.selectedWorkspaceId == "all" || t.workspaceId == state.selectedWorkspaceId
                wsOk && (t.name.lowercase().contains(qLower) || t.lastMessagePreview.lowercase().contains(qLower))
            }.sortedByDescending { it.lastMessageAt }.take(12)
        }
    }

    val scopeLabel = if (state.isSharedMember) {
        "已授权范围 · ${state.sharedScope?.scopeName.orEmpty().ifBlank { "受邀协作" }}"
    } else {
        "仅搜：${state.workspaceName(state.selectedWorkspaceId)}"
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.86f).padding(horizontal = 16.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Text("空间搜索", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    text = scopeLabel, color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 10.dp, vertical = 4.dp)
                )
            }
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = search.query,
                onValueChange = onQueryChange,
                placeholder = {
                    Text(
                        if (state.isSharedMember) "搜索已授权群聊与已加载消息" else "搜索当前空间的会话、历史消息与共享文档",
                        fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis
                    )
                },
                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, tint = colors.inkSecondary) },
                trailingIcon = {
                    if (search.query.isNotEmpty()) {
                        IconButton(onClick = { onQueryChange("") }) {
                            Icon(Icons.Rounded.Close, contentDescription = "清空", tint = colors.inkSecondary, modifier = Modifier.size(18.dp))
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = colors.bgCanvas, unfocusedContainerColor = colors.bgCanvas,
                    focusedBorderColor = colors.accent, unfocusedBorderColor = Color.Transparent
                ),
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(10.dp))

            if (cleanQuery.isEmpty()) {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 40.dp), contentAlignment = Alignment.Center) {
                    Text(
                        text = if (state.isSharedMember) "输入关键词检索已授权范围内的本地消息" else "输入关键词检索当前空间历史记录与共享文档",
                        color = colors.inkSecondary, fontSize = 13.sp
                    )
                }
            } else {
                LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (search.loading) {
                        item(key = "loading") {
                            Row(modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = colors.accent)
                                Spacer(Modifier.width(8.dp))
                                Text("正在检索空间记录…", color = colors.inkSecondary, fontSize = 13.sp)
                            }
                        }
                    }
                    if (search.error.isNotBlank()) {
                        item(key = "error") {
                            Text(
                                text = search.error, color = colors.danger, fontSize = 13.sp,
                                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.1f)).padding(horizontal = 12.dp, vertical = 8.dp)
                            )
                        }
                    }
                    if (matchedThreads.isNotEmpty()) {
                        item(key = "sec_threads") { SearchSectionHeader("匹配会话", matchedThreads.size) }
                        items(matchedThreads, key = { "th_${it.id}" }) { thread ->
                            SearchThreadHitRow(thread) { onDismiss(); onOpenThread(thread.id) }
                        }
                    }
                    if (search.messages.isNotEmpty()) {
                        item(key = "sec_msgs") { SearchSectionHeader("历史聊天记录", search.messages.size) }
                        items(search.messages, key = { "msg_${it.threadId}_${it.messageId}_${it.dbId}" }) { hit ->
                            SearchMessageHitRow(hit) { onDismiss(); onOpenThread(hit.threadId) }
                        }
                    }
                    if (search.docs.isNotEmpty()) {
                        item(key = "sec_docs") { SearchSectionHeader("共享文档", search.docs.size) }
                        items(search.docs, key = { "doc_${it.id}" }) { doc ->
                            val expanded = expandedDocIds.contains(doc.id)
                            SearchDocHitCard(
                                doc = doc, expanded = expanded,
                                onToggleExpand = { expandedDocIds = if (expanded) expandedDocIds - doc.id else expandedDocIds + doc.id },
                                onCopySummary = {
                                    clipboard.setText(AnnotatedString(doc.summary.ifBlank { doc.title }))
                                    onShowToast("已复制文档摘要")
                                }
                            )
                        }
                    }
                    if (!search.loading && search.error.isBlank() && matchedThreads.isEmpty() && search.messages.isEmpty() && search.docs.isEmpty()) {
                        item(key = "empty") {
                            Box(modifier = Modifier.fillMaxWidth().padding(vertical = 36.dp), contentAlignment = Alignment.Center) {
                                Text("未找到与「$cleanQuery」匹配的结果", color = colors.inkSecondary, fontSize = 14.sp)
                            }
                        }
                    }
                    item(key = "spacer") { Spacer(Modifier.height(24.dp)) }
                }
            }
        }
    }
}

@Composable
private fun SearchSectionHeader(title: String, count: Int) {
    val colors = LocalMuseDeskColors.current
    Text("$title ($count)", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp, bottom = 2.dp))
}

@Composable
private fun SearchThreadHitRow(thread: ThreadSummary, onClick: () -> Unit) {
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
                Text(thread.lastMessagePreview.replace("<!--MUSEDESK_DETAILS-->", " ").trim(), color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun SearchMessageHitRow(hit: WorkspaceSearchMessageHit, onClick: () -> Unit) {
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
private fun SearchDocHitCard(doc: WorkspaceSearchDocHit, expanded: Boolean, onToggleExpand: () -> Unit, onCopySummary: () -> Unit) {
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
