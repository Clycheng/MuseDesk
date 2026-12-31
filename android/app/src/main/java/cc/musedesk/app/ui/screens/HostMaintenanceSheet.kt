package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.HostMaintenanceHelper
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
    val canAct = canTriggerMaintenanceAction(isOnline, maint.isBusy)

    LaunchedEffect(state.activeHostId, state.wsState) {
        if (canAct) onRefreshStatus()
    }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.bgCanvas, dragHandle = { SheetHandleBar() }) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).navigationBarsPadding().padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("存储与自维护管家", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text(state.activeHost?.name?.ifBlank { "宿主机" } ?: "宿主机", color = colors.inkSecondary, fontSize = 12.sp)
                }
                Text(
                    text = if (maint.status == "loading") "刷新中…" else "刷新",
                    color = if (canAct) colors.accent else colors.inkTertiary,
                    fontSize = 14.sp, fontWeight = FontWeight.Medium,
                    modifier = Modifier.clickable(enabled = canAct) { onRefreshStatus() }
                )
            }

            if (report?.disk?.lowDiskAlert == true) LowDiskAlertBanner(report.disk)

            if (maint.error.isNotBlank()) {
                Text(
                    text = maint.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.10f)).padding(10.dp)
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
                            text = report?.disk?.let {
                                "${HostMaintenanceHelper.formatStorageBytes(it.freeBytes)} (${String.format(Locale.US, "%.0f%%", it.freePercent)})"
                            } ?: "—",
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
                        enabled = canAct,
                        onCheckedChange = onToggleAuto,
                        colors = SwitchDefaults.colors(checkedTrackColor = colors.success)
                    )
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(
                    onClick = onRunDryRun,
                    enabled = canAct,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text(if (maint.status == "dry_running") "预览中…" else "预览可释放")
                }
                Button(
                    onClick = onRunClean,
                    enabled = canAct,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
                ) {
                    Text(if (maint.status == "cleaning") "释放中…" else "一键安全释放")
                }
            }

            val previewCats = dryRun?.categories ?: report?.categories.orEmpty()
            if (previewCats.isNotEmpty()) {
                MaintenanceCategoriesCard(categories = previewCats, dryRun = dryRun)
            }

            if (!report?.lastAuditSummary.isNullOrBlank()) {
                Text(text = "最近审计：${report?.lastAuditSummary}", color = colors.inkSecondary, fontSize = 12.sp)
            }

            OfflineRescueCmdCard {
                clipboard.setText(AnnotatedString(HostMaintenanceHelper.OFFLINE_CLI_CMD))
                onShowToast("已复制离线维护命令")
            }
        }
    }
}
