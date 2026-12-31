package cc.musedesk.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.SyncVaultState
import cc.musedesk.app.core.VaultStatsItem
import cc.musedesk.app.core.formatSyncBytes
import cc.musedesk.app.core.formatSyncTimestamp
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun resolveSyncVaultStatusBadge(sv: SyncVaultState): String = when {
    sv.inSync -> "已同步"
    sv.cloud.exists -> "云端有备份"
    else -> "尚未备份"
}

internal fun formatSyncVaultCloudMeta(sv: SyncVaultState): String = buildList {
    if (sv.cloud.sourceHost.isNotBlank()) add("来自 ${sv.cloud.sourceHost}")
    add(formatSyncBytes(sv.cloud.sizeBytes))
    add(formatSyncTimestamp(sv.cloud.updatedAt))
}.joinToString(" · ")

internal fun canRunCloudVaultAction(isOnline: Boolean, isBusy: Boolean, cloudExists: Boolean): Boolean =
    isOnline && !isBusy && cloudExists

@Composable
internal fun SyncVaultComparisonCard(sv: SyncVaultState) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("本机 vs 云端保险箱", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                val badge = resolveSyncVaultStatusBadge(sv)
                val tint = when {
                    sv.inSync -> colors.success
                    sv.cloud.exists -> colors.accent
                    else -> colors.warn
                }
                Surface(shape = RoundedCornerShape(999.dp), color = tint.copy(alpha = 0.14f)) {
                    Text(badge, color = tint, fontSize = 11.sp, fontWeight = FontWeight.Medium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
                }
            }
            SyncStatsRow("本机 (${sv.hostName.ifBlank { "宿主机" }})", sv.local)
            HairlineDivider()
            if (sv.cloud.exists) {
                SyncStatsRow("云端密文（${formatSyncVaultCloudMeta(sv)}）", sv.cloud.stats)
            } else {
                Text(sv.cloud.error.ifBlank { "云端暂无加密备份，输入口令后可一键加密上传" }, color = colors.inkSecondary, fontSize = 12.sp)
            }
            if (sv.lastPushAt > 0L || sv.lastPullAt > 0L) {
                Text("最近推送：${formatSyncTimestamp(sv.lastPushAt)}  ·  最近拉取：${formatSyncTimestamp(sv.lastPullAt)}", color = colors.inkTertiary, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun SyncStatsRow(title: String, stats: VaultStatsItem) {
    val colors = LocalMuseDeskColors.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, color = colors.inkPrimary, fontSize = 12.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text("员工 ${stats.agents} · 会话 ${stats.threads} · 消息 ${stats.messages} · 文档 ${stats.docs} · 记忆 ${stats.memoryItems}", color = colors.inkSecondary, fontSize = 11.sp)
    }
}

@Composable
internal fun SyncVaultConfirmDialogs(
    confirmPull: Boolean,
    confirmDelete: Boolean,
    onDismissPull: () -> Unit,
    onConfirmPull: () -> Unit,
    onDismissDelete: () -> Unit,
    onConfirmDelete: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    if (confirmPull) {
        AlertDialog(
            onDismissRequest = onDismissPull,
            title = { Text("确认从云端拉取并恢复？") },
            text = { Text("宿主机将使用同步口令解密云端密文，并将员工、会话、消息、文档与记忆合并写回宿主机本地库。") },
            confirmButton = {
                TextButton(onClick = onConfirmPull) { Text("确认拉取恢复", color = colors.accent) }
            },
            dismissButton = { TextButton(onClick = onDismissPull) { Text("取消") } }
        )
    }
    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = onDismissDelete,
            title = { Text("确认彻底删除云端密文？") },
            text = { Text("将立即清除云端存储的加密保险箱密文（不可恢复），宿主机本地数据不受任何影响。") },
            confirmButton = {
                TextButton(onClick = onConfirmDelete) { Text("确认删除", color = colors.danger) }
            },
            dismissButton = { TextButton(onClick = onDismissDelete) { Text("取消") } }
        )
    }
}
