package cc.musedesk.app.state

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WorkspaceDocsState
import cc.musedesk.app.core.parseDocListResult
import cc.musedesk.app.core.parseDocReadResult
import cc.musedesk.app.core.sanitizeDocItemForMember
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for `US-03A10` workspace shared docs (`doc.list` / `doc.read`).
 * Delegated from [SearchAndSchedulesHelper.reduceAuxEnvelope] so [WsEnvelopeReducer] stays untouched.
 */
object WorkspaceDocsReducer {

    fun effectiveDocsWorkspaceId(selectedWorkspaceId: String): String {
        val clean = selectedWorkspaceId.trim()
        return when {
            clean.isEmpty() || clean.equals("ws_shared", ignoreCase = true) ->
                ProtocolParser.GENERAL_WORKSPACE_ID
            else -> clean
        }
    }

    fun buildDocListBody(workspaceId: String, query: String): JSONObject = JSONObject()
        .put("workspaceId", effectiveDocsWorkspaceId(workspaceId))
        .put("query", query.trim())

    fun buildDocReadBody(docId: String): JSONObject = JSONObject()
        .put("docId", docId.trim())

    fun reduceDocListResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val docs = parseDocListResult(body).map { sanitizeDocItemForMember(it, state.isSharedMember) }
        val cur = state.docsState
        val refreshedActive = cur.activeDocId.takeIf { it.isNotBlank() }?.let { id ->
            docs.firstOrNull { it.id == id } ?: cur.activeDoc
        }
        return EnvelopeReduction(
            state.copy(
                docsState = cur.copy(
                    docs = docs,
                    loading = false,
                    error = "",
                    activeDoc = refreshedActive
                )
            )
        )
    }

    fun reduceDocReadResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.docsState
        val parsed = parseDocReadResult(body)
        if (cur.activeDocId.isBlank() || parsed.docId != cur.activeDocId) {
            return EnvelopeReduction(state)
        }
        if (!parsed.ok) {
            return EnvelopeReduction(
                state.copy(
                    docsState = cur.copy(
                        reading = false,
                        readError = parsed.error.ifBlank { "读取文档失败，请稍后重试" }
                    )
                )
            )
        }
        val safeDoc = parsed.doc?.let { sanitizeDocItemForMember(it, state.isSharedMember) } ?: cur.activeDoc
        return EnvelopeReduction(
            state.copy(
                docsState = cur.copy(
                    activeDoc = safeDoc,
                    activeContent = parsed.content,
                    reading = false,
                    readError = ""
                )
            )
        )
    }

    fun applyDocListTimeout(state: MuseDeskUiState, expectedQuery: String): MuseDeskUiState {
        val cur = state.docsState
        if (!cur.loading || cur.query != expectedQuery) return state
        return state.copy(
            docsState = cur.copy(
                loading = false,
                error = "加载共享文档超时，请检查主机连接后重试"
            )
        )
    }

    fun applyDocReadTimeout(state: MuseDeskUiState, expectedDocId: String): MuseDeskUiState {
        val cur = state.docsState
        if (!cur.reading || cur.activeDocId != expectedDocId) return state
        return state.copy(
            docsState = cur.copy(
                reading = false,
                readError = "读取文档超时，请检查主机连接后重试"
            )
        )
    }

    fun clearDocsOnDisconnect(state: MuseDeskUiState): WorkspaceDocsState {
        val cur = state.docsState
        if (!cur.loading && !cur.reading) return cur
        return cur.copy(
            loading = false,
            error = if (cur.loading) "主机连接已断开，请重连后刷新" else cur.error,
            reading = false,
            readError = if (cur.reading) "主机连接已断开，请重连后重试" else cur.readError
        )
    }
}
