package cc.musedesk.app.state

import org.json.JSONArray
import org.json.JSONObject

data class EngineOption(
    val id: String,
    val displayName: String,
    val isBuiltin: Boolean,
    val loggedIn: Boolean = true
)

/**
 * Pure protocol builders, engine isolation filters, and envelope reducers for
 * Wave 7A (`US-03A18`: stop turn, clear thread, switch engine, set permission).
 * Enforces Layer-4 `shared_scope` zero-ingestion guard & `isolated_tenant` built-in CLI stripping.
 */
object AgentControlHelper {

    val BUILTIN_CLI_ENGINES: Set<String> = setOf(
        "claude", "codex", "antigravity", "gemini", "opencode", "kimi"
    )

    val PERMISSION_OPTIONS: List<Pair<String, String>> = listOf(
        "auto" to "全自动",
        "ask" to "高危先审批",
        "readonly" to "只读规划"
    )

    private val VALID_PERMISSIONS: Set<String> = setOf("auto", "ask", "readonly")

    fun isValidPermissionMode(mode: String): Boolean = VALID_PERMISSIONS.contains(mode.trim())

    fun normalizePermissionMode(raw: String): String {
        val clean = raw.trim().lowercase()
        return if (VALID_PERMISSIONS.contains(clean)) clean else "auto"
    }

    fun isBuiltinEngineId(engineId: String): Boolean =
        BUILTIN_CLI_ENGINES.contains(engineId.trim().lowercase())

    fun visibleEnginesForState(state: MuseDeskUiState): List<EngineOption> {
        if (state.isSharedMember) return emptyList()
        if (state.isIsolatedTenant) {
            return state.availableEngines.filter { !it.isBuiltin && !isBuiltinEngineId(it.id) }
        }
        return state.availableEngines
    }

    fun buildInterruptBody(threadId: String): JSONObject =
        JSONObject().put("threadId", threadId.trim())

    fun buildClearThreadBody(threadId: String): JSONObject =
        JSONObject().put("threadId", threadId.trim())

    fun buildQueueSteerBody(): JSONObject = JSONObject()

    fun buildQueueRemoveBody(messageId: String): JSONObject =
        JSONObject().put("messageId", messageId.trim())

    fun buildQueueClearBody(): JSONObject = JSONObject()

    fun reduceThreadQueueUpdated(state: MuseDeskUiState, body: JSONObject, envThreadId: String = ""): EnvelopeReduction {
        val tid = body.optString("threadId", envThreadId).trim()
        if (tid.isEmpty()) return EnvelopeReduction(state)
        val items = cc.musedesk.app.core.ProtocolParser.parseQueuedMessages(body.optJSONArray("items"))
        val nextThreads = state.threads.map { th -> if (th.id == tid) th.copy(queuedMessages = items) else th }
        return EnvelopeReduction(state.copy(threads = nextThreads))
    }

    fun buildSwitchEngineBody(agentId: String, engine: String): JSONObject =
        JSONObject().put("agentId", agentId.trim()).put("engine", engine.trim())

    fun buildSetPermissionBody(agentId: String, permissionMode: String): JSONObject {
        val mode = permissionMode.trim().lowercase()
        require(isValidPermissionMode(mode)) { "Invalid permissionMode: $permissionMode" }
        return JSONObject().put("agentId", agentId.trim()).put("permissionMode", mode)
    }

    fun reduceControlEnvelope(
        state: MuseDeskUiState,
        type: String,
        body: JSONObject
    ): EnvelopeReduction {
        if (state.isSharedMember) return EnvelopeReduction(state)
        return when (type) {
            "thread.cleared" -> reduceThreadCleared(state, body)
            "engines.list.result" -> reduceEnginesListResult(state, body)
            "host.capabilities" -> reduceHostCapabilities(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceThreadCleared(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val tid = body.optString("threadId", "").trim()
        if (tid.isEmpty()) return EnvelopeReduction(state)
        val nextThreads = state.threads.map { th ->
            if (th.id == tid) {
                th.copy(
                    messages = emptyList(),
                    totalMessages = 0,
                    hasMoreBefore = false,
                    lastMessageId = 0L,
                    lastMessageFrom = "",
                    lastMessagePreview = "",
                    runStatus = "idle",
                    typingAgentIds = emptyList(),
                    queuedMessages = emptyList()
                )
            } else th
        }
        return EnvelopeReduction(state.copy(threads = nextThreads, toastMessage = "已清空当前对话"))
    }

    private fun reduceEnginesListResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (!body.optBoolean("ok", true)) return EnvelopeReduction(state)
        val out = LinkedHashMap<String, EngineOption>()
        if (!state.isIsolatedTenant) {
            parseEngineArray(body.optJSONArray("builtinEngines"), isBuiltinDefault = true).forEach { opt ->
                if (opt.loggedIn) out[opt.id] = opt
            }
        }
        parseEngineArray(body.optJSONArray("customEngines"), isBuiltinDefault = false).forEach { opt ->
            if (state.isIsolatedTenant && (opt.isBuiltin || isBuiltinEngineId(opt.id))) return@forEach
            if (opt.loggedIn) out[opt.id] = opt
        }
        return EnvelopeReduction(state.copy(availableEngines = out.values.toList()))
    }

    private fun reduceHostCapabilities(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val arr = body.optJSONArray("engines") ?: return EnvelopeReduction(state)
        val parsed = parseEngineArray(arr, isBuiltinDefault = false)
            .filter { opt ->
                if (!opt.loggedIn) return@filter false
                if (state.isIsolatedTenant) !opt.isBuiltin && !isBuiltinEngineId(opt.id) else true
            }
        if (parsed.isEmpty()) return EnvelopeReduction(state)
        val merged = LinkedHashMap<String, EngineOption>()
        state.availableEngines.forEach { merged[it.id] = it }
        parsed.forEach { merged[it.id] = it }
        return EnvelopeReduction(state.copy(availableEngines = merged.values.toList()))
    }

    private fun parseEngineArray(arr: JSONArray?, isBuiltinDefault: Boolean): List<EngineOption> {
        if (arr == null) return emptyList()
        val out = ArrayList<EngineOption>(arr.length())
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val id = obj.optString("id", obj.optString("engine", "")).trim()
            if (id.isEmpty()) continue
            val enabled = obj.optBoolean("enabled", true)
            val loggedIn = obj.optBoolean("loggedIn", obj.optBoolean("installed", true))
            val isBuiltin = isBuiltinDefault || isBuiltinEngineId(id)
            val label = obj.optString("displayName", id).trim().ifEmpty { id }
            out.add(EngineOption(id = id, displayName = label, isBuiltin = isBuiltin, loggedIn = enabled && loggedIn))
        }
        return out
    }
}
