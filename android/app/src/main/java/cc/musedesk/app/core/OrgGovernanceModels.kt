package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject

data class FactPackSummaryModel(
    val totalTasks: Int = 0, val queuedTasks: Int = 0, val runningTasks: Int = 0,
    val reviewTasks: Int = 0, val blockedTasks: Int = 0, val doneTasks: Int = 0,
    val cancelledTasks: Int = 0, val totalQaBounces: Int = 0,
    val pendingDrafts: Int = 0, val approvedDrafts: Int = 0,
    val totalEvals: Int = 0, val runningEvals: Int = 0,
    val runningThreads: Int = 0, val stalledThreads: Int = 0
)

data class FactPackTaskModel(
    val refId: String, val id: String, val threadId: String, val title: String,
    val stage: String = "", val status: String = "queued",
    val qaBounces: Int = 0, val maxBounces: Int = 3, val updatedAt: Long = 0L
)

data class FactPackDraftModel(
    val refId: String, val id: String, val title: String,
    val status: String = "pending", val kickoffDispatched: Boolean = false, val createdAt: Long = 0L
)

data class FactPackEvalModel(
    val refId: String, val id: String, val topic: String,
    val status: String = "running", val roundCount: Int = 1, val updatedAt: Long = 0L
)

data class FactPackThreadRunModel(
    val refId: String, val threadId: String, val runMode: String = "",
    val status: String = "", val noProgressTurns: Int = 0, val pausedReason: String = "", val updatedAt: Long = 0L
)

data class WorkspaceFactPackModel(
    val workspaceId: String, val generatedAt: Long = 0L,
    val summary: FactPackSummaryModel = FactPackSummaryModel(),
    val tasks: List<FactPackTaskModel> = emptyList(),
    val drafts: List<FactPackDraftModel> = emptyList(),
    val evals: List<FactPackEvalModel> = emptyList(),
    val threadRuns: List<FactPackThreadRunModel> = emptyList()
)

data class OrgRelayWhitelistRuleModel(
    val workspaceId: String, val sourceThreadId: String, val targetThreadId: String, val createdAt: Long = 0L
) {
    val edgeKey: String get() = "$sourceThreadId->$targetThreadId"
}

data class OrgGovernanceUiState(
    val sheetOpen: Boolean = false, val workspaceId: String = "", val activeTab: String = "factpack",
    val factLoading: Boolean = false, val activeFactRequestId: String = "",
    val factPack: WorkspaceFactPackModel? = null, val factError: String = "",
    val whitelistLoading: Boolean = false, val whitelistSaving: Boolean = false,
    val rules: List<OrgRelayWhitelistRuleModel> = emptyList(), val whitelistError: String = ""
)

data class ParsedFactPackResult(val ok: Boolean, val requestId: String, val factPack: WorkspaceFactPackModel?, val error: String)
data class ParsedWhitelistListResult(val ok: Boolean, val workspaceId: String, val rules: List<OrgRelayWhitelistRuleModel>, val error: String)
data class ParsedWhitelistUpdated(val workspaceId: String, val rules: List<OrgRelayWhitelistRuleModel>)

fun parseFactPackSummary(obj: JSONObject?): FactPackSummaryModel = if (obj == null) FactPackSummaryModel() else FactPackSummaryModel(
    totalTasks = obj.optInt("totalTasks", 0), queuedTasks = obj.optInt("queuedTasks", 0),
    runningTasks = obj.optInt("runningTasks", 0), reviewTasks = obj.optInt("reviewTasks", 0),
    blockedTasks = obj.optInt("blockedTasks", 0), doneTasks = obj.optInt("doneTasks", 0),
    cancelledTasks = obj.optInt("cancelledTasks", 0), totalQaBounces = obj.optInt("totalQaBounces", 0),
    pendingDrafts = obj.optInt("pendingDrafts", 0), approvedDrafts = obj.optInt("approvedDrafts", 0),
    totalEvals = obj.optInt("totalEvals", 0), runningEvals = obj.optInt("runningEvals", 0),
    runningThreads = obj.optInt("runningThreads", 0), stalledThreads = obj.optInt("stalledThreads", 0)
)

private inline fun <T> mapJsonObjects(arr: JSONArray?, mapper: (JSONObject) -> T?): List<T> =
    if (arr == null) emptyList() else (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.let(mapper) }

fun parseFactPack(obj: JSONObject?): WorkspaceFactPackModel? {
    if (obj == null) return null
    val ws = obj.optString("workspaceId", "").trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID }
    val tasks = mapJsonObjects(obj.optJSONArray("tasks")) { t ->
        val id = t.optString("id", "").trim().ifEmpty { return@mapJsonObjects null }
        FactPackTaskModel(
            refId = t.optString("refId", "task:$id").trim(), id = id,
            threadId = t.optString("threadId", "").trim(), title = t.optString("title", id).trim(),
            stage = t.optString("stage", "").trim(), status = t.optString("status", "queued").trim(),
            qaBounces = t.optInt("qaBounces", 0), maxBounces = t.optInt("maxBounces", 3), updatedAt = t.optLong("updatedAt", 0L)
        )
    }
    val drafts = mapJsonObjects(obj.optJSONArray("drafts")) { d ->
        val id = d.optString("id", "").trim().ifEmpty { return@mapJsonObjects null }
        FactPackDraftModel(
            refId = d.optString("refId", "draft:$id").trim(), id = id,
            title = d.optString("title", id).trim(), status = d.optString("status", "pending").trim(),
            kickoffDispatched = d.optBoolean("kickoffDispatched", false), createdAt = d.optLong("createdAt", 0L)
        )
    }
    val evals = mapJsonObjects(obj.optJSONArray("evals")) { e ->
        val id = e.optString("id", "").trim().ifEmpty { return@mapJsonObjects null }
        FactPackEvalModel(
            refId = e.optString("refId", "eval:$id").trim(), id = id,
            topic = e.optString("topic", id).trim(), status = e.optString("status", "running").trim(),
            roundCount = e.optInt("roundCount", 1).coerceAtLeast(1), updatedAt = e.optLong("updatedAt", 0L)
        )
    }
    val runs = mapJsonObjects(obj.optJSONArray("threadRuns")) { r ->
        val tid = r.optString("threadId", "").trim().ifEmpty { return@mapJsonObjects null }
        FactPackThreadRunModel(
            refId = r.optString("refId", "thread_run:$tid").trim(), threadId = tid,
            runMode = r.optString("runMode", "").trim(), status = r.optString("status", "").trim(),
            noProgressTurns = r.optInt("noProgressTurns", 0), pausedReason = r.optString("pausedReason", "").trim(),
            updatedAt = r.optLong("updatedAt", 0L)
        )
    }
    return WorkspaceFactPackModel(
        workspaceId = ws, generatedAt = obj.optLong("generatedAt", 0L),
        summary = parseFactPackSummary(obj.optJSONObject("summary")),
        tasks = tasks, drafts = drafts, evals = evals, threadRuns = runs
    )
}

fun parseFactPackResult(body: JSONObject): ParsedFactPackResult = ParsedFactPackResult(
    ok = body.optBoolean("ok", false),
    requestId = body.optString("requestId", "").trim(),
    factPack = parseFactPack(body.optJSONObject("factPack")),
    error = body.optString("error", "").trim()
)

fun parseWhitelistRules(arr: JSONArray?): List<OrgRelayWhitelistRuleModel> =
    mapJsonObjects(arr) { r ->
        val src = r.optString("sourceThreadId", "").trim()
        val dst = r.optString("targetThreadId", "").trim()
        if (src.isEmpty() || dst.isEmpty() || src == dst) null else OrgRelayWhitelistRuleModel(
            workspaceId = r.optString("workspaceId", "").trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID },
            sourceThreadId = src, targetThreadId = dst, createdAt = r.optLong("createdAt", 0L)
        )
    }.sortedByDescending { it.createdAt }

fun parseWhitelistListResult(body: JSONObject): ParsedWhitelistListResult = ParsedWhitelistListResult(
    ok = body.optBoolean("ok", false),
    workspaceId = body.optString("workspaceId", "").trim(),
    rules = parseWhitelistRules(body.optJSONArray("rules")),
    error = body.optString("error", "").trim()
)

fun parseWhitelistUpdated(body: JSONObject): ParsedWhitelistUpdated = ParsedWhitelistUpdated(
    workspaceId = body.optString("workspaceId", "").trim(),
    rules = parseWhitelistRules(body.optJSONArray("rules"))
)

fun formatOrgGovernanceEntryTrailing(state: OrgGovernanceUiState): String {
    val s = state.factPack?.summary
    return when {
        s != null && s.stalledThreads > 0 -> "${s.stalledThreads} 卡顿 ›"
        state.rules.isNotEmpty() -> "${state.rules.size} 条白名单 ›"
        s != null -> "${s.totalTasks} 任务 ›"
        else -> "查看 ›"
    }
}
