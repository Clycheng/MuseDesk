package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject

const val EVAL_MAX_TOPIC_CHARS = 300
const val EVAL_MAX_PREFERRED_AGENTS = 4

data class EvalParticipantItem(
    val participantId: String, val agentId: String = "", val roleName: String,
    val lens: String = "", val isTemporary: Boolean = false
)

data class EvalOpinionItem(
    val id: String, val evalRunId: String, val workspaceId: String, val round: Int,
    val participantId: String, val roleName: String, val lens: String = "",
    val stance: String = "conditional", val content: String = "", val createdAt: Long = 0L
)

data class EvalRunItem(
    val id: String, val workspaceId: String, val threadId: String = "", val topic: String,
    val status: String = "running", val roundCount: Int = 1,
    val participants: List<EvalParticipantItem> = emptyList(),
    val opinions: List<EvalOpinionItem> = emptyList(),
    val summary: String = "", val createdAt: Long = 0L, val updatedAt: Long = 0L
)

data class EvalCenterUiState(
    val sheetOpen: Boolean = false, val workspaceId: String = "",
    val loading: Boolean = false, val starting: Boolean = false, val detailLoading: Boolean = false,
    val selectedRunId: String = "", val runs: List<EvalRunItem> = emptyList(),
    val selectedRun: EvalRunItem? = null, val error: String = "", val lastStartedSeq: Long = 0L
)

fun normalizeEvalStatus(raw: String): String = when (raw.trim().lowercase()) {
    "completed" -> "completed"
    "timed_out" -> "timed_out"
    "failed" -> "failed"
    else -> "running"
}

fun formatEvalStatusLabel(status: String): String = when (normalizeEvalStatus(status)) {
    "completed" -> "已完成"
    "timed_out" -> "已超时"
    "failed" -> "失败"
    else -> "进行中"
}

fun normalizeEvalStance(raw: String): String = when (raw.trim().lowercase()) {
    "approve" -> "approve"
    "reject" -> "reject"
    "timeout" -> "timeout"
    else -> "conditional"
}

fun formatEvalStanceLabel(stance: String): String = when (normalizeEvalStance(stance)) {
    "approve" -> "通过"
    "reject" -> "驳回"
    "timeout" -> "超时"
    else -> "有条件"
}

fun parseEvalParticipantList(arr: JSONArray?): List<EvalParticipantItem> =
    if (arr == null) emptyList() else (0 until arr.length()).mapNotNull { i ->
        val obj = arr.optJSONObject(i) ?: return@mapNotNull null
        val pid = obj.optString("participantId", "").trim()
        val role = obj.optString("roleName", "").trim()
        if (pid.isEmpty() && role.isEmpty()) null else EvalParticipantItem(
            participantId = pid.ifEmpty { "p_$i" },
            agentId = obj.optString("agentId", "").trim(),
            roleName = role.ifEmpty { pid },
            lens = obj.optString("lens", "").trim(),
            isTemporary = obj.optBoolean("isTemporary", false)
        )
    }

fun parseEvalParticipants(obj: JSONObject): List<EvalParticipantItem> {
    obj.optJSONArray("participants")?.let { return parseEvalParticipantList(it) }
    val rawJson = obj.optString("participantsJson", "").trim()
    return if (rawJson.isEmpty()) emptyList() else runCatching { parseEvalParticipantList(JSONArray(rawJson)) }.getOrDefault(emptyList())
}

fun parseEvalOpinionItem(obj: JSONObject?): EvalOpinionItem? {
    if (obj == null) return null
    val id = obj.optString("id", "").trim()
    val runId = obj.optString("evalRunId", "").trim()
    val role = obj.optString("roleName", "").trim()
    if (id.isEmpty() && role.isEmpty()) return null
    return EvalOpinionItem(
        id = id.ifEmpty { "${runId}_${obj.optInt("round", 1)}_${obj.optString("participantId", "")}" },
        evalRunId = runId,
        workspaceId = obj.optString("workspaceId", "").trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID },
        round = obj.optInt("round", 1).coerceAtLeast(1),
        participantId = obj.optString("participantId", "").trim(),
        roleName = role.ifEmpty { obj.optString("participantId", "参评成员") },
        lens = obj.optString("lens", "").trim(),
        stance = normalizeEvalStance(obj.optString("stance", "")),
        content = obj.optString("content", "").trim(),
        createdAt = obj.optLong("createdAt", 0L)
    )
}

fun parseEvalOpinionList(arr: JSONArray?): List<EvalOpinionItem> =
    if (arr == null) emptyList() else (0 until arr.length())
        .mapNotNull { parseEvalOpinionItem(arr.optJSONObject(it)) }
        .sortedWith(compareBy<EvalOpinionItem> { it.round }.thenBy { it.createdAt })

fun parseEvalRunItem(obj: JSONObject?, defaultStatus: String = "running"): EvalRunItem? {
    if (obj == null) return null
    val id = obj.optString("id", "").trim().ifEmpty { obj.optString("evalRunId", "").trim() }
    val topic = obj.optString("topic", "").trim()
    if (id.isEmpty() || topic.isEmpty()) return null
    return EvalRunItem(
        id = id,
        workspaceId = obj.optString("workspaceId", "").trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID },
        threadId = obj.optString("threadId", "").trim(),
        topic = topic,
        status = normalizeEvalStatus(obj.optString("status", "").trim().ifEmpty { defaultStatus }),
        roundCount = obj.optInt("roundCount", 1).coerceAtLeast(1),
        participants = parseEvalParticipants(obj),
        opinions = parseEvalOpinionList(obj.optJSONArray("opinions")),
        summary = obj.optString("summary", "").trim(),
        createdAt = obj.optLong("createdAt", 0L),
        updatedAt = obj.optLong("updatedAt", 0L)
    )
}

fun parseEvalRunList(arr: JSONArray?): List<EvalRunItem> =
    if (arr == null) emptyList() else (0 until arr.length())
        .mapNotNull { parseEvalRunItem(arr.optJSONObject(it)) }
        .sortedWith(compareByDescending<EvalRunItem> { it.createdAt }.thenByDescending { it.updatedAt })

fun formatEvalCenterEntryTrailing(state: EvalCenterUiState): String {
    val running = state.runs.count { it.status == "running" }
    return when {
        running > 0 -> "$running 进行中 ›"
        state.runs.isNotEmpty() -> "${state.runs.size} 条 ›"
        else -> "查看 ›"
    }
}
