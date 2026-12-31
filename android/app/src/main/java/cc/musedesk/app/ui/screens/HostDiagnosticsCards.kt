package cc.musedesk.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.*
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun formatDiagnosticEngineDetail(eng: DiagnosticEngineItem): String = buildList {
    if (eng.kind.isNotBlank()) add(eng.kind)
    if (eng.model.isNotBlank()) add(eng.model)
    if (eng.version.isNotBlank()) add(eng.version)
    if (eng.apiKeyStatus.isNotBlank()) add("Key:${eng.apiKeyStatus}")
    if (eng.envKeyCount > 0) add("环境Key×${eng.envKeyCount}")
}.joinToString(" · ")

internal fun classifyDiagnosticEngineState(eng: DiagnosticEngineItem): String = when {
    eng.ready -> "就绪"
    eng.installed -> "已装未就绪"
    else -> "未安装"
}
internal fun formatDiagnosticErrorHeader(err: DiagnosticErrorItem): String =
    if (err.code.isNotBlank()) "${err.component} · ${err.code}" else err.component

@Composable
internal fun DiagnosticsOverviewCard(report: HostDiagnosticsReport) {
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
internal fun DiagnosticsRuntimeCard(report: HostDiagnosticsReport) {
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
internal fun DiagnosticsEnginesCard(engines: List<DiagnosticEngineItem>) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("AI 引擎健康（${engines.count { it.ready }} / ${engines.size} 就绪）", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            if (engines.isEmpty()) {
                Text("未检测到已配置 AI 引擎", color = colors.inkSecondary, fontSize = 12.sp)
            } else {
                engines.forEachIndexed { idx, eng ->
                    if (idx > 0) HairlineDivider()
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(eng.title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            val detail = formatDiagnosticEngineDetail(eng)
                            if (detail.isNotBlank()) Text(detail, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                        Spacer(Modifier.width(8.dp))
                        val tint = when { eng.ready -> colors.success; eng.installed -> colors.warn; else -> colors.danger }
                        StatusPill(classifyDiagnosticEngineState(eng), tint)
                    }
                }
            }
        }
    }
}

@Composable
internal fun DiagnosticsErrorsCard(errors: List<DiagnosticErrorItem>) {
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
                        Text(formatDiagnosticErrorHeader(err), color = colors.warn, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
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
