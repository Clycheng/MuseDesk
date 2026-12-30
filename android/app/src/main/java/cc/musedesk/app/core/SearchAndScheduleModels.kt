package cc.musedesk.app.core

import org.json.JSONObject

data class WorkspaceSearchMessageHit(
    val messageId: String, val dbId: Long = 0L, val threadId: String, val threadName: String,
    val threadType: String = "dm", val sender: String = "", val snippet: String = "", val ts: Long = 0L
)

data class WorkspaceSearchDocHit(
    val id: String, val title: String, val summary: String = "", val sourceEngine: String = "", val updatedAt: Long = 0L
)

data class WorkspaceSearchState(
    val query: String = "", val activeRequestId: String = "", val workspaceId: String = "",
    val loading: Boolean = false, val error: String = "",
    val messages: List<WorkspaceSearchMessageHit> = emptyList(), val docs: List<WorkspaceSearchDocHit> = emptyList()
)

data class ScheduleItem(
    val id: String, val name: String, val threadId: String, val prompt: String = "", val kind: String = "cron",
    val cronExpr: String = "", val runAtMs: Long = 0L, val nextRunMs: Long = 0L, val lastRunMs: Long = 0L,
    val lastStatus: String = "", val lastSummary: String = "", val runCount: Int = 0, val enabled: Boolean = true,
    val workspaceId: String = "", val fallbackEngine: Boolean = true, val notifyChannels: Boolean = true,
    val probeType: String = "", val probeConfigJson: String = ""
)

data class ParsedWorkspaceSearchResult(
    val ok: Boolean, val requestId: String, val workspaceId: String, val query: String, val error: String,
    val messages: List<WorkspaceSearchMessageHit>, val docs: List<WorkspaceSearchDocHit>
)

private val DETAILS_MARKER_STRIP_RE = Regex("<!--\\s*MUSEDESK_DETAILS\\s*-->", RegexOption.IGNORE_CASE)
private val MULTI_SPACE_RE = Regex("\\s+")

fun parseWorkspaceSearchResult(body: JSONObject): ParsedWorkspaceSearchResult {
    val msgArr = body.optJSONArray("messages")
    val messages = ArrayList<WorkspaceSearchMessageHit>(msgArr?.length() ?: 0)
    for (i in 0 until (msgArr?.length() ?: 0)) {
        val m = msgArr?.optJSONObject(i) ?: continue
        val tid = m.optString("threadId", "").trim(); if (tid.isEmpty()) continue
        messages.add(
            WorkspaceSearchMessageHit(
                messageId = m.optString("messageId", "").trim(), dbId = m.optLong("dbId", 0L), threadId = tid,
                threadName = m.optString("threadName", tid).trim().ifEmpty { tid },
                threadType = if (m.optString("threadType", "") == "group") "group" else "dm",
                sender = m.optString("sender", "").trim(), snippet = m.optString("snippet", "").trim(), ts = m.optLong("ts", 0L)
            )
        )
    }
    val docArr = body.optJSONArray("docs")
    val docs = ArrayList<WorkspaceSearchDocHit>(docArr?.length() ?: 0)
    for (i in 0 until (docArr?.length() ?: 0)) {
        val d = docArr?.optJSONObject(i) ?: continue
        val id = d.optString("id", "").trim(); if (id.isEmpty()) continue
        docs.add(
            WorkspaceSearchDocHit(
                id = id, title = d.optString("title", id).trim().ifEmpty { id }, summary = d.optString("summary", "").trim(),
                sourceEngine = d.optString("sourceEngine", "").trim(), updatedAt = d.optLong("updatedAt", 0L)
            )
        )
    }
    return ParsedWorkspaceSearchResult(
        ok = body.optBoolean("ok", true), requestId = body.optString("requestId", "").trim(),
        workspaceId = body.optString("workspaceId", "").trim(), query = body.optString("query", "").trim(),
        error = body.optString("error", "").trim(), messages = messages, docs = docs
    )
}

fun parseSchedulesState(body: JSONObject): List<ScheduleItem> {
    val arr = body.optJSONArray("schedules") ?: return emptyList()
    val out = ArrayList<ScheduleItem>(arr.length())
    for (i in 0 until arr.length()) {
        val s = arr.optJSONObject(i) ?: continue
        val id = s.optString("id", "").trim(); if (id.isEmpty()) continue
        out.add(
            ScheduleItem(
                id = id, name = s.optString("name", id).trim().ifEmpty { id }, threadId = s.optString("threadId", "").trim(),
                prompt = s.optString("prompt", "").trim(), kind = if (s.optString("kind", "") == "once") "once" else "cron",
                cronExpr = s.optString("cronExpr", "").trim(), runAtMs = s.optLong("runAtMs", 0L), nextRunMs = s.optLong("nextRunMs", 0L),
                lastRunMs = s.optLong("lastRunMs", 0L), lastStatus = s.optString("lastStatus", "").trim(),
                lastSummary = s.optString("lastSummary", "").trim(), runCount = s.optInt("runCount", 0),
                enabled = s.optBoolean("enabled", true), workspaceId = s.optString("workspaceId", "").trim(),
                fallbackEngine = s.optBoolean("fallbackEngine", true), notifyChannels = s.optBoolean("notifyChannels", true),
                probeType = s.optString("probeType", "").trim(), probeConfigJson = s.optString("probeConfigJson", "").trim()
            )
        )
    }
    return out
}

fun parseScheduleActionResult(body: JSONObject): Pair<Boolean, String> =
    body.optBoolean("ok", false) to body.optString("error", body.optString("message", "")).trim()

fun searchMemberLocalMessages(
    threads: List<ThreadSummary>,
    selectedWorkspaceId: String,
    query: String,
    limit: Int = 15
): List<WorkspaceSearchMessageHit> {
    val cleanQuery = query.trim().ifEmpty { return emptyList() }
    val qLower = cleanQuery.lowercase()
    val rawWs = selectedWorkspaceId.trim()
    val targetWs = when {
        rawWs.isEmpty() || rawWs == "all" -> "all"
        rawWs.equals("ws_shared", ignoreCase = true) -> ProtocolParser.GENERAL_WORKSPACE_ID
        else -> rawWs
    }
    val hits = mutableListOf<WorkspaceSearchMessageHit>()
    for (t in threads) {
        val threadWs = t.workspaceId.trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID }
        if (targetWs != "all" && threadWs != targetWs) continue
        for (m in t.messages) {
            if (m.from.equals("system", ignoreCase = true) || m.text.isBlank()) continue
            val split = MessageDetailsParser.split(m.text, streaming = false)
            val combined = listOf(split.summary, split.details).filter { it.isNotBlank() }.joinToString(" ")
            val stripped = MULTI_SPACE_RE.replace(DETAILS_MARKER_STRIP_RE.replace(combined, " "), " ").trim()
            if (stripped.isEmpty() || !stripped.lowercase().contains(qLower)) continue
            hits.add(
                WorkspaceSearchMessageHit(
                    messageId = m.id, dbId = m.dbId, threadId = t.id, threadName = t.name,
                    threadType = if (t.type == "group") "group" else "dm",
                    sender = m.senderName.ifBlank { m.from }, snippet = extractCenteredSnippet(stripped, cleanQuery, 140), ts = m.ts
                )
            )
        }
    }
    return hits.sortedWith(compareByDescending<WorkspaceSearchMessageHit> { it.ts }.thenByDescending { it.dbId }).take(limit.coerceAtLeast(1))
}

fun formatScheduleCountdown(nextRunMs: Long, nowMs: Long, enabled: Boolean = true): String {
    if (!enabled || nextRunMs <= 0L) return "已暂停"
    val diffMs = nextRunMs - nowMs
    if (diffMs <= 0L) return "即将触发"
    if (diffMs < 60_000L) return "1 分钟内"
    val mins = diffMs / 60_000L
    if (mins < 60L) return "$mins 分钟后"
    val hours = mins / 60L
    return if (hours < 24L) "$hours 小时后" else "${hours / 24L} 天后"
}

private fun extractCenteredSnippet(clean: String, query: String, maxLen: Int): String {
    if (clean.length <= maxLen) return clean
    val idx = clean.lowercase().indexOf(query.lowercase())
    if (idx < 0) return clean.take((maxLen - 1).coerceAtLeast(1)) + "…"
    val start = (idx - ((maxLen - query.length).coerceAtLeast(0)) / 2).coerceIn(0, (clean.length - maxLen).coerceAtLeast(0))
    val prefix = if (start > 0) "…" else ""
    val budget = (maxLen - prefix.length).coerceAtLeast(1)
    val end = (start + budget).coerceAtMost(clean.length)
    val hasSuffix = end < clean.length
    val bodyEnd = if (hasSuffix && end - start >= budget) (end - 1).coerceAtLeast(start) else end
    return prefix + clean.substring(start, bodyEnd) + if (hasSuffix) "…" else ""
}
