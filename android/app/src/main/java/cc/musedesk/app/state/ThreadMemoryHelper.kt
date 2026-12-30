package cc.musedesk.app.state

import cc.musedesk.app.core.ThreadMemoryParser
import cc.musedesk.app.core.ThreadMemoryUiState
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for thread working memory (`US-03A16`).
 * Enforces Layer-4 `shared_scope` zero-ingestion guard.
 */
object ThreadMemoryHelper {

    fun isMemoryEnvelope(type: String): Boolean =
        type == "memory.state" || type == "memory.handoff.result"

    fun buildGetBody(threadId: String): JSONObject =
        JSONObject().put("threadId", threadId.trim())

    fun buildUpsertBody(
        threadId: String,
        slot: String,
        content: String,
        locked: Boolean,
        id: String = ""
    ): JSONObject {
        val body = JSONObject()
            .put("threadId", threadId.trim())
            .put("slot", slot.trim())
            .put("content", content.trim())
            .put("locked", locked)
        val cleanId = id.trim()
        if (cleanId.isNotEmpty()) body.put("id", cleanId)
        return body
    }

    fun buildDeleteBody(threadId: String, id: String): JSONObject =
        JSONObject().put("threadId", threadId.trim()).put("id", id.trim())

    fun buildToggleLockBody(threadId: String, id: String, locked: Boolean): JSONObject =
        JSONObject()
            .put("threadId", threadId.trim())
            .put("id", id.trim())
            .put("locked", locked)

    fun buildSetStatusBody(threadId: String, id: String, status: String): JSONObject =
        JSONObject()
            .put("threadId", threadId.trim())
            .put("id", id.trim())
            .put("status", if (status == "archived") "archived" else "active")

    fun buildHandoffBody(threadId: String): JSONObject =
        JSONObject().put("threadId", threadId.trim()).put("reason", "manual")

    fun buildSetAutoHandoffBody(threadId: String, enabled: Boolean): JSONObject =
        JSONObject().put("threadId", threadId.trim()).put("enabled", enabled)

    fun reduceMemoryEnvelope(
        state: MuseDeskUiState,
        type: String,
        body: JSONObject
    ): EnvelopeReduction {
        if (state.isSharedMember) return EnvelopeReduction(state)
        return when (type) {
            "memory.state" -> reduceMemoryState(state, body)
            "memory.handoff.result" -> reduceHandoffResult(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceMemoryState(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val snap = ThreadMemoryParser.parseSnapshot(body) ?: return EnvelopeReduction(state)
        val cur = state.threadMemory
        val nextMap = cur.byThreadId + (snap.threadId to snap)
        val stillLoading = cur.loading && cur.loadingThreadId.isNotBlank() && cur.loadingThreadId != snap.threadId
        val nextMem = cur.copy(
            byThreadId = nextMap,
            loading = stillLoading,
            loadingThreadId = if (stillLoading) cur.loadingThreadId else "",
            error = ""
        )
        return EnvelopeReduction(state.copy(threadMemory = nextMem))
    }

    private fun reduceHandoffResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val ok = body.optBoolean("ok", false)
        val tid = body.optString("threadId").trim()
        val err = body.optString("error").trim()
        val cur = state.threadMemory
        val embeddedState = body.optJSONObject("state")
        val snap = embeddedState?.let { ThreadMemoryParser.parseSnapshot(it, fallbackThreadId = tid) }
        val nextMap = if (snap != null) cur.byThreadId + (snap.threadId to snap) else cur.byThreadId
        val toast = if (ok) {
            "已保留重点，开启新一轮对话"
        } else {
            err.ifBlank { "整理记忆失败，请稍后重试" }
        }
        val nextMem = cur.copy(
            byThreadId = nextMap,
            handoffLoading = false,
            handoffThreadId = "",
            error = if (ok) "" else toast
        )
        return EnvelopeReduction(state.copy(threadMemory = nextMem, toastMessage = toast))
    }

    fun applyHandoffTimeout(state: MuseDeskUiState, threadId: String): MuseDeskUiState {
        val cur = state.threadMemory
        if (!cur.handoffLoading || cur.handoffThreadId != threadId) return state
        val msg = "整理超时，请检查主机状态后重试"
        return state.copy(
            threadMemory = cur.copy(handoffLoading = false, handoffThreadId = "", error = msg),
            toastMessage = msg
        )
    }

    fun clearAll(): ThreadMemoryUiState = ThreadMemoryUiState()
}
