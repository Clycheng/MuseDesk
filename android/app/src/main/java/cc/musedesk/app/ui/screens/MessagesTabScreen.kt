package cc.musedesk.app.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ScheduleSheetActions
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkspaceDocsSheetActions
import cc.musedesk.app.core.WorkspaceFilesSheetActions
import cc.musedesk.app.core.WorkspaceRulesSheetActions
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceConfigSheetActions
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.components.WsStatusSlimBar
import cc.musedesk.app.ui.components.formatRelativeTime
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MessagesTabScreen(
    state: MuseDeskUiState,
    onSelectWorkspace: (String) -> Unit,
    onCreateWorkspace: (String, Boolean) -> String?,
    onUpdateSearch: (String) -> Unit,
    onClearSearch: () -> Unit,
    scheduleActions: ScheduleSheetActions,
    docsActions: WorkspaceDocsSheetActions,
    rulesActions: WorkspaceRulesSheetActions,
    filesActions: WorkspaceFilesSheetActions,
    workspaceConfigActions: WorkspaceConfigSheetActions,
    onOpenThread: (String) -> Unit,
    onTogglePin: (String) -> Unit,
    onMarkRead: (String) -> Unit,
    onOpenTeamTab: () -> Unit,
    onShowToast: (String) -> Unit,
    onReconnect: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    var showSearchSheet by remember { mutableStateOf(false) }
    var showDocsSheet by remember { mutableStateOf(false) }
    var showSchedulesSheet by remember { mutableStateOf(false) }
    var showWorkspaceSheet by remember { mutableStateOf(false) }
    var editingWorkspace by remember { mutableStateOf<WorkspaceSummary?>(null) }
    val threads = remember(state.threads, state.selectedWorkspaceId, state.searchQuery, state.pinnedThreadIds) {
        state.scopedThreads()
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgSurface)
    ) {
        // 52dp Minimalist Top Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(16.dp))
                    .background(colors.bgCanvas)
                    .clickable { showWorkspaceSheet = true }
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(
                            if (state.wsState == WsConnState.CONNECTED && state.activeHost?.isOnline != false) colors.success
                            else colors.warn
                        )
                )
                Spacer(Modifier.width(7.dp))
                Text(
                    text = state.workspaceName(state.selectedWorkspaceId),
                    color = colors.inkPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Icon(
                    imageVector = Icons.Rounded.KeyboardArrowDown,
                    contentDescription = "切换空间",
                    tint = colors.inkSecondary,
                    modifier = Modifier.size(18.dp)
                )
            }
            Spacer(Modifier.weight(1f))
            IconButton(onClick = { showSearchSheet = true }) {
                Icon(Icons.Rounded.Search, contentDescription = "空间搜索", tint = colors.inkPrimary)
            }
            IconButton(onClick = { showDocsSheet = true }) {
                Icon(Icons.Rounded.Description, contentDescription = "共享文档", tint = colors.inkPrimary)
            }
            if (!state.isSharedMember) {
                IconButton(onClick = { showSchedulesSheet = true }) {
                    Icon(Icons.Rounded.Schedule, contentDescription = "定时任务", tint = colors.inkPrimary)
                }
            }
            IconButton(onClick = onOpenTeamTab) {
                Icon(Icons.Rounded.Add, contentDescription = "找 AI 员工或群聊", tint = colors.inkPrimary)
            }
        }
        HairlineDivider()
        WsStatusSlimBar(state.wsState, state.wsNotice, onReconnect)

        if (threads.isEmpty()) {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("暂无会话", color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.Medium)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = if (state.activeHost == null) "请先在「我」连接在线主机" else "点击右上角 + 找 AI 员工开始对话",
                        color = colors.inkSecondary,
                        fontSize = 13.sp
                    )
                }
            }
        } else {
            LazyColumn(modifier = Modifier.fillMaxSize()) {
                items(threads, key = { it.id }) { thread ->
                    ThreadMessageRow(
                        thread = thread,
                        isPinned = state.isThreadPinned(thread),
                        isUnread = state.isThreadUnread(thread),
                        hasPendingApproval = state.hasPendingApproval(thread.id),
                        showNeedsUser = thread.needsUser && !state.isSharedMember,
                        onClick = { onOpenThread(thread.id) },
                        onTogglePin = { onTogglePin(thread.id) },
                        onMarkRead = { onMarkRead(thread.id) }
                    )
                    HairlineDivider(startIndent = 76.dp)
                }
            }
        }
    }

    if (showWorkspaceSheet) {
        WorkspacePickerSheet(
            workspaces = state.workspaces, selectedWorkspaceId = state.selectedWorkspaceId, isSharedMember = state.isSharedMember,
            workspaceCreating = state.workspaceCreating, workspaceCreateError = state.workspaceCreateError,
            lastCreatedWorkspaceReqId = state.lastCreatedWorkspaceReqId, onCreateWorkspace = onCreateWorkspace,
            onEditWorkspace = if (!state.isSharedMember) { ws -> showWorkspaceSheet = false; editingWorkspace = ws } else null,
            onSelect = onSelectWorkspace, onDismiss = { showWorkspaceSheet = false }
        )
    }
    editingWorkspace?.takeIf { !state.isSharedMember }?.let { targetWs ->
        WorkspaceConfigSheet(state = state, workspace = targetWs, actions = workspaceConfigActions, onDismiss = { editingWorkspace = null })
    }
    if (showSearchSheet) {
        WorkspaceSearchSheet(
            state = state, onQueryChange = onUpdateSearch, onOpenThread = onOpenThread, onShowToast = onShowToast,
            onDismiss = { showSearchSheet = false; onClearSearch() }
        )
    }
    if (showDocsSheet) {
        WorkspaceDocsSheet(state = state, actions = docsActions, rulesActions = rulesActions, filesActions = filesActions, onShowToast = onShowToast, onDismiss = { showDocsSheet = false })
    }
    if (showSchedulesSheet && !state.isSharedMember) {
        SchedulesSheet(state = state, actions = scheduleActions, onDismiss = { showSchedulesSheet = false })
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ThreadMessageRow(
    thread: ThreadSummary,
    isPinned: Boolean,
    isUnread: Boolean,
    hasPendingApproval: Boolean,
    showNeedsUser: Boolean,
    onClick: () -> Unit,
    onTogglePin: () -> Unit,
    onMarkRead: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    var showMenu by remember { mutableStateOf(false) }
    val rowBg = if (isPinned) colors.bgPinnedRow else colors.bgSurface
    val isRunning = thread.typingAgentIds.isNotEmpty() || thread.runStatus == "running"

    SwipeableThreadRow(
        canTogglePin = !thread.isPlatformSecretary,
        isPinned = isPinned,
        onTogglePin = onTogglePin,
        onMarkRead = onMarkRead
    ) { isRevealed, closeSwipe ->
        Box(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(72.dp)
                    .background(rowBg)
                    .combinedClickable(
                        onClick = { if (isRevealed) closeSwipe() else onClick() },
                        onLongClick = { if (isRevealed) closeSwipe() else showMenu = true }
                    )
                    .padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
            Box {
                SquircleAvatar(
                    label = thread.name,
                    seed = thread.id,
                    size = 48.dp,
                    cornerRadius = 12.dp,
                    isGroup = thread.type == "group",
                    isSecretary = thread.isPlatformSecretary
                )
                if (isUnread) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .size(10.dp)
                            .clip(CircleShape)
                            .background(colors.danger)
                    )
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = thread.name,
                        color = colors.inkPrimary,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    if (isPinned) {
                        Icon(
                            imageVector = Icons.Rounded.PushPin,
                            contentDescription = "已置顶",
                            tint = colors.inkTertiary,
                            modifier = Modifier.size(13.dp)
                        )
                        Spacer(Modifier.width(4.dp))
                    }
                    Text(
                        text = formatRelativeTime(thread.lastMessageAt),
                        color = colors.inkSecondary,
                        fontSize = 12.sp,
                        maxLines = 1
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (hasPendingApproval) {
                        Text(
                            text = "[待拍板] ",
                            color = Color(0xFFFF5E3A),
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium
                        )
                    } else if (isRunning) {
                        Text(
                            text = "正在处理… ",
                            color = colors.accent,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium
                        )
                    } else if (showNeedsUser) {
                        Text(
                            text = "待回复",
                            color = colors.warn,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier
                                .padding(end = 6.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .background(colors.warn.copy(alpha = 0.14f))
                                .padding(horizontal = 6.dp, vertical = 1.dp)
                        )
                    }
                    val preview = thread.lastMessagePreview
                        .replace("<!--MUSEDESK_DETAILS-->", " ")
                        .replace("\n", " ")
                        .trim()
                        .ifBlank { if (thread.type == "group") "团队群聊" else "点击开始对话" }
                    Text(
                        text = preview,
                        color = colors.inkSecondary,
                        fontSize = 14.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
        DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
            if (!thread.isPlatformSecretary) {
                DropdownMenuItem(
                    text = { Text(if (isPinned) "取消置顶" else "置顶会话") },
                    onClick = {
                        showMenu = false
                        onTogglePin()
                    }
                )
            }
            DropdownMenuItem(
                text = { Text("标为已读") },
                onClick = { showMenu = false; onMarkRead() }
            )
        }
        }
    }
}


