package cc.musedesk.app.state

import cc.musedesk.app.core.ApiEngineDraft
import cc.musedesk.app.core.CustomEngineItem
import cc.musedesk.app.core.CustomEnginesUiState
import cc.musedesk.app.core.EngineTestResultItem
import cc.musedesk.app.core.parseBuiltinEngineList
import cc.musedesk.app.core.parseCustomEngineList
import org.json.JSONObject

/**
 * Pure Owner-only (`!state.isNonOwner`) payload builders and reducers for
 * `engines.list` / `engines.upsert` / `engines.delete` / `engines.test` (`US-03A31`).
 */
object CustomEnginesReducer {

    fun buildUpsertBody(draft: ApiEngineDraft): JSONObject = JSONObject()
        .put("id", draft.editingId.trim().lowercase().ifEmpty { draft.slug.trim().lowercase() })
        .put("displayName", draft.displayName.trim()).put("kind", draft.kind.trim())
        .put("provider", draft.provider.trim().ifEmpty { "custom" }).put("baseUrl", draft.baseUrl.trim())
        .put("model", draft.model.trim()).put("apiKey", draft.apiKey.trim())
        .put("clearApiKey", draft.clearApiKey).put("enabled", draft.enabled)
        .put("enableTools", draft.enableTools).put("contextWindow", draft.contextWindow.coerceIn(4096, 2_000_000))

    fun buildDeleteBody(id: String): JSONObject = JSONObject().put("id", id.trim().lowercase())

    fun buildTestExistingBody(item: CustomEngineItem): JSONObject = JSONObject()
        .put("id", item.id.trim().lowercase()).put("displayName", item.title).put("kind", item.kind)
        .put("provider", item.provider).put("baseUrl", item.baseUrl).put("model", item.model).put("apiKey", "")

    fun buildTestDraftBody(draft: ApiEngineDraft): JSONObject = JSONObject()
        .put("id", draft.editingId.trim().lowercase()).put("displayName", draft.displayName.trim().ifEmpty { "Test Engine" })
        .put("kind", draft.kind.trim()).put("provider", draft.provider.trim().ifEmpty { "custom" })
        .put("baseUrl", draft.baseUrl.trim()).put("model", draft.model.trim())
        .put("apiKey", draft.apiKey.trim()).put("clearApiKey", draft.clearApiKey)

    fun reduceEnginesEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "engines.list.result" -> reduceListResult(state, body)
            "engines.upsert.result" -> reduceUpsertResult(state, body)
            "engines.delete.result" -> reduceDeleteResult(state, body)
            "engines.test.result" -> reduceTestResult(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    fun reduceListResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.customEnginesState
        if (!body.optBoolean("ok", true)) {
            val err = body.optString("error", "").trim().ifBlank { "获取引擎列表失败" }
            return EnvelopeReduction(state.copy(customEnginesState = cur.copy(loading = false, error = err)))
        }
        return EnvelopeReduction(state.copy(
            customEnginesState = cur.copy(
                loaded = true,
                loading = false,
                configPath = body.optString("configPath", cur.configPath).trim(),
                builtinEngines = parseBuiltinEngineList(body.optJSONArray("builtinEngines")),
                customEngines = parseCustomEngineList(body.optJSONArray("customEngines")),
                error = ""
            )
        ))
    }

    fun reduceUpsertResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.customEnginesState
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "保存引擎配置失败" }
            return EnvelopeReduction(state.copy(customEnginesState = cur.copy(saving = false, notice = "", error = err), toastMessage = err))
        }
        val nextCustom = if (body.has("customEngines")) parseCustomEngineList(body.optJSONArray("customEngines")) else cur.customEngines
        val savedName = body.optJSONObject("engine")?.optString("displayName", "")?.trim().orEmpty()
        val msg = if (savedName.isNotEmpty()) "已保存引擎「$savedName」" else "已保存引擎配置"
        return EnvelopeReduction(state.copy(
            availableEngines = syncAvailableEngines(state.availableEngines, nextCustom),
            customEnginesState = cur.copy(
                loaded = true,
                saving = false,
                customEngines = nextCustom,
                formTestResult = null,
                notice = msg,
                error = "",
                secretClearNonce = cur.secretClearNonce + 1
            ),
            toastMessage = msg
        ))
    }

    fun reduceDeleteResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.customEnginesState
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "删除引擎失败" }
            return EnvelopeReduction(state.copy(customEnginesState = cur.copy(deletingId = "", notice = "", error = err), toastMessage = err))
        }
        val delId = body.optString("deletedId", cur.deletingId).trim().lowercase()
        val nextCustom = if (body.has("customEngines")) parseCustomEngineList(body.optJSONArray("customEngines")) else cur.customEngines.filterNot { it.id == delId }
        val affectedCount = body.optJSONArray("affectedAgentIds")?.length() ?: 0
        val fallback = body.optString("fallbackEngine", "").trim()
        val msg = if (affectedCount > 0 && fallback.isNotEmpty()) {
            "已删除引擎 $delId（$affectedCount 位员工已自动回退至 $fallback）"
        } else {
            "已删除自定义引擎 $delId"
        }
        return EnvelopeReduction(state.copy(
            availableEngines = syncAvailableEngines(state.availableEngines, nextCustom),
            customEnginesState = cur.copy(
                deletingId = "",
                customEngines = nextCustom,
                testResults = cur.testResults - delId,
                notice = msg,
                error = ""
            ),
            toastMessage = msg
        ))
    }

    fun reduceTestResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.customEnginesState
        val res = EngineTestResultItem(
            ok = body.optBoolean("ok", false),
            latencyMs = body.optLong("latencyMs", 0L).coerceAtLeast(0L),
            version = body.optString("version", "").trim(),
            resolvedPath = body.optString("resolvedPath", "").trim(),
            error = body.optString("error", "").trim()
        )
        val respId = body.optString("id", "").trim().lowercase()
        val isDraft = cur.testingId == "__draft__" || respId.isEmpty()
        val nextMap = if (respId.isNotEmpty()) cur.testResults + (respId to res) else cur.testResults
        return EnvelopeReduction(state.copy(
            customEnginesState = cur.copy(
                testingId = "",
                testResults = nextMap,
                formTestResult = if (isDraft || cur.testingId == respId) res else cur.formTestResult
            )
        ))
    }

    private fun syncAvailableEngines(current: List<EngineOption>, customEngines: List<CustomEngineItem>): List<EngineOption> {
        val builtins = current.filter { it.isBuiltin || AgentControlHelper.isBuiltinEngineId(it.id) }
        val customs = customEngines
            .filter { it.enabled && it.installed != false }
            .map { EngineOption(id = it.id, displayName = it.title, isBuiltin = false, loggedIn = true) }
        return builtins + customs
    }

    fun applyTimeout(state: MuseDeskUiState, label: String): MuseDeskUiState {
        val cur = state.customEnginesState
        if (!cur.isBusy) return state
        return state.copy(customEnginesState = cur.copy(
            loading = false, saving = false, deletingId = "", testingId = "",
            error = "${label}超时（15s），请检查主机与网络后重试"
        ))
    }

    fun clearOnDisconnect(state: MuseDeskUiState): CustomEnginesUiState {
        if (state.isNonOwner) return CustomEnginesUiState()
        val cur = state.customEnginesState
        return if (cur.isBusy) {
            cur.copy(loading = false, saving = false, deletingId = "", testingId = "", error = "主机连接已断开，请重连后重试", secretClearNonce = cur.secretClearNonce + 1)
        } else {
            cur.copy(secretClearNonce = cur.secretClearNonce + 1)
        }
    }

    fun clearPendingOnClose(cur: CustomEnginesUiState): CustomEnginesUiState = cur.copy(
        loading = false, saving = false, deletingId = "", testingId = "",
        formTestResult = null, notice = "", error = "", secretClearNonce = cur.secretClearNonce + 1
    )

    fun clearAll(): CustomEnginesUiState = CustomEnginesUiState()
}
