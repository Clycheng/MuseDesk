package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.HostMaintenanceHelper
import cc.musedesk.app.state.MaintenanceCategoryUi
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HostMaintenanceSheet(
    state: MuseDeskUiState,
    onDismiss: () -> Unit,
    onRefreshStatus: () -> Unit,
    onRunDryRun: () -> Unit,
    onRunClean: () -> Unit,
    onToggleAuto: (Boolean) -> Unit,
    onShowToast: (String) -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val maint = state.maintenanceState
    val report = maint.report
    val dryRun = maint.dryRunReport
    val isOnline = state.wsState == WsConnState.CONNECTED

    LaunchedEffect(state.activeHostId, state.wsState) {
        if (isOnline && !maint.isBusy) onRefreshStatus()
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgCanvas,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .navigationBarsPadding()
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("存储与自维护管家", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text(
                        text = state.activeHost?.name?.ifBlank { "宿主机" } ?: "宿主机",
                        color = colors.inkSecondary,
                        fontSize = 12.sp
                    )
                }
                Text(
                    text = if (maint.status == "loading") "刷新中…" else "刷新",
                    color = if (isOnline && !maint.isBusy) colors.accent else colors.inkTertiary,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.clickable(enabled = isOnline && !maint.isBusy) { onRefreshStatus() }
                )
            }

            if (report?.disk?.lowDiskAlert == true) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(colors.warn.copy(alpha = 0.14f))
                        .padding(12.dp)
                ) {
                    Text(
                        text = "磁盘空间偏低 · 余 ${HostMaintenanceHelper.formatStorageBytes(report.disk.freeBytes)} (${String.format(Locale.US, "%.1f%%", report.disk.freePercent)})",
                        color = colors.warn,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        text = "已触发双阈值低磁盘预警（<15% 且 <20 GB），建议先预览再一键安全释放。",
                        color = colors.inkSecondary,
                        fontSize = 12.sp
                    )
                }
            }

            if (maint.error.isNotBlank()) {
                Text(
                    text = maint.error,
                    color = colors.danger,
                    fontSize = 12.sp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.danger.copy(alpha = 0.10f))
                        .padding(10.dp)
                )
            }

            InsetGroupedCard {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text("MuseDesk 托管占用", color = colors.inkSecondary, fontSize = 12.sp)
                        Text(
                            text = report?.let { HostMaintenanceHelper.formatStorageBytes(it.managedBytes) } ?: "—",
                            color = colors.inkPrimary,
                            fontSize = 17.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text("分区可用空间", color = colors.inkSecondary, fontSize = 12.sp)
                        Text(
                            text = report?.disk?.let { "${HostMaintenanceHelper.formatStorageBytes(it.freeBytes)} (${String.format(Locale.US, "%.0f%%", it.freePercent)})" } ?: "—",
                            color = if (report?.disk?.lowDiskAlert == true) colors.warn else colors.inkPrimary,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
                HairlineDivider(startIndent = 14.dp)
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("低峰自动维护（零影响）", color = colors.inkPrimary, fontSize = 15.sp)
                        Text("自动轮转日志、压缩 WAL 与清理孤儿临时文件", color = colors.inkSecondary, fontSize = 12.sp)
                    }
                    Switch(
                        checked = report?.config?.autoEnabled ?: true,
                        enabled = isOnline && !maint.isBusy,
                        onCheckedChange = onToggleAuto,
                        colors = SwitchDefaults.colors(checkedTrackColor = colors.success)
                    )
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(
                    onClick = onRunDryRun,
                    enabled = isOnline && !maint.isBusy,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text(if (maint.status == "dry_running") "预览中…" else "预览可释放")
                }
                Button(
                    onClick = onRunClean,
                    enabled = isOnline && !maint.isBusy,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
                ) {
                    Text(if (maint.status == "cleaning") "释放中…" else "一键安全释放")
                }
            }

            val previewCats = dryRun?.categories ?: report?.categories.orEmpty()
            if (previewCats.isNotEmpty()) {
                InsetGroupedCard {
                    Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        val header = if (dryRun != null) {
                            "Dry-Run 预览 · 可释放 ${HostMaintenanceHelper.formatStorageBytes(dryRun.totalReclaimableBytes)}"
                        } else {
                            "分层巡检明细"
                        }
                        Text(header, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                        previewCats.forEach { cat -> MaintenanceCategoryRow(cat) }
                    }
                }
            }

            if (!report?.lastAuditSummary.isNullOrBlank()) {
                Text(
                    text = "最近审计：${report?.lastAuditSummary}",
                    color = colors.inkSecondary,
                    fontSize = 12.sp
                )
            }

            InsetGroupedCard {
                Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("离线终端自救命令", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                        Text(
                            text = "复制",
                            color = colors.accent,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.clickable {
                                clipboard.setText(AnnotatedString(HostMaintenanceHelper.OFFLINE_CLI_CMD))
                                onShowToast("已复制离线维护命令")
                            }
                        )
                    }
                    Text(
                        text = HostMaintenanceHelper.OFFLINE_CLI_CMD,
                        color = colors.inkSecondary,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace
                    )
                }
            }
        }
    }
}

@Composable
private fun MaintenanceCategoryRow(cat: MaintenanceCategoryUi) {
    val colors = LocalMuseDeskColors.current
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(modifier = Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${cat.layer} · ${cat.label}", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                if (cat.layer == "L4" || !cat.safeAuto) {
                    Spacer(Modifier.width(6.dp))
                    Text("默认不自动清理", color = colors.warn, fontSize = 11.sp)
                }
            }
            Text("命中 ${cat.itemCount} 项 · 跳过 ${cat.skippedCount} 项", color = colors.inkSecondary, fontSize = 11.sp)
        }
        val bytes = if (cat.reclaimableBytes > 0L) cat.reclaimableBytes else cat.freedBytes
        Text(
            text = HostMaintenanceHelper.formatStorageBytes(bytes),
            color = if (bytes > 0L) colors.accent else colors.inkSecondary,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium
        )
    }
}
