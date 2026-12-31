package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.EvalRunItem
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatEvalStatusLabel
import cc.musedesk.app.state.EvalCenterActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceTaskReducer
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EvalCenterSheet(state: MuseDeskUiState, actions: EvalCenterActions, onDismiss: () -> Unit) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val es = state.teamCreateState.evals
    val isConnected = state.wsState == WsConnState.CONNECTED
    val activeWs = es.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(state.selectedWorkspaceId) }
    var showStartDialog by remember { mutableStateOf(false) }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.88f).padding(horizontal = 16.dp).padding(bottom = 20.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                if (es.selectedRunId.isNotBlank()) {
                    Text(
                        "‹ 返回", color = colors.accent, fontSize = 14.sp, fontWeight = FontWeight.Medium,
                        modifier = Modifier.clickable { actions.backToList() }.padding(end = 10.dp, top = 4.dp, bottom = 4.dp)
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        if (es.selectedRunId.isNotBlank()) "评估详情与各员工意见" else "多员工评估评审中心",
                        color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis
                    )
                    Text("空间：${state.workspaceName(activeWs)} · 仅宿主机主人可用", color = colors.inkSecondary, fontSize = 12.sp)
                }
                if (es.selectedRunId.isBlank()) {
                    Text(
                        "+ 发起", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent)
                            .clickable(enabled = isConnected && !es.starting) { showStartDialog = true }
                            .padding(horizontal = 10.dp, vertical = 6.dp)
                    )
                }
                IconButton(onClick = { actions.refresh() }, enabled = isConnected && !es.loading && !es.detailLoading) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "刷新评估", tint = colors.inkSecondary, modifier = Modifier.size(20.dp))
                }
            }
            if (es.error.isNotBlank()) {
                Text(
                    es.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp).clip(RoundedCornerShape(8.dp))
                        .background(colors.danger.copy(alpha = 0.12f)).padding(8.dp)
                )
            }
            HairlineDivider()
            if (es.selectedRunId.isNotBlank()) {
                EvalRunDetailBody(es.selectedRun ?: es.runs.firstOrNull { it.id == es.selectedRunId }, es.detailLoading)
            } else if (es.loading && es.runs.isEmpty()) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
                }
            } else if (es.runs.isEmpty()) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("当前空间暂无多员工评估记录", color = colors.inkSecondary, fontSize = 13.sp)
                        TextButton(onClick = { showStartDialog = true }, enabled = isConnected && !es.starting) {
                            Text("发起首次多员工盲评", color = colors.accent, fontSize = 13.sp)
                        }
                    }
                }
            } else {
                LazyColumn(modifier = Modifier.fillMaxSize().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(es.runs, key = { it.id }) { run -> EvalRunSummaryCard(run) { actions.loadRunDetail(run.id) } }
                    item { Spacer(Modifier.height(12.dp)) }
                }
            }
        }
    }
    if (showStartDialog) EvalStartDialog(state = state, actions = actions, onDismiss = { showStartDialog = false })
}

@Composable
private fun EvalRunSummaryCard(run: EvalRunItem, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    val statusColor = evalStatusColor(run.status)
    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas).clickable(onClick = onClick).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(run.topic, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(8.dp))
            EvalBadge(formatEvalStatusLabel(run.status), statusColor)
        }
        Text(
            formatEvalSummaryMeta(run.roundCount, run.participants.size, run.opinions.size),
            color = colors.inkSecondary, fontSize = 11.sp
        )
        if (run.summary.isNotBlank()) Text(run.summary, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}
