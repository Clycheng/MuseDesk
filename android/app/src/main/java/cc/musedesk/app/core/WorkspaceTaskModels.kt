package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject

val TASK_STATUS_OPTIONS: List<String> = listOf("queued", "running", "review", "blocked", "done", "cancelled")

data class TaskRunItem(
    val id: String,
    val workspaceId: String,
    val threadId: String,
    val title: String,
    val stage: String = "",
    val ownerAgentId: String = "",
    val status: String = "queued",
    val qaBounces: Int = 0,
    val maxBounces: Int = 3,
    val artifactPath: String = "",
    val anchorMsgId: String = "",
    val summary: String = "",
    val updatedAt: Long = 0L,
    val createdAt: Long = 0L
) {
    val isCircuitBroken: Boolean get() = maxBounces > 0 && qaBounces > maxBounces
}

data class WorkspaceTaskUiState(
    val sheetOpen: Boolean = false,
    val workspaceId: String = "",
    val statusFilter: String = "",
    val loading: Boolean = false,
    val saving: Boolean = false,
    val tasks: List<TaskRunItem> = emptyList(),
    val error: String = "",
    val lastSavedSeq: Long = 0L
)

fun normalizeTaskStatus(raw: String): String = when (raw.trim().lowercase()) {
    "running" -> "running"
    "review" -> "review"
    "blocked" -> "blocked"
    "done" -> "done"
    "cancelled" -> "cancelled"
    else -> "queued"
}

fun formatTaskStatusLabel(status: String): String = when (status.trim().lowercase()) {
    "" -> "全部"
    "queued" -> "排队中"
    "running" -> "进行中"
    "review" -> "待审查"
    "blocked" -> "已阻塞"
    "done" -> "已完成"
    "cancelled" -> "已取消"
    else -> "排队中"
}

fun parseTaskRunItem(obj: JSONObject?): TaskRunItem? {
    if (obj == null) return null
    val id = obj.optString("id", "").trim()
    val title = obj.optString("title", "").trim()
    if (id.isEmpty() || title.isEmpty()) return null
    return TaskRunItem(
        id = id,
        workspaceId = obj.optString("workspaceId", "").trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID },
        threadId = obj.optString("threadId", "").trim(),
        title = title,
        stage = obj.optString("stage", "").trim(),
        ownerAgentId = obj.optString("ownerAgentId", "").trim(),
        status = normalizeTaskStatus(obj.optString("status", "")),
        qaBounces = obj.optInt("qaBounces", 0).coerceAtLeast(0),
        maxBounces = obj.optInt("maxBounces", 3).coerceAtLeast(1),
        artifactPath = obj.optString("artifactPath", "").trim(),
        anchorMsgId = obj.optString("anchorMsgId", "").trim(),
        summary = obj.optString("summary", "").trim(),
        updatedAt = obj.optLong("updatedAt", 0L),
        createdAt = obj.optLong("createdAt", 0L)
    )
}

fun parseTaskRunList(arr: JSONArray?): List<TaskRunItem> {
    if (arr == null) return emptyList()
    return buildList {
        for (i in 0 until arr.length()) {
            parseTaskRunItem(arr.optJSONObject(i))?.let { add(it) }
        }
    }.sortedByDescending { it.updatedAt }
}

fun formatTaskBoardEntryTrailing(state: WorkspaceTaskUiState): String {
    val active = state.tasks.count { it.status != "done" && it.status != "cancelled" }
    return if (state.tasks.isEmpty()) "查看 ›" else "$active 进行中 ›"
}
