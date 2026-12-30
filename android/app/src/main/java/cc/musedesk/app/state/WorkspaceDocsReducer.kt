package cc.musedesk.app.state

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.SharedDocItem
import cc.musedesk.app.core.WorkspaceDocsState
import cc.musedesk.app.core.parseDocListResult
import cc.musedesk.app.core.parseDocReadResult
import cc.musedesk.app.core.parseDocSaveResult
import cc.musedesk.app.core.sanitizeDocItemForMember
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for workspace shared docs (`doc.list` / `doc.read` / `doc.save` / `doc.pin`).
 * Enforces workspace/query scope filtering on full-list broadcasts and Layer-4 `!isNonOwner` write guard.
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

    fun effectiveSaveWorkspaceId(selectedWorkspaceId: String): String {
        val clean = selectedWorkspaceId.trim()
        return when {
            clean.isEmpty() || clean.equals("all", ignoreCase = true) || clean.equals("ws_shared", ignoreCase = true) ->
                ProtocolParser.GENERAL_WORKSPACE_ID
            else -> clean
        }
    }

    fun buildDocListBody(workspaceId: String, query: String): JSONObject = JSONObject()
        .put("workspaceId", effectiveDocsWorkspaceId(workspaceId))
        .put("query", query.trim())

    fun buildDocReadBody(docId: String): JSONObject = JSONObject()
        .put("docId", docId.trim())

    fun buildDocSaveBody(workspaceId: String, title: String, content: String, pinned: Boolean): JSONObject = JSONObject()
        .put("workspaceId", effectiveSaveWorkspaceId(workspaceId))
        .put("title", title.trim())
        .put("content", content.trim())
        .put("pinned", pinned)

    fun buildDocPinBody(docId: String, pinned: Boolean): JSONObject = JSONObject()
        .put("docId", docId.trim())
        .put("pinned", pinned)

    fun filterDocsForCurrentScope(
        docs: List<SharedDocItem>,
        selectedWorkspaceId: String,
        query: String
    ): List<SharedDocItem> {
        val rawWs = selectedWorkspaceId.trim()
        val filterWs = rawWs.isNotEmpty() && !rawWs.equals("all", ignoreCase = true)
        val targetWs = if (filterWs) effectiveDocsWorkspaceId(rawWs) else ""
        val q = query.trim().lowercase()
        return docs.filter { d ->
            val wsOk = !filterWs || effectiveDocsWorkspaceId(d.workspaceId) == targetWs
            val qOk = q.isEmpty() || d.title.lowercase().contains(q) || d.summary.lowercase().contains(q)
            wsOk && qOk
        }
    }

    fun reduceDocListResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val rawDocs = parseDocListResult(body).map { sanitizeDocItemForMember(it, state.isNonOwner) }
        val cur = state.docsState
        val docs = if (state.isNonOwner) {
            rawDocs
        } else {
            // Preserve server FTS body-content matches on normal doc.list; apply local query filter on unfiltered doc.pin broadcasts.
            val localQuery = if (cur.pinningDocIds.isNotEmpty()) cur.query else ""
            filterDocsForCurrentScope(rawDocs, state.selectedWorkspaceId, localQuery)
        }
        val refreshedActive = cur.activeDocId.takeIf { it.isNotBlank() }?.let { id ->
            rawDocs.firstOrNull { it.id == id } ?: cur.activeDoc
        }
        return EnvelopeReduction(
            state.copy(
                docsState = cur.copy(
                    docs = docs,
                    loading = false,
                    error = "",
                    activeDoc = refreshedActive,
                    pinningDocIds = emptySet()
                )
            )
        )
    }

    fun reduceDocSaveResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.docsState
        val parsed = parseDocSaveResult(body)
        if (!parsed.ok) {
            val msg = parsed.error.ifBlank { "保存共享文档失败，请稍后重试" }
            return EnvelopeReduction(
                state.copy(
                    docsState = cur.copy(saving = false, saveError = msg),
                    toastMessage = msg
                )
            )
        }
        val nextDocs = parsed.docs?.let { filterDocsForCurrentScope(it, state.selectedWorkspaceId, cur.query) } ?: cur.docs
        val refreshedActive = cur.activeDocId.takeIf { it.isNotBlank() }?.let { id ->
            parsed.docs?.firstOrNull { it.id == id } ?: cur.activeDoc
        }
        return EnvelopeReduction(
            state.copy(
                docsState = cur.copy(
                    docs = nextDocs,
                    activeDoc = refreshedActive,
                    saving = false,
                    saveError = "",
                    saveSuccessNonce = cur.saveSuccessNonce + 1
                ),
                toastMessage = "已保存共享文档"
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
        val safeDoc = parsed.doc?.let { sanitizeDocItemForMember(it, state.isNonOwner) } ?: cur.activeDoc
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
        return state.copy(docsState = cur.copy(loading = false, error = "加载共享文档超时，请检查主机连接后重试"))
    }

    fun applyDocReadTimeout(state: MuseDeskUiState, expectedDocId: String): MuseDeskUiState {
        val cur = state.docsState
        if (!cur.reading || cur.activeDocId != expectedDocId) return state
        return state.copy(docsState = cur.copy(reading = false, readError = "读取文档超时，请检查主机连接后重试"))
    }

    fun applyDocSaveTimeout(state: MuseDeskUiState): MuseDeskUiState {
        val cur = state.docsState
        if (!cur.saving) return state
        val msg = "保存文档超时，请检查主机连接后重试"
        return state.copy(docsState = cur.copy(saving = false, saveError = msg), toastMessage = msg)
    }

    fun clearDocsOnDisconnect(state: MuseDeskUiState): WorkspaceDocsState {
        val cur = state.docsState
        if (!cur.loading && !cur.reading && !cur.saving && cur.pinningDocIds.isEmpty()) return cur
        return cur.copy(
            loading = false,
            error = if (cur.loading) "主机连接已断开，请重连后刷新" else cur.error,
            reading = false,
            readError = if (cur.reading) "主机连接已断开，请重连后重试" else cur.readError,
            saving = false,
            saveError = if (cur.saving) "主机连接已断开，请重连后重试" else cur.saveError,
            pinningDocIds = emptySet()
        )
    }
}
