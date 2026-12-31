package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.DRAFT_MAX_OWNER_NOTE_CHARS
import cc.musedesk.app.core.DRAFT_STATUS_OPTIONS
import cc.musedesk.app.core.DraftPlanItem
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatDraftStatusLabel
import cc.musedesk.app.core.parseDraftPayloadSummary
import cc.musedesk.app.state.DraftPlanActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceTaskReducer
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

private val DRAFT_FILTER_OPTIONS = listOf("") + DRAFT_STATUS_OPTIONS

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DraftPlanCenterSheet(
    state: MuseDeskUiState,
    actions: DraftPlanActions,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val ds = state.teamCreateState.drafts
    val isConnected = state.wsState == WsConnState.CONNECTED
    val activeWs = ds.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(state.selectedWorkspaceId) }
    var showCreateDialog by remember { mutableStateOf(false) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.88f).padding(horizontal = 16.dp).padding(bottom = 20.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("组织草案计划中心", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text("空间：${state.workspaceName(activeWs)} · 仅宿主机主人可审批", color = colors.inkSecondary, fontSize = 12.sp)
                }
                Text(
                    "+ 新建",
                    color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent)
                        .clickable(enabled = isConnected && !ds.creating) { showCreateDialog = true }
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                )
                IconButton(onClick = { actions.refresh() }, enabled = isConnected && !ds.loading) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "刷新草案", tint = colors.inkSecondary, modifier = Modifier.size(20.dp))
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                DRAFT_FILTER_OPTIONS.forEach { st ->
                    val selected = ds.statusFilter == st
                    Text(
                        formatDraftStatusLabel(st),
                        color = if (selected) Color.White else colors.inkSecondary,
                        fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clip(RoundedCornerShape(8.dp))
                            .background(if (selected) colors.accent else colors.bgSecondaryFill)
                            .clickable(enabled = isConnected && !ds.loading) { actions.changeStatusFilter(st) }
                            .padding(horizontal = 10.dp, vertical = 5.dp)
                    )
                }
            }

            if (ds.error.isNotBlank()) {
                Text(
                    ds.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp).clip(RoundedCornerShape(8.dp))
                        .background(colors.danger.copy(alpha = 0.12f)).padding(8.dp)
                )
            }
            HairlineDivider()

            when {
                ds.loading && ds.drafts.isEmpty() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
                }
                ds.drafts.isEmpty() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("当前筛选下暂无自主组织草案", color = colors.inkSecondary, fontSize = 13.sp)
                        TextButton(onClick = { showCreateDialog = true }, enabled = isConnected) {
                            Text("创建员工提案草案", color = colors.accent, fontSize = 13.sp)
                        }
                    }
                }
                else -> LazyColumn(
                    modifier = Modifier.fillMaxSize().padding(top = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    items(ds.drafts, key = { it.id }) { draft ->
                        DraftPlanCard(
                            draft = draft,
                            busy = ds.busyDraftId == draft.id,
                            busyAction = if (ds.busyDraftId == draft.id) ds.busyAction else "",
                            enabled = isConnected && ds.busyDraftId.isBlank(),
                            onApprove = { note -> actions.approveDraft(draft, note) },
                            onReject = { note -> actions.rejectDraft(draft, note) }
                        )
                    }
                    item { Spacer(Modifier.height(12.dp)) }
                }
            }
        }
    }

    if (showCreateDialog) {
        DraftPlanCreateDialog(state = state, actions = actions, onDismiss = { showCreateDialog = false })
    }
}

@Composable
private fun DraftPlanCard(
    draft: DraftPlanItem,
    busy: Boolean,
    busyAction: String,
    enabled: Boolean,
    onApprove: (String) -> Unit,
    onReject: (String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val parsed = remember(draft.payloadJson) { parseDraftPayloadSummary(draft.payloadJson) }
    var note by remember(draft.id) { mutableStateOf(draft.ownerNote) }
    val statusColor = when (draft.status) {
        "approved" -> colors.success
        "rejected" -> colors.danger
        "pending" -> colors.accent
        else -> colors.inkSecondary
    }
    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(draft.title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(6.dp))
            Text(
                formatDraftStatusLabel(draft.status), color = statusColor, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(statusColor.copy(alpha = 0.14f)).padding(horizontal = 7.dp, vertical = 2.dp)
            )
        }
        if (parsed.summary.isNotBlank() && parsed.summary != draft.title) {
            Text(parsed.summary, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (parsed.actionLines.isNotEmpty()) {
            Text(parsed.actionLines.joinToString(" · "), color = colors.inkPrimary, fontSize = 12.sp)
        }
        if (draft.payloadHash.isNotBlank()) {
            Text("校验哈希：${draft.payloadHash.take(12)}…", color = colors.inkTertiary, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
        }
        if (draft.isPending) {
            OutlinedTextField(
                value = note,
                onValueChange = { note = it.take(DRAFT_MAX_OWNER_NOTE_CHARS) },
                singleLine = true,
                label = { Text("审批备注（可选，限 500 字）", fontSize = 11.sp) },
                modifier = Modifier.fillMaxWidth()
            )
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(onClick = { onReject(note) }, enabled = enabled, modifier = Modifier.weight(1f)) {
                    Text(if (busy && busyAction == "reject") "驳回中…" else "驳回", color = colors.danger, fontSize = 13.sp)
                }
                Button(
                    onClick = { onApprove(note) },
                    enabled = enabled && draft.payloadHash.isNotBlank(),
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                    modifier = Modifier.weight(2f).height(40.dp)
                ) {
                    Text(if (busy && busyAction == "approve") "落地中…" else "批准落地", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        } else if (draft.ownerNote.isNotBlank()) {
            Text("主人备注：${draft.ownerNote}", color = colors.inkSecondary, fontSize = 11.sp)
        }
    }
}
