package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject

const val DRAFT_MAX_OWNER_NOTE_CHARS = 500
val DRAFT_STATUS_OPTIONS: List<String> = listOf("pending", "approved", "rejected", "expired")

data class DraftPayloadSummary(
    val summary: String = "",
    val actionLines: List<String> = emptyList()
)

data class DraftPlanItem(
    val id: String,
    val workspaceId: String,
    val sourceThreadId: String = "",
    val evalRunId: String = "",
    val title: String,
    val payloadJson: String = "",
    val payloadHash: String = "",
    val kickoffPrompt: String = "",
    val status: String = "pending",
    val ownerNote: String = "",
    val kickoffDispatched: Boolean = false,
    val createdGroupId: String = "",
    val createdAt: Long = 0L,
    val decidedAt: Long = 0L
) {
    val isPending: Boolean get() = status == "pending"
}

data class DraftPlanUiState(
    val sheetOpen: Boolean = false,
    val workspaceId: String = "",
    val statusFilter: String = "",
    val loading: Boolean = false,
    val creating: Boolean = false,
    val busyDraftId: String = "",
    val busyAction: String = "",
    val drafts: List<DraftPlanItem> = emptyList(),
    val error: String = "",
    val lastCreatedSeq: Long = 0L
)

fun normalizeDraftStatus(raw: String): String = when (raw.trim().lowercase()) {
    "approved" -> "approved"
    "rejected" -> "rejected"
    "expired" -> "expired"
    else -> "pending"
}

fun formatDraftStatusLabel(status: String): String = when (status.trim().lowercase()) {
    "" -> "全部"
    "pending" -> "待审批"
    "approved" -> "已批准"
    "rejected" -> "已驳回"
    "expired" -> "已过期"
    else -> "待审批"
}

fun parseDraftPlanItem(obj: JSONObject?): DraftPlanItem? {
    if (obj == null) return null
    val id = obj.optString("id", "").trim()
    val title = obj.optString("title", "").trim()
    if (id.isEmpty() || title.isEmpty()) return null
    return DraftPlanItem(
        id = id,
        workspaceId = obj.optString("workspaceId", "").trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID },
        sourceThreadId = obj.optString("sourceThreadId", "").trim(),
        evalRunId = obj.optString("evalRunId", "").trim(),
        title = title,
        payloadJson = obj.optString("payloadJson", ""),
        payloadHash = obj.optString("payloadHash", "").trim(),
        kickoffPrompt = obj.optString("kickoffPrompt", "").trim(),
        status = normalizeDraftStatus(obj.optString("status", "")),
        ownerNote = obj.optString("ownerNote", "").trim(),
        kickoffDispatched = obj.optBoolean("kickoffDispatched", false),
        createdGroupId = obj.optString("createdGroupId", "").trim(),
        createdAt = obj.optLong("createdAt", 0L),
        decidedAt = obj.optLong("decidedAt", 0L)
    )
}

fun parseDraftPlanList(arr: JSONArray?): List<DraftPlanItem> {
    if (arr == null) return emptyList()
    return buildList {
        for (i in 0 until arr.length()) {
            parseDraftPlanItem(arr.optJSONObject(i))?.let { add(it) }
        }
    }.sortedByDescending { it.createdAt }
}

fun parseDraftPayloadSummary(payloadJson: String): DraftPayloadSummary {
    val raw = payloadJson.trim()
    if (raw.isEmpty()) return DraftPayloadSummary()
    return runCatching {
        val obj = JSONObject(raw)
        val summary = obj.optString("summary", "").trim()
        val lines = buildList {
            val createAgents = obj.optJSONArray("createAgents")
            if (createAgents != null && createAgents.length() > 0) {
                val names = (0 until createAgents.length()).mapNotNull {
                    createAgents.optJSONObject(it)?.optString("name", "")?.trim()?.takeIf { n -> n.isNotEmpty() }
                }.take(3)
                add("新增员工 ×${createAgents.length()}" + if (names.isNotEmpty()) "（${names.joinToString("、")}）" else "")
            }
            val updateAgents = obj.optJSONArray("updateAgents")?.length() ?: 0
            if (updateAgents > 0) add("更新员工 ×$updateAgents")
            val createGroups = obj.optJSONArray("createGroups")?.length() ?: 0
            if (createGroups > 0) add("新建群聊 ×$createGroups")
            val updateGroups = obj.optJSONArray("updateGroups")?.length() ?: 0
            if (updateGroups > 0) add("调整群聊 ×$updateGroups")
            val deleteAgents = obj.optJSONArray("deleteAgentIds")?.length() ?: 0
            if (deleteAgents > 0) add("删除员工 ×$deleteAgents")
            val deleteGroups = obj.optJSONArray("deleteGroupIds")?.length() ?: 0
            if (deleteGroups > 0) add("删除群聊 ×$deleteGroups")
            val upsertSched = obj.optJSONArray("upsertSchedules")?.length() ?: 0
            if (upsertSched > 0) add("新增/更新定时任务 ×$upsertSched")
            val toggleSched = obj.optJSONArray("toggleSchedules")?.length() ?: 0
            if (toggleSched > 0) add("切换定时任务 ×$toggleSched")
        }
        DraftPayloadSummary(summary = summary, actionLines = lines)
    }.getOrDefault(DraftPayloadSummary())
}

fun formatDraftPlanEntryTrailing(state: DraftPlanUiState): String {
    val pending = state.drafts.count { it.isPending }
    return if (pending > 0) "$pending 待批 ›" else "查看 ›"
}
