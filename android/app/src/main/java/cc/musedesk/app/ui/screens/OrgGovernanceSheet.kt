package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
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
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WorkspaceFactPackModel
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatEvalStatusLabel
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.OrgGovernanceActions
import cc.musedesk.app.state.WorkspaceTaskReducer
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrgGovernanceSheet(state: MuseDeskUiState, actions: OrgGovernanceActions, onDismiss: () -> Unit) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val gov = state.teamCreateState.orgGov
    val isConnected = state.wsState == WsConnState.CONNECTED
    val activeWs = gov.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(state.selectedWorkspaceId) }
    val scopedThreads = remember(state.threads, activeWs) { WorkspaceTaskReducer.filterThreadsForWorkspace(state, activeWs) }
    val threadNameById = remember(state.threads) { state.threads.associate { it.id to it.name.ifBlank { it.id } } }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.88f).padding(horizontal = 16.dp).padding(bottom = 20.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("组织事实包与中继白名单", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                    Text("空间：${state.workspaceName(activeWs)} · 仅宿主机主人可用", color = colors.inkSecondary, fontSize = 12.sp)
                }
                IconButton(
                    onClick = { if (gov.activeTab == "whitelist") actions.refreshWhitelist() else actions.refreshFactPack() },
                    enabled = isConnected && !gov.factLoading && !gov.whitelistLoading
                ) { Icon(Icons.Rounded.Refresh, contentDescription = "刷新", tint = colors.inkSecondary, modifier = Modifier.size(20.dp)) }
            }
            Row(modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("factpack" to "事实包总览", "whitelist" to "跨群白名单 (${gov.rules.size})").forEach { (key, label) ->
                    val selected = gov.activeTab == key
                    Text(
                        label, color = if (selected) Color.White else colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clip(RoundedCornerShape(9.dp)).background(if (selected) colors.accent else colors.bgSecondaryFill)
                            .clickable { actions.selectTab(key) }.padding(horizontal = 12.dp, vertical = 6.dp)
                    )
                }
            }
            val bannerErr = if (gov.activeTab == "whitelist") gov.whitelistError else gov.factError
            if (bannerErr.isNotBlank()) {
                Text(
                    bannerErr, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp).clip(RoundedCornerShape(8.dp))
                        .background(colors.danger.copy(alpha = 0.12f)).padding(8.dp)
                )
            }
            HairlineDivider()
            if (gov.activeTab == "whitelist") {
                WhitelistTabBody(
                    rules = gov.rules, threads = scopedThreads, threadNameById = threadNameById,
                    loading = gov.whitelistLoading, saving = gov.whitelistSaving, enabled = isConnected,
                    onAdd = { src, dst -> actions.addWhitelistRule(src, dst) },
                    onRemove = { src, dst -> actions.removeWhitelistRule(src, dst) }
                )
            } else {
                FactPackTabBody(pack = gov.factPack, loading = gov.factLoading, threadNameById = threadNameById)
            }
        }
    }
}

@Composable
private fun FactPackTabBody(pack: WorkspaceFactPackModel?, loading: Boolean, threadNameById: Map<String, String>) {
    val colors = LocalMuseDeskColors.current
    if (loading && pack == null) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
        }
        return
    }
    if (pack == null) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("暂无组织事实包快照，请点击右上角刷新", color = colors.inkSecondary, fontSize = 13.sp)
        }
        return
    }
    val s = pack.summary
    LazyColumn(modifier = Modifier.fillMaxSize().padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                MetricTile("任务总数", "${s.totalTasks}", "阻塞 ${s.blockedTasks} · 退回 ${s.totalQaBounces}", Modifier.weight(1f))
                MetricTile("组织草案", "${s.pendingDrafts} 待批", "已批落地 ${s.approvedDrafts}", Modifier.weight(1f))
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                MetricTile("多员工评估", "${s.totalEvals}", "进行中 ${s.runningEvals}", Modifier.weight(1f))
                MetricTile("会话运行态", "${s.runningThreads} 运行", "卡顿 ${s.stalledThreads}", Modifier.weight(1f))
            }
        }
        if (pack.tasks.isNotEmpty()) {
            item { OrgGovSectionLabel("近期任务 (${pack.tasks.size})") }
            items(pack.tasks.take(6), key = { it.refId }) { t ->
                CompactFactRow(t.title, "${t.status} · QA ${t.qaBounces}/${t.maxBounces}")
            }
        }
        if (pack.drafts.isNotEmpty()) {
            item { OrgGovSectionLabel("组织草案 (${pack.drafts.size})") }
            items(pack.drafts.take(5), key = { it.refId }) { d -> CompactFactRow(d.title, d.status) }
        }
        if (pack.evals.isNotEmpty()) {
            item { OrgGovSectionLabel("评估记录 (${pack.evals.size})") }
            items(pack.evals.take(5), key = { it.refId }) { e ->
                CompactFactRow(e.topic, "${formatEvalStatusLabel(e.status)} · 第 ${e.roundCount} 轮")
            }
        }
        if (pack.threadRuns.isNotEmpty()) {
            item { OrgGovSectionLabel("线程运行态 (${pack.threadRuns.size})") }
            items(pack.threadRuns.take(6), key = { it.refId }) { r ->
                CompactFactRow(threadNameById[r.threadId] ?: r.threadId, formatThreadRunDetail(r))
            }
        }
        item { Spacer(Modifier.height(12.dp)) }
    }
}

@Composable
private fun MetricTile(title: String, primary: String, sub: String, modifier: Modifier) {
    val colors = LocalMuseDeskColors.current
    Column(modifier = modifier.clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, color = colors.inkSecondary, fontSize = 11.sp)
        Text(primary, color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        Text(sub, color = colors.inkTertiary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
internal fun OrgGovSectionLabel(text: String) {
    Text(text, color = LocalMuseDeskColors.current.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
}

@Composable
private fun CompactFactRow(title: String, trailing: String) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(9.dp)).background(colors.bgCanvas).padding(horizontal = 11.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(title, color = colors.inkPrimary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Text(trailing, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
