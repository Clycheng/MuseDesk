package cc.musedesk.app.state

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TaskRunItem
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkspaceTaskUiState
import cc.musedesk.app.core.normalizeTaskStatus
import cc.musedesk.app.core.parseTaskRunItem
import cc.musedesk.app.core.parseTaskRunList
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for Owner-only `task.list` / `task.upsert` / `task.updated` (`US-03A42`).
 * Layer-4 guard: `!state.isNonOwner` (blocks both `shared_scope` and `isolated_tenant`).
 * Enforces strict workspace isolation on all list, upsert, and real-time `task.updated` events.
 */
object WorkspaceTaskReducer {

    fun isTaskEnvelope(type: String): Boolean =
        type == "task.list.result" || type == "task.upsert.result" || type == "task.updated"

    fun normalizeTaskWorkspaceId(selectedWorkspaceId: String): String {
        val clean = selectedWorkspaceId.trim()
        if (clean.isEmpty() || clean.equals("all", ignoreCase = true) || clean.equals("ws_shared", ignoreCase = true)) {
            return ProtocolParser.GENERAL_WORKSPACE_ID
        }
        return SearchAndSchedulesHelper.effectiveSearchWorkspaceId(clean)
    }

    fun buildListBody(workspaceId: String, statusFilter: String = "", limit: Int = 100): JSONObject = JSONObject()
        .put("workspaceId", normalizeTaskWorkspaceId(workspaceId))
        .put("status", statusFilter.trim().lowercase())
        .put("limit", limit.coerceIn(1, 200))

    fun buildUpsertBody(
        id: String,
        workspaceId: String,
        threadId: String,
        title: String,
        stage: String,
        ownerAgentId: String,
        status: String,
        summary: String,
        existing: TaskRunItem? = null
    ): JSONObject? {
        val cleanTid = threadId.trim()
        val cleanTitle = title.trim()
        if (cleanTid.isEmpty() || cleanTitle.isEmpty()) return null
        val obj = JSONObject()
            .put("id", id.trim())
            .put("workspaceId", normalizeTaskWorkspaceId(workspaceId))
            .put("threadId", cleanTid)
            .put("title", cleanTitle.take(120))
            .put("stage", stage.trim().take(60))
            .put("ownerAgentId", ownerAgentId.trim())
            .put("status", normalizeTaskStatus(status))
            .put("summary", summary.trim().take(600))
        if (existing != null) {
            obj.put("qaBounces", existing.qaBounces)
                .put("maxBounces", existing.maxBounces)
                .put("artifactPath", existing.artifactPath)
                .put("anchorMsgId", existing.anchorMsgId)
            if (existing.createdAt > 0L) obj.put("createdAt", existing.createdAt)
        }
        return obj
    }

    fun filterThreadsForWorkspace(state: MuseDeskUiState, targetWorkspaceId: String): List<ThreadSummary> {
        val ws = normalizeTaskWorkspaceId(targetWorkspaceId)
        return state.threads
            .filter { normalizeTaskWorkspaceId(it.workspaceId) == ws }
            .sortedWith(compareByDescending<ThreadSummary> { it.type == "group" }.thenByDescending { it.lastMessageAt })
    }

    fun filterAgentsForWorkspace(state: MuseDeskUiState, targetWorkspaceId: String): List<AgentSummary> {
        val ws = normalizeTaskWorkspaceId(targetWorkspaceId)
        val wsRoot = state.workspaces.firstOrNull { it.id == ws }?.rootPath?.trim()?.trimEnd('/', '\\').orEmpty()
        val dmWsByAgent = state.threads.filter { it.type == "dm" && it.agentId.isNotBlank() }
            .associate { it.agentId to normalizeTaskWorkspaceId(it.workspaceId) }
        return state.agents.filter { a ->
            val aPath = a.workspacePath.trim().trimEnd('/', '\\')
            dmWsByAgent[a.id] == ws ||
                (ws == ProtocolParser.GENERAL_WORKSPACE_ID && (aPath.isBlank() || aPath == ProtocolParser.GENERAL_WORKSPACE_ID)) ||
                (wsRoot.isNotBlank() && (aPath == wsRoot || aPath.startsWith("$wsRoot/") || aPath.startsWith("$wsRoot\\")))
        }
    }

    fun reduceTaskEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "task.list.result" -> reduceTaskListResult(state, body)
            "task.upsert.result" -> reduceTaskUpsertResult(state, body)
            "task.updated" -> reduceTaskUpdated(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceTaskListResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.tasks
        val respWs = body.optString("workspaceId", "").trim()
        if (cur.workspaceId.isNotBlank() && respWs.isNotBlank() && respWs != cur.workspaceId) {
            return EnvelopeReduction(state)
        }
        val ok = body.optBoolean("ok", false)
        if (!ok) {
            val err = body.optString("error", "").trim().ifBlank { "拉取工作区任务失败，请重试" }
            return EnvelopeReduction(
                state.copy(
                    teamCreateState = state.teamCreateState.copy(tasks = cur.copy(loading = false, error = err)),
                    toastMessage = err
                )
            )
        }
        val items = parseTaskRunList(body.optJSONArray("tasks"))
        val resolvedWs = respWs.ifBlank { cur.workspaceId.ifBlank { normalizeTaskWorkspaceId(state.selectedWorkspaceId) } }
        return EnvelopeReduction(
            state.copy(
                teamCreateState = state.teamCreateState.copy(
                    tasks = cur.copy(workspaceId = resolvedWs, loading = false, tasks = items, error = "")
                )
            )
        )
    }

    private fun reduceTaskUpsertResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.tasks
        val ok = body.optBoolean("ok", false)
        if (!ok) {
            val err = body.optString("error", "").trim().ifBlank { "保存任务失败，请重试" }
            return EnvelopeReduction(
                state.copy(
                    teamCreateState = state.teamCreateState.copy(tasks = cur.copy(saving = false, error = err)),
                    toastMessage = err
                )
            )
        }
        val saved = parseTaskRunItem(body.optJSONObject("task"))
        val merged = if (saved != null && (cur.workspaceId.isBlank() || saved.workspaceId == cur.workspaceId)) {
            mergeTaskIntoList(cur.tasks, saved, cur.statusFilter)
        } else cur.tasks
        val toast = saved?.let { "已保存任务「${it.title}」" } ?: "任务已保存"
        return EnvelopeReduction(
            state.copy(
                teamCreateState = state.teamCreateState.copy(
                    tasks = cur.copy(saving = false, tasks = merged, error = "", lastSavedSeq = cur.lastSavedSeq + 1L)
                ),
                toastMessage = toast
            )
        )
    }

    private fun reduceTaskUpdated(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.tasks
        if (!cur.sheetOpen && cur.tasks.isEmpty()) return EnvelopeReduction(state)
        val task = parseTaskRunItem(body.optJSONObject("task")) ?: return EnvelopeReduction(state)
        val activeWs = cur.workspaceId.ifBlank { normalizeTaskWorkspaceId(state.selectedWorkspaceId) }
        if (task.workspaceId != activeWs) return EnvelopeReduction(state)
        val merged = mergeTaskIntoList(cur.tasks, task, cur.statusFilter)
        return EnvelopeReduction(
            state.copy(teamCreateState = state.teamCreateState.copy(tasks = cur.copy(tasks = merged)))
        )
    }

    private fun mergeTaskIntoList(existing: List<TaskRunItem>, item: TaskRunItem, statusFilter: String): List<TaskRunItem> {
        val without = existing.filterNot { it.id == item.id }
        val cleanFilter = statusFilter.trim().lowercase()
        val next = if (cleanFilter.isNotEmpty() && item.status != cleanFilter) without else without + item
        return next.sortedByDescending { it.updatedAt }
    }

    fun applyTimeout(state: MuseDeskUiState, isSave: Boolean): MuseDeskUiState {
        val cur = state.teamCreateState.tasks
        if (isSave && !cur.saving) return state
        if (!isSave && !cur.loading) return state
        val msg = if (isSave) "保存任务超时，请检查主机连接后重试" else "加载任务列表超时，请检查主机连接后重试"
        return state.copy(
            teamCreateState = state.teamCreateState.copy(
                tasks = cur.copy(
                    loading = if (!isSave) false else cur.loading,
                    saving = if (isSave) false else cur.saving,
                    error = msg
                )
            ),
            toastMessage = msg
        )
    }

    fun clearOnDisconnect(cur: WorkspaceTaskUiState): WorkspaceTaskUiState {
        if (!cur.loading && !cur.saving) return cur
        return cur.copy(loading = false, saving = false, error = "主机连接已断开，请重连后刷新")
    }
}
