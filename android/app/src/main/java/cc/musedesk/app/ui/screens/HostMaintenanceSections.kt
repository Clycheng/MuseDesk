package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.state.DiskPartitionUi
import cc.musedesk.app.state.HostMaintenanceHelper
import cc.musedesk.app.state.MaintenanceCategoryUi
import cc.musedesk.app.state.MaintenanceReportUi
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import java.util.Locale

internal fun isCategoryExcludedFromAutoClean(cat: MaintenanceCategoryUi): Boolean =
    cat.layer == "L4" || !cat.safeAuto

internal fun resolveCategoryDisplayBytes(cat: MaintenanceCategoryUi): Long =
    if (cat.reclaimableBytes > 0L) cat.reclaimableBytes else cat.freedBytes

internal fun canTriggerMaintenanceAction(isOnline: Boolean, isBusy: Boolean): Boolean =
    isOnline && !isBusy

@Composable
internal fun LowDiskAlertBanner(disk: DiskPartitionUi) {
    val colors = LocalMuseDeskColors.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.warn.copy(alpha = 0.14f))
            .padding(12.dp)
    ) {
        Text(
            text = "磁盘空间偏低 · 余 ${HostMaintenanceHelper.formatStorageBytes(disk.freeBytes)} (${String.format(Locale.US, "%.1f%%", disk.freePercent)})",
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

@Composable
internal fun MaintenanceCategoriesCard(
    categories: List<MaintenanceCategoryUi>,
    dryRun: MaintenanceReportUi?
) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val header = if (dryRun != null) {
                "Dry-Run 预览 · 可释放 ${HostMaintenanceHelper.formatStorageBytes(dryRun.totalReclaimableBytes)}"
            } else {
                "分层巡检明细"
            }
            Text(header, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            categories.forEach { cat -> MaintenanceCategoryRow(cat) }
        }
    }
}

@Composable
internal fun OfflineRescueCmdCard(onCopy: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "离线终端自救命令",
                    color = colors.inkPrimary,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    text = "复制",
                    color = colors.accent,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.clickable(onClick = onCopy)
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

@Composable
private fun MaintenanceCategoryRow(cat: MaintenanceCategoryUi) {
    val colors = LocalMuseDeskColors.current
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(modifier = Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${cat.layer} · ${cat.label}", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                if (isCategoryExcludedFromAutoClean(cat)) {
                    Spacer(Modifier.width(6.dp))
                    Text("默认不自动清理", color = colors.warn, fontSize = 11.sp)
                }
            }
            Text("命中 ${cat.itemCount} 项 · 跳过 ${cat.skippedCount} 项", color = colors.inkSecondary, fontSize = 11.sp)
        }
        val bytes = resolveCategoryDisplayBytes(cat)
        Text(
            text = HostMaintenanceHelper.formatStorageBytes(bytes),
            color = if (bytes > 0L) colors.accent else colors.inkSecondary,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium
        )
    }
}
