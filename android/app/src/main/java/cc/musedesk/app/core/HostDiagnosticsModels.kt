package cc.musedesk.app.core

import org.json.JSONObject
import java.util.Locale

data class DiagnosticEngineItem(
    val id: String,
    val displayName: String = "",
    val kind: String = "",
    val installed: Boolean = false,
    val ready: Boolean = false,
    val enabled: Boolean = false,
    val version: String = "",
    val model: String = "",
    val apiKeyStatus: String = "",
    val envKeyCount: Int = 0
) {
    val title: String get() = displayName.ifBlank { id }
}

data class DiagnosticRuntimeInfo(
    val agentCount: Int = 0,
    val threadCount: Int = 0,
    val activeSessionCount: Int = 0,
    val evictedIdleSessions: Long = 0L,
    val activeWorkflowCount: Int = 0,
    val pausedRelayCheckpoints: Int = 0,
    val sqliteSizeBytes: Long = 0L,
    val sqliteWritable: Boolean = false
)

data class DiagnosticErrorItem(
    val ts: Long = 0L,
    val component: String = "",
    val code: String = "",
    val message: String = ""
)

data class HostDiagnosticsReport(
    val schemaVersion: Int = 1,
    val generatedAt: String = "",
    val source: String = "",
    val nodeVersion: String = "",
    val os: String = "",
    val arch: String = "",
    val goVersion: String = "",
    val uptimeSec: Long = 0L,
    val serverHost: String = "",
    val engines: List<DiagnosticEngineItem> = emptyList(),
    val runtime: DiagnosticRuntimeInfo = DiagnosticRuntimeInfo(),
    val recentErrors: List<DiagnosticErrorItem> = emptyList(),
    val rawReportJson: String = ""
)

data class HostDiagnosticsState(
    val loaded: Boolean = false,
    val loading: Boolean = false,
    val activeRequestId: String = "",
    val report: HostDiagnosticsReport? = null,
    val error: String = ""
)

data class HostDiagnosticsSheetActions(
    val onRunDiagnostics: () -> Unit = {},
    val onCloseSheet: () -> Unit = {}
)

fun parseHostDiagnosticsReport(obj: JSONObject?): HostDiagnosticsReport? {
    if (obj == null) return null
    val enginesArr = obj.optJSONArray("engines")
    val engines = buildList {
        if (enginesArr != null) {
            for (i in 0 until enginesArr.length()) {
                val e = enginesArr.optJSONObject(i) ?: continue
                val id = e.optString("id", "").trim()
                if (id.isEmpty()) continue
                add(DiagnosticEngineItem(
                    id = id, displayName = e.optString("displayName", "").trim(),
                    kind = e.optString("kind", "").trim(), installed = e.optBoolean("installed", false),
                    ready = e.optBoolean("ready", false), enabled = e.optBoolean("enabled", false),
                    version = e.optString("version", "").trim(), model = e.optString("model", "").trim(),
                    apiKeyStatus = e.optString("apiKeyStatus", "").trim(), envKeyCount = e.optInt("envKeyCount", 0).coerceAtLeast(0)
                ))
            }
        }
    }
    val rtObj = obj.optJSONObject("runtime")
    val runtime = DiagnosticRuntimeInfo(
        agentCount = rtObj?.optInt("agentCount", 0)?.coerceAtLeast(0) ?: 0,
        threadCount = rtObj?.optInt("threadCount", 0)?.coerceAtLeast(0) ?: 0,
        activeSessionCount = rtObj?.optInt("activeSessionCount", 0)?.coerceAtLeast(0) ?: 0,
        evictedIdleSessions = rtObj?.optLong("evictedIdleSessions", 0L)?.coerceAtLeast(0L) ?: 0L,
        activeWorkflowCount = rtObj?.optInt("activeWorkflowCount", 0)?.coerceAtLeast(0) ?: 0,
        pausedRelayCheckpoints = rtObj?.optInt("pausedRelayCheckpoints", 0)?.coerceAtLeast(0) ?: 0,
        sqliteSizeBytes = rtObj?.optLong("sqliteSizeBytes", 0L)?.coerceAtLeast(0L) ?: 0L,
        sqliteWritable = rtObj?.optBoolean("sqliteWritable", false) ?: false
    )
    val errArr = obj.optJSONArray("recentErrors")
    val recentErrors = buildList {
        if (errArr != null) {
            for (i in 0 until errArr.length()) {
                val item = errArr.optJSONObject(i) ?: continue
                val msg = item.optString("message", "").trim()
                if (msg.isEmpty()) continue
                add(DiagnosticErrorItem(
                    ts = item.optLong("ts", 0L),
                    component = item.optString("component", "node").trim().ifEmpty { "node" },
                    code = item.optString("code", "").trim(),
                    message = msg
                ))
            }
        }
    }
    return HostDiagnosticsReport(
        schemaVersion = obj.optInt("schemaVersion", 1),
        generatedAt = obj.optString("generatedAt", "").trim(),
        source = obj.optString("source", "").trim(),
        nodeVersion = obj.optString("nodeVersion", "").trim(),
        os = obj.optString("os", "").trim(),
        arch = obj.optString("arch", "").trim(),
        goVersion = obj.optString("goVersion", "").trim(),
        uptimeSec = obj.optLong("uptimeSec", 0L).coerceAtLeast(0L),
        serverHost = obj.optString("serverHost", "").trim(),
        engines = engines,
        runtime = runtime,
        recentErrors = recentErrors,
        rawReportJson = runCatching { obj.toString(2) }.getOrElse { obj.toString() }
    )
}

fun formatDiagnosticsUptime(uptimeSec: Long): String {
    if (uptimeSec < 0L) return "—"
    val days = uptimeSec / 86_400L
    val hours = (uptimeSec % 86_400L) / 3_600L
    val mins = (uptimeSec % 3_600L) / 60L
    val secs = uptimeSec % 60L
    return when {
        days > 0L -> "${days} 天 ${hours} 小时"
        hours > 0L -> "${hours} 小时 ${mins} 分"
        mins > 0L -> "${mins} 分钟"
        else -> "${secs} 秒"
    }
}

fun formatDiagnosticsBytes(bytes: Long): String {
    if (bytes < 0L) return "—"
    return when {
        bytes >= 1_073_741_824L -> String.format(Locale.US, "%.2f GB", bytes / 1_073_741_824.0)
        bytes >= 1_048_576L -> String.format(Locale.US, "%.1f MB", bytes / 1_048_576.0)
        bytes >= 1_024L -> String.format(Locale.US, "%.1f KB", bytes / 1_024.0)
        else -> "$bytes B"
    }
}

fun formatDiagnosticsEntryTrailing(state: HostDiagnosticsState): String {
    if (state.loading) return "体检中…"
    val rep = state.report ?: return "体检 ›"
    val readyCnt = rep.engines.count { it.ready }
    val errCnt = rep.recentErrors.size
    return if (errCnt > 0) "$readyCnt/${rep.engines.size} 就绪 · $errCnt 异常 ›" else "$readyCnt/${rep.engines.size} 引擎就绪 ›"
}
