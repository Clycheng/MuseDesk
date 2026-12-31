package cc.musedesk.app.state

import cc.musedesk.app.core.EVAL_MAX_PREFERRED_AGENTS
import cc.musedesk.app.core.EVAL_MAX_TOPIC_CHARS
import cc.musedesk.app.core.EvalCenterUiState
import cc.musedesk.app.core.EvalRunItem
import cc.musedesk.app.core.formatEvalStatusLabel
import cc.musedesk.app.core.parseEvalRunItem
import cc.musedesk.app.core.parseEvalRunList
import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for Owner-only `eval.list` / `eval.get` / `eval.start` (`US-03A44`).
 * Layer-4 guard: `!state.isNonOwner` (blocks both `shared_scope` and `isolated_tenant`).
 * Preserves loaded `opinions` when list refreshes return summary-only `EvalRunRow` items.
 */
object EvalCenterReducer {

    private fun normWs(wsId: String): String = WorkspaceTaskReducer.normalizeTaskWorkspaceId(wsId)

    private fun withEvals(state: MuseDeskUiState, evals: EvalCenterUiState, toast: String? = null): EnvelopeReduction =
        EnvelopeReduction(
            state.copy(
                teamCreateState = state.teamCreateState.copy(evals = evals),
                toastMessage = toast ?: state.toastMessage
            )
        )

    fun isEvalEnvelope(type: String): Boolean =
        type == "eval.list.result" || type == "eval.get.result" || type == "eval.start.result" ||
            type == "eval.started" || type == "eval.completed"

    fun buildListBody(workspaceId: String, limit: Int = 50): JSONObject =
        JSONObject().put("workspaceId", normWs(workspaceId)).put("limit", limit.coerceIn(1, 100))

    fun buildGetBody(evalRunId: String, workspaceId: String): JSONObject? {
        val cleanId = evalRunId.trim()
        if (cleanId.isEmpty()) return null
        return JSONObject().put("evalRunId", cleanId).put("workspaceId", normWs(workspaceId))
    }

    fun buildStartBody(
        workspaceId: String,
        topic: String,
        preferredAgentIds: List<String> = emptyList(),
        allowedAgentIds: Set<String>? = null
    ): JSONObject? {
        val cleanTopic = topic.trim().take(EVAL_MAX_TOPIC_CHARS)
        if (cleanTopic.isEmpty()) return null
        val arr = JSONArray()
        preferredAgentIds.asSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() && (allowedAgentIds == null || it in allowedAgentIds) }
            .distinct()
            .take(EVAL_MAX_PREFERRED_AGENTS)
            .forEach { arr.put(it) }
        return JSONObject()
            .put("workspaceId", normWs(workspaceId))
            .put("topic", cleanTopic)
            .put("preferredAgentIds", arr)
    }

    fun reduceEvalEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "eval.list.result" -> reduceListResult(state, body)
            "eval.get.result" -> reduceGetResult(state, body)
            "eval.started" -> reduceEvalStarted(state, body)
            "eval.start.result" -> reduceStartResult(state, body)
            "eval.completed" -> reduceEvalCompleted(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceListResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.evals
        val activeWs = cur.workspaceId.ifBlank { normWs(state.selectedWorkspaceId) }
        val respWs = body.optString("workspaceId", "").trim()
        if (respWs.isNotBlank() && normWs(respWs) != activeWs) return EnvelopeReduction(state)
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "拉取评估记录失败，请重试" }
            return withEvals(state, cur.copy(loading = false, error = err), err)
        }
        val resolvedWs = normWs(respWs.ifBlank { activeWs })
        val prevById = cur.runs.associateBy { it.id }
        val incoming = parseEvalRunList(body.optJSONArray("evalRuns"))
            .filter { normWs(it.workspaceId) == resolvedWs }
            .map { mergePreservingDetail(prevById[it.id], it) }
        val nextSel = cur.selectedRun?.let { sel -> incoming.firstOrNull { it.id == sel.id }?.let { mergePreservingDetail(sel, it) } ?: sel }
        return withEvals(state, cur.copy(workspaceId = resolvedWs, loading = false, runs = incoming, selectedRun = nextSel, error = ""))
    }

    private fun reduceGetResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.evals
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "加载评估详情失败，请重试" }
            return withEvals(state, cur.copy(detailLoading = false, error = err), err)
        }
        val run = parseEvalRunItem(body.optJSONObject("evalRun"))
            ?: return withEvals(state, cur.copy(detailLoading = false, error = "未找到该评估记录"), "未找到该评估记录")
        val activeWs = cur.workspaceId.ifBlank { normWs(state.selectedWorkspaceId) }
        if (normWs(run.workspaceId) != activeWs) return EnvelopeReduction(state)
        val mergedRuns = upsertEvalRun(cur.runs, run)
        val matchesOpen = cur.selectedRunId.isBlank() || cur.selectedRunId == run.id
        return withEvals(
            state,
            cur.copy(
                detailLoading = if (matchesOpen) false else cur.detailLoading,
                runs = mergedRuns,
                selectedRunId = if (matchesOpen) run.id else cur.selectedRunId,
                selectedRun = if (matchesOpen) run else cur.selectedRun,
                error = if (matchesOpen) "" else cur.error
            )
        )
    }

    private fun reduceEvalStarted(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.evals
        if (!cur.sheetOpen && !cur.starting && cur.runs.isEmpty()) return EnvelopeReduction(state)
        val parsed = parseEvalRunItem(body, defaultStatus = "running") ?: return EnvelopeReduction(state)
        val activeWs = cur.workspaceId.ifBlank { normWs(state.selectedWorkspaceId) }
        if (normWs(parsed.workspaceId) != activeWs) return EnvelopeReduction(state)
        val nextSeq = if (cur.starting) cur.lastStartedSeq + 1L else cur.lastStartedSeq
        return withEvals(
            state,
            cur.copy(starting = false, runs = upsertEvalRun(cur.runs, parsed, prependIfNoTimestamp = true), error = "", lastStartedSeq = nextSeq),
            "已启动评估「${parsed.topic.take(24)}」，后台并行评审中"
        )
    }

    private fun reduceStartResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.evals
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "发起评估失败，请稍后重试" }
            return withEvals(state, cur.copy(starting = false, error = err), err)
        }
        val run = parseEvalRunItem(body.optJSONObject("evalRun"), defaultStatus = "completed")
        val activeWs = cur.workspaceId.ifBlank { normWs(state.selectedWorkspaceId) }
        val matchedRun = run?.takeIf { normWs(it.workspaceId) == activeWs }
        val nextRuns = if (matchedRun != null) upsertEvalRun(cur.runs, matchedRun) else cur.runs
        val nextSel = if (matchedRun != null && cur.selectedRunId == matchedRun.id) matchedRun else cur.selectedRun
        val nextSeq = if (cur.starting) cur.lastStartedSeq + 1L else cur.lastStartedSeq
        return withEvals(state, cur.copy(starting = false, runs = nextRuns, selectedRun = nextSel, error = "", lastStartedSeq = nextSeq))
    }

    private fun reduceEvalCompleted(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.evals
        if (!cur.sheetOpen && !cur.starting && cur.runs.isEmpty()) return EnvelopeReduction(state)
        val run = parseEvalRunItem(body.optJSONObject("evalRun"), defaultStatus = "completed") ?: return EnvelopeReduction(state)
        val activeWs = cur.workspaceId.ifBlank { normWs(state.selectedWorkspaceId) }
        if (normWs(run.workspaceId) != activeWs) return EnvelopeReduction(state)
        val matchesOpen = cur.selectedRunId == run.id
        return withEvals(
            state,
            cur.copy(
                starting = false,
                detailLoading = if (matchesOpen) false else cur.detailLoading,
                runs = upsertEvalRun(cur.runs, run),
                selectedRun = if (matchesOpen) run else cur.selectedRun,
                error = ""
            ),
            "评估「${run.topic.take(20)}」已${formatEvalStatusLabel(run.status)}"
        )
    }

    private fun mergePreservingDetail(existing: EvalRunItem?, incoming: EvalRunItem): EvalRunItem =
        if (existing == null) incoming else incoming.copy(
            participants = incoming.participants.ifEmpty { existing.participants },
            opinions = incoming.opinions.ifEmpty { existing.opinions },
            summary = incoming.summary.ifBlank { existing.summary },
            createdAt = if (incoming.createdAt > 0L) incoming.createdAt else existing.createdAt,
            updatedAt = maxOf(incoming.updatedAt, existing.updatedAt)
        )

    private fun upsertEvalRun(existing: List<EvalRunItem>, incoming: EvalRunItem, prependIfNoTimestamp: Boolean = false): List<EvalRunItem> {
        val merged = mergePreservingDetail(existing.firstOrNull { it.id == incoming.id }, incoming)
        val without = existing.filterNot { it.id == merged.id }
        return if (prependIfNoTimestamp && merged.createdAt <= 0L) listOf(merged) + without
        else (without + merged).sortedWith(compareByDescending<EvalRunItem> { it.createdAt }.thenByDescending { it.updatedAt })
    }

    fun applyTimeout(state: MuseDeskUiState, kind: String): MuseDeskUiState {
        val cur = state.teamCreateState.evals
        val active = (kind == "list" && cur.loading) || (kind == "detail" && cur.detailLoading) || (kind == "start" && cur.starting)
        if (!active) return state
        val msg = when (kind) {
            "detail" -> "加载评估详情超时，请稍后重试"
            "start" -> "评估受理超时，请刷新列表确认是否已启动"
            else -> "加载评估列表超时，请检查主机连接后重试"
        }
        return withEvals(
            state,
            cur.copy(
                loading = if (kind == "list") false else cur.loading,
                detailLoading = if (kind == "detail") false else cur.detailLoading,
                starting = if (kind == "start") false else cur.starting,
                error = msg
            ),
            msg
        ).state
    }

    fun clearOnDisconnect(cur: EvalCenterUiState): EvalCenterUiState =
        if (!cur.loading && !cur.detailLoading && !cur.starting) cur
        else cur.copy(loading = false, detailLoading = false, starting = false, error = "主机连接已断开，请重连后刷新")
}
