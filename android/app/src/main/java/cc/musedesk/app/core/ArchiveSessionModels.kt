package cc.musedesk.app.core

import org.json.JSONObject

val ARCHIVE_ENGINE_FILTERS: List<Pair<String, String>> = listOf(
    "all" to "全部", "claude" to "Claude", "codex" to "Codex", "antigravity" to "Antigravity"
)

val ARCHIVE_ADOPT_ENGINES: List<Pair<String, String>> = listOf(
    "claude" to "Claude", "codex" to "Codex", "antigravity" to "Antigravity"
)

data class ArchivedSessionItem(
    val id: String,
    val workspaceId: String = "",
    val workspaceName: String = "",
    val workspacePath: String = "",
    val sourceEngine: String = "",
    val title: String = "",
    val preview: String = "",
    val gitBranch: String = "",
    val messageCount: Int = 0,
    val lastActiveAt: Long = 0L,
    val adoptedThreadId: String = ""
)

data class ArchivePreviewMessage(
    val from: String,
    val engine: String = "",
    val text: String = "",
    val ts: Long = 0L
)

data class ArchiveStatsSummary(
    val workspaceCount: Int = 0,
    val sessionCount: Int = 0,
    val adoptedCount: Int = 0,
    val docCount: Int = 0
)

data class ArchiveSessionsState(
    val loaded: Boolean = false,
    val loading: Boolean = false,
    val scanning: Boolean = false,
    val listSeq: Int = 0,
    val engineFilter: String = "all",
    val query: String = "",
    val sessions: List<ArchivedSessionItem> = emptyList(),
    val stats: ArchiveStatsSummary = ArchiveStatsSummary(),
    val error: String = "",
    val activeSessionId: String = "",
    val previewLoading: Boolean = false,
    val previewError: String = "",
    val previewMessages: List<ArchivePreviewMessage> = emptyList(),
    val adoptingSessionId: String = "",
    val adoptError: String = "",
    val adoptSuccessNonce: Int = 0,
    val lastAdoptedThreadId: String = ""
) {
    val activeSession: ArchivedSessionItem?
        get() = activeSessionId.takeIf { it.isNotBlank() }?.let { sid -> sessions.firstOrNull { it.id == sid } }
}

data class ArchiveListPayload(val sessions: List<ArchivedSessionItem>, val stats: ArchiveStatsSummary)

data class ArchivePreviewPayload(val ok: Boolean, val sessionId: String, val messages: List<ArchivePreviewMessage>, val error: String)

data class ArchiveAdoptPayload(val ok: Boolean, val sessionId: String, val threadJson: JSONObject?, val agentJson: JSONObject?, val error: String)

fun parseArchiveListResult(body: JSONObject): ArchiveListPayload {
    val arr = body.optJSONArray("sessions")
    val sessions = buildList {
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val id = o.optString("id", "").trim()
                if (id.isEmpty()) continue
                add(
                    ArchivedSessionItem(
                        id = id,
                        workspaceId = o.optString("workspaceId", "").trim(),
                        workspaceName = o.optString("workspaceName", "").trim(),
                        workspacePath = o.optString("workspacePath", "").trim(),
                        sourceEngine = o.optString("sourceEngine", "").trim().lowercase(),
                        title = o.optString("title", "").trim().ifEmpty { "未命名历史会话" },
                        preview = o.optString("preview", "").trim(),
                        gitBranch = o.optString("gitBranch", "").trim(),
                        messageCount = o.optInt("messageCount", 0),
                        lastActiveAt = o.optLong("lastActiveAt", 0L),
                        adoptedThreadId = o.optString("adoptedThreadId", "").trim()
                    )
                )
            }
        }
    }
    val st = body.optJSONObject("stats")
    val stats = ArchiveStatsSummary(
        workspaceCount = st?.optInt("workspaceCount", 0) ?: 0,
        sessionCount = st?.optInt("sessionCount", sessions.size) ?: sessions.size,
        adoptedCount = st?.optInt("adoptedCount", sessions.count { it.adoptedThreadId.isNotBlank() }) ?: 0,
        docCount = st?.optInt("docCount", 0) ?: 0
    )
    return ArchiveListPayload(sessions = sessions, stats = stats)
}

fun parseArchivePreviewResult(body: JSONObject): ArchivePreviewPayload {
    val arr = body.optJSONArray("messages")
    val msgs = buildList {
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val text = o.optString("text", "").trim()
                if (text.isEmpty()) continue
                add(ArchivePreviewMessage(o.optString("from", "assistant").trim().lowercase(), o.optString("engine", "").trim().lowercase(), text, o.optLong("ts", 0L)))
            }
        }
    }
    return ArchivePreviewPayload(body.optBoolean("ok", false), body.optString("sessionId", "").trim(), msgs, body.optString("error", "").trim())
}

fun parseArchiveAdoptResult(body: JSONObject): ArchiveAdoptPayload = ArchiveAdoptPayload(
    ok = body.optBoolean("ok", false),
    sessionId = body.optString("sessionId", "").trim(),
    threadJson = body.optJSONObject("thread"),
    agentJson = body.optJSONObject("agent"),
    error = body.optString("error", "").trim()
)

fun archiveEngineLabel(engine: String): String = when (engine.trim().lowercase()) {
    "claude" -> "Claude"
    "codex" -> "Codex"
    "antigravity" -> "Antigravity"
    else -> engine.ifBlank { "CLI" }
}

fun formatArchiveEntryTrailing(state: ArchiveSessionsState): String =
    if (!state.loaded) "导入 ›" else "${state.stats.sessionCount} 条会话 ›"
