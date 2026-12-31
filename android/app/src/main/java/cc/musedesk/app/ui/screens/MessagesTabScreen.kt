package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Search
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ScheduleSheetActions
import cc.musedesk.app.core.WorkspaceDocsSheetActions
import cc.musedesk.app.core.WorkspaceFilesSheetActions
import cc.musedesk.app.core.WorkspaceRulesSheetActions
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceConfigSheetActions
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.WsStatusSlimBar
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

    Column(modifier = Modifier.fillMaxSize().background(colors.bgSurface)) {
        Row(
            modifier = Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 16.dp),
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
            if (shouldShowMessagesSchedules(state.isSharedMember)) {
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
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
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
                        showNeedsUser = shouldShowNeedsUserBadge(thread.needsUser, state.isSharedMember),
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
