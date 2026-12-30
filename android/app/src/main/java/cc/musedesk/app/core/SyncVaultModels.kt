package cc.musedesk.app.core

import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class VaultStatsItem(
    val agents: Int = 0,
    val threads: Int = 0,
    val messages: Int = 0,
    val docs: Int = 0,
    val schedules: Int = 0,
    val memoryItems: Int = 0
)

data class CloudVaultMetaItem(
    val exists: Boolean = false,
    val sha256: String = "",
    val sourceHost: String = "",
    val sizeBytes: Long = 0L,
    val updatedAt: Long = 0L,
    val stats: VaultStatsItem = VaultStatsItem(),
    val error: String = ""
)

data class SyncImportReportItem(
    val agentsMerged: Int = 0,
    val threadsMerged: Int = 0,
    val messagesAdded: Int = 0,
    val docsMerged: Int = 0,
    val schedulesMerged: Int = 0,
    val memoryItemsMerged: Int = 0,
    val workspacesRemapped: Int = 0
)

data class SyncVaultState(
    val loaded: Boolean = false,
    val loading: Boolean = false,
    val busyAction: String = "",
    val hostName: String = "",
    val hasPassphrase: Boolean = false,
    val autoSync: Boolean = false,
    val lastPushAt: Long = 0L,
    val lastPullAt: Long = 0L,
    val inSync: Boolean = false,
    val local: VaultStatsItem = VaultStatsItem(),
    val cloud: CloudVaultMetaItem = CloudVaultMetaItem(),
    val notice: String = "",
    val error: String = "",
    val passphraseClearNonce: Int = 0
) {
    val isBusy: Boolean get() = loading || busyAction.isNotEmpty()
}

data class SyncVaultSheetActions(
    val onRefresh: () -> Unit = {},
    val onPush: (passphrase: String, savePassphrase: Boolean) -> Unit = { _, _ -> },
    val onPull: (passphrase: String, savePassphrase: Boolean) -> Unit = { _, _ -> },
    val onSetAuto: (autoSync: Boolean, passphrase: String) -> Unit = { _, _ -> },
    val onDeleteCloud: () -> Unit = {},
    val onCloseSheet: () -> Unit = {}
)

fun parseVaultStats(obj: JSONObject?): VaultStatsItem {
    if (obj == null) return VaultStatsItem()
    return VaultStatsItem(
        agents = obj.optInt("agents", 0).coerceAtLeast(0),
        threads = obj.optInt("threads", 0).coerceAtLeast(0),
        messages = obj.optInt("messages", 0).coerceAtLeast(0),
        docs = obj.optInt("docs", 0).coerceAtLeast(0),
        schedules = obj.optInt("schedules", 0).coerceAtLeast(0),
        memoryItems = obj.optInt("memoryItems", 0).coerceAtLeast(0)
    )
}

fun parseCloudVaultMeta(obj: JSONObject?): CloudVaultMetaItem {
    if (obj == null) return CloudVaultMetaItem()
    return CloudVaultMetaItem(
        exists = obj.optBoolean("exists", false),
        sha256 = obj.optString("sha256", "").trim(),
        sourceHost = obj.optString("sourceHost", "").trim(),
        sizeBytes = obj.optLong("sizeBytes", 0L).coerceAtLeast(0L),
        updatedAt = obj.optLong("updatedAt", 0L).coerceAtLeast(0L),
        stats = parseVaultStats(obj.optJSONObject("stats")),
        error = obj.optString("error", "").trim()
    )
}

fun parseSyncImportReport(obj: JSONObject?): SyncImportReportItem {
    if (obj == null) return SyncImportReportItem()
    return SyncImportReportItem(
        agentsMerged = obj.optInt("agentsMerged", 0).coerceAtLeast(0),
        threadsMerged = obj.optInt("threadsMerged", 0).coerceAtLeast(0),
        messagesAdded = obj.optInt("messagesAdded", 0).coerceAtLeast(0),
        docsMerged = obj.optInt("docsMerged", 0).coerceAtLeast(0),
        schedulesMerged = obj.optInt("schedulesMerged", 0).coerceAtLeast(0),
        memoryItemsMerged = obj.optInt("memoryItemsMerged", 0).coerceAtLeast(0),
        workspacesRemapped = obj.optInt("workspacesRemapped", 0).coerceAtLeast(0)
    )
}

fun formatSyncBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 KB"
    if (bytes < 1_048_576L) {
        val kb = ((bytes + 512L) / 1_024L).coerceAtLeast(1L)
        return "$kb KB"
    }
    return String.format(Locale.US, "%.2f MB", bytes / 1_048_576.0)
}

fun formatSyncTimestamp(rawTs: Long): String {
    if (rawTs <= 0L) return "—"
    val ms = if (rawTs < 1_000_000_000_000L) rawTs * 1_000L else rawTs
    return runCatching { SimpleDateFormat("M/d HH:mm", Locale.US).format(Date(ms)) }.getOrElse { "—" }
}

fun formatSyncEntryTrailing(state: SyncVaultState): String = when {
    state.isBusy -> "同步中…"
    !state.loaded -> "配置 ›"
    state.inSync -> if (state.autoSync) "已同步 · 自动 ›" else "已同步 ›"
    state.cloud.exists -> "待同步 ›"
    else -> "待备份 ›"
}
