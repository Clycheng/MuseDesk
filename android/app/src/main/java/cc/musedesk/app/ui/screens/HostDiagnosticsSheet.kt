package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.DiagnosticEngineItem
import cc.musedesk.app.core.DiagnosticErrorItem
import cc.musedesk.app.core.HostDiagnosticsReport
import cc.musedesk.app.core.HostDiagnosticsSheetActions
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatDiagnosticsBytes
import cc.musedesk.app.core.formatDiagnosticsUptime
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HostDiagnosticsSheet(
    state: MuseDeskUiState,
    actions: HostDiagnosticsSheetActions,
    onShowToast: (String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val diag = state.diagnosticsState
    val report = diag.report
    val isOnline = state.wsState == WsConnState.CONNECTED

    LaunchedEffect(state.activeHostId, state.wsState) {
        if (isOnline && !diag.loading) actions.onRunDiagnostics()
    }
    DisposableEffect(Unit) { onDispose { actions.onCloseSheet() } }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.bgCanvas,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp).navigationBarsPadding().padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("宿主机诊断与健康体检", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text(state.activeHost?.name?.ifBlank { "当前宿主机" } ?: "当前宿主机", color = colors.inkSecondary, fontSize = 12.sp)
                }
                OutlinedButton(onClick = { actions.onRunDiagnostics() }, enabled = isOnline && !diag.loading, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                    if (diag.loading) CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp) else Text("重新体检", fontSize = 12.sp)
                }
                Spacer(Modifier.width(6.dp))
                OutlinedButton(
                    onClick = {
                        report?.rawReportJson?.takeIf { it.isNotBlank() }?.let { raw ->
                            clipboard.setText(AnnotatedString(raw)); onShowToast("已复制脱敏诊断报告 JSON")
                        }
                    },
                    enabled = report != null && report.rawReportJson.isNotBlank(),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                ) { Text("复制报告", fontSize = 12.sp) }
            }

            if (diag.error.isNotBlank()) {
                Text(diag.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.10f)).padding(10.dp))
            }

            if (report == null) {
                InsetGroupedCard {
                    Box(Modifier.fillMaxWidth().padding(28.dp), contentAlignment = Alignment.Center) {
                        val hint = when {
                            diag.loading -> "正在采集宿主机脱敏体检快照…"
                            !isOnline -> "主机未连接，重连后可一键执行健康体检"
                            else -> "点击右上角「重新体检」获取宿主机健康快照"
                        }
                        Text(hint, color = colors.inkSecondary, fontSize = 13.sp)
                    }
                }
            } else {
                DiagnosticsOverviewCard(report)
                DiagnosticsRuntimeCard(report)
                DiagnosticsEnginesCard(report.engines)
                DiagnosticsErrorsCard(report.recentErrors)
            }
        }
    }
}

@Composable
private fun DiagnosticsOverviewCard(report: HostDiagnosticsReport) {
    val colors = LocalMuseDeskColors.current
    val rt = report.runtime
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("节点概览", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                StatusPill(
                    text = if (rt.sqliteWritable) "SQLite 可写 · ${formatDiagnosticsBytes(rt.sqliteSizeBytes)}" else "SQLite 只读异常",
                    color = if (rt.sqliteWritable) colors.success else colors.danger
                )
            }
            MetaLine("节点版本", report.nodeVersion.ifBlank { "—" })
            MetaLine("系统平台", listOf(report.os, report.arch).filter { it.isNotBlank() }.joinToString(" / ").ifBlank { "—" })
            MetaLine("Go 运行时", report.goVersion.ifBlank { "—" })
            MetaLine("连续运行", formatDiagnosticsUptime(report.uptimeSec))
            if (report.serverHost.isNotBlank()) MetaLine("云端中继", report.serverHost)
            if (report.generatedAt.isNotBlank()) MetaLine("采集时间", report.generatedAt)
        }
    }
}

@Composable
private fun DiagnosticsRuntimeCard(report: HostDiagnosticsReport) {
    val colors = LocalMuseDeskColors.current
    val rt = report.runtime
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("运行指标", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                MetricBox("员工数", rt.agentCount.toString(), Modifier.weight(1f))
                MetricBox("会话数", rt.threadCount.toString(), Modifier.weight(1f))
                MetricBox("活跃子进程", rt.activeSessionCount.toString(), Modifier.weight(1f))
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                MetricBox("已回收空闲", rt.evictedIdleSessions.toString(), Modifier.weight(1f))
                MetricBox("活跃工作流", rt.activeWorkflowCount.toString(), Modifier.weight(1f))
                MetricBox("暂停接力点", rt.pausedRelayCheckpoints.toString(), Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun DiagnosticsEnginesCard(engines: List<DiagnosticEngineItem>) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val readyCnt = engines.count { it.ready }
            Text("AI 引擎健康（$readyCnt / ${engines.size} 就绪）", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            if (engines.isEmpty()) {
                Text("未检测到已配置 AI 引擎", color = colors.inkSecondary, fontSize = 12.sp)
            } else {
                engines.forEachIndexed { idx, eng ->
                    if (idx > 0) HairlineDivider()
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(eng.title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            val detail = buildList {
                                if (eng.kind.isNotBlank()) add(eng.kind)
                                if (eng.model.isNotBlank()) add(eng.model)
                                if (eng.version.isNotBlank()) add(eng.version)
                                if (eng.apiKeyStatus.isNotBlank()) add("Key:${eng.apiKeyStatus}")
                                if (eng.envKeyCount > 0) add("环境Key×${eng.envKeyCount}")
                            }.joinToString(" · ")
                            if (detail.isNotBlank()) Text(detail, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                        Spacer(Modifier.width(8.dp))
                        val (label, tint) = when {
                            eng.ready -> "就绪" to colors.success
                            eng.installed -> "已装未就绪" to colors.warn
                            else -> "未安装" to colors.danger
                        }
                        StatusPill(label, tint)
                    }
                }
            }
        }
    }
}

@Composable
private fun DiagnosticsErrorsCard(errors: List<DiagnosticErrorItem>) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("近期异常日志（${errors.size}）", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            if (errors.isEmpty()) {
                Text("近期无异常日志", color = colors.success, fontSize = 12.sp)
            } else {
                errors.forEachIndexed { idx, err ->
                    if (idx > 0) HairlineDivider()
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        val header = if (err.code.isNotBlank()) "${err.component} · ${err.code}" else err.component
                        Text(header, color = colors.warn, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        Text(err.message, color = colors.inkSecondary, fontSize = 11.sp, fontFamily = FontFamily.Monospace, maxLines = 4, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

@Composable
private fun MetaLine(label: String, value: String) {
    val colors = LocalMuseDeskColors.current
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = colors.inkSecondary, fontSize = 12.sp, modifier = Modifier.width(74.dp))
        Text(value, color = colors.inkPrimary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun MetricBox(label: String, value: String, modifier: Modifier = Modifier) {
    val colors = LocalMuseDeskColors.current
    Surface(shape = RoundedCornerShape(10.dp), color = colors.bgCanvas, modifier = modifier) {
        Column(modifier = Modifier.padding(vertical = 8.dp, horizontal = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(2.dp))
            Text(label, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun StatusPill(text: String, color: Color) {
    Surface(shape = RoundedCornerShape(999.dp), color = color.copy(alpha = 0.14f)) {
        Text(text, color = color, fontSize = 11.sp, fontWeight = FontWeight.Medium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
    }
}
