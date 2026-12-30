package cc.musedesk.app.state

import org.json.JSONObject
import java.util.Locale

data class MaintenanceConfigUi(
    val autoEnabled: Boolean = true,
    val intervalHours: Int = 24,
    val optInDevCaches: Boolean = false
)

data class DiskPartitionUi(
    val path: String = "",
    val totalBytes: Long = 0L,
    val freeBytes: Long = 0L,
    val freePercent: Double = 0.0,
    val lowDiskAlert: Boolean = false
)

data class MaintenanceCategoryUi(
    val layer: String,
    val id: String,
    val label: String,
    val safeAuto: Boolean,
    val itemCount: Int,
    val reclaimableBytes: Long,
    val freedBytes: Long,
    val skippedCount: Int
)

data class MaintenanceReportUi(
    val mode: String = "status",
    val generatedAt: Long = 0L,
    val managedBytes: Long = 0L,
    val totalReclaimableBytes: Long = 0L,
    val totalFreedBytes: Long = 0L,
    val disk: DiskPartitionUi = DiskPartitionUi(),
    val config: MaintenanceConfigUi = MaintenanceConfigUi(),
    val categories: List<MaintenanceCategoryUi> = emptyList(),
    val lastRunAt: Long = 0L,
    val lastAuditSummary: String = ""
)

data class HostMaintenanceUiState(
    val status: String = "idle",
    val report: MaintenanceReportUi? = null,
    val dryRunReport: MaintenanceReportUi? = null,
    val error: String = "",
    val lastRunFreedBytes: Long? = null
) {
    val isBusy: Boolean get() = status == "loading" || status == "dry_running" || status == "cleaning" || status == "updating"
    val hasLowDiskAlert: Boolean get() = report?.disk?.lowDiskAlert == true
}

object HostMaintenanceHelper {

    const val OFFLINE_CLI_CMD = "musedesk-node maintenance dry-run --json && musedesk-node maintenance clean --json"

    private val ENVELOPE_TYPES = setOf(
        "maintenance.state",
        "maintenance.dry_run.result",
        "maintenance.run.result",
        "maintenance.config.result"
    )

    fun isMaintenanceEnvelope(type: String): Boolean = ENVELOPE_TYPES.contains(type)

    fun parseConfig(obj: JSONObject?): MaintenanceConfigUi {
        if (obj == null) return MaintenanceConfigUi()
        return MaintenanceConfigUi(
            autoEnabled = obj.optBoolean("autoEnabled", true),
            intervalHours = obj.optInt("intervalHours", 24),
            optInDevCaches = obj.optBoolean("optInDevCaches", false)
        )
    }

    fun parseReport(obj: JSONObject?): MaintenanceReportUi? {
        if (obj == null) return null
        val diskObj = obj.optJSONObject("disk")
        val disk = DiskPartitionUi(
            path = diskObj?.optString("path", "").orEmpty(),
            totalBytes = diskObj?.optLong("totalBytes", 0L) ?: 0L,
            freeBytes = diskObj?.optLong("freeBytes", 0L) ?: 0L,
            freePercent = diskObj?.optDouble("freePercent", 0.0) ?: 0.0,
            lowDiskAlert = diskObj?.optBoolean("lowDiskAlert", false) ?: false
        )
        val catsArr = obj.optJSONArray("categories")
        val cats = buildList {
            if (catsArr != null) {
                for (i in 0 until catsArr.length()) {
                    val c = catsArr.optJSONObject(i) ?: continue
                    add(
                        MaintenanceCategoryUi(
                            layer = c.optString("layer", ""),
                            id = c.optString("id", ""),
                            label = c.optString("label", ""),
                            safeAuto = c.optBoolean("safeAuto", false),
                            itemCount = c.optInt("itemCount", 0),
                            reclaimableBytes = c.optLong("reclaimableBytes", 0L),
                            freedBytes = c.optLong("freedBytes", 0L),
                            skippedCount = c.optInt("skippedCount", 0)
                        )
                    )
                }
            }
        }
        return MaintenanceReportUi(
            mode = obj.optString("mode", "status"),
            generatedAt = obj.optLong("generatedAt", 0L),
            managedBytes = obj.optLong("managedBytes", 0L),
            totalReclaimableBytes = obj.optLong("totalReclaimableBytes", 0L),
            totalFreedBytes = obj.optLong("totalFreedBytes", 0L),
            disk = disk,
            config = parseConfig(obj.optJSONObject("config")),
            categories = cats,
            lastRunAt = obj.optLong("lastRunAt", 0L),
            lastAuditSummary = obj.optString("lastAuditSummary", "").trim()
        )
    }

    fun reduceMaintenanceEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val prev = state.maintenanceState
        if (body.has("ok") && !body.optBoolean("ok", true)) {
            val err = body.optString("error", "").trim().ifBlank { "自维护操作失败，请稍后重试" }
            return EnvelopeReduction(state.copy(maintenanceState = prev.copy(status = "error", error = err)))
        }
        val incomingReport = parseReport(body.optJSONObject("report"))
        val incomingCfg = body.optJSONObject("config")?.let { parseConfig(it) }
        val mergedReport = when {
            incomingReport != null && incomingCfg != null -> incomingReport.copy(config = incomingCfg)
            incomingReport != null -> incomingReport
            prev.report != null && incomingCfg != null -> prev.report.copy(config = incomingCfg)
            else -> prev.report
        }
        return when (type) {
            "maintenance.dry_run.result" -> EnvelopeReduction(
                state.copy(
                    maintenanceState = prev.copy(
                        status = "ready",
                        report = mergedReport,
                        dryRunReport = incomingReport ?: prev.dryRunReport,
                        error = ""
                    )
                )
            )
            "maintenance.run.result" -> {
                val freed = incomingReport?.totalFreedBytes ?: 0L
                val toast = if (freed > 0L) "已安全释放 ${formatStorageBytes(freed)}" else "安全巡检完成，暂无可释放冗余"
                EnvelopeReduction(
                    state.copy(
                        maintenanceState = prev.copy(
                            status = "ready",
                            report = mergedReport,
                            dryRunReport = null,
                            lastRunFreedBytes = freed,
                            error = ""
                        ),
                        toastMessage = toast
                    )
                )
            }
            else -> EnvelopeReduction(
                state.copy(
                    maintenanceState = prev.copy(status = "ready", report = mergedReport, error = "")
                )
            )
        }
    }

    fun applyTimeout(state: MuseDeskUiState, expectedStatus: String): MuseDeskUiState {
        val cur = state.maintenanceState
        if (cur.status != expectedStatus) return state
        return state.copy(
            maintenanceState = cur.copy(
                status = "error",
                error = "自维护请求超时，请确认宿主机在线且已升级至 v0.6.45+"
            )
        )
    }

    fun clearPendingOnDisconnect(state: MuseDeskUiState): HostMaintenanceUiState {
        val cur = state.maintenanceState
        if (!cur.isBusy) return cur
        return cur.copy(status = "error", error = "主机连接已断开，请重连后重试")
    }

    fun formatEntryTrailing(report: MaintenanceReportUi?): String = when {
        report?.disk?.lowDiskAlert == true -> "磁盘偏低 · 余 ${formatStorageBytes(report.disk.freeBytes)} ›"
        report != null -> "${formatStorageBytes(report.managedBytes)} ›"
        else -> "查看 ›"
    }

    fun formatStorageBytes(bytes: Long): String {
        val safe = bytes.coerceAtLeast(0L)
        if (safe < 1024L) return "$safe B"
        val kb = safe / 1024.0
        if (kb < 1024.0) return String.format(Locale.US, "%.1f KB", kb)
        val mb = kb / 1024.0
        if (mb < 1024.0) return String.format(Locale.US, "%.1f MB", mb)
        return String.format(Locale.US, "%.2f GB", mb / 1024.0)
    }
}
