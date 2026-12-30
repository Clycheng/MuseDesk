package cc.musedesk.app.state

import cc.musedesk.app.core.ArchiveSessionsState
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.parseArchiveAdoptResult
import cc.musedesk.app.core.parseArchiveListResult
import cc.musedesk.app.core.parseArchivePreviewResult
import org.json.JSONObject

/**
 * Pure Owner-only (`!state.isNonOwner`) payload builders and reducers for
 * `archive.scan` / `archive.list` / `archive.preview` / `archive.adopt` (`US-03A26`).
 */
object ArchiveSessionsReducer {

    fun buildListBody(workspaceId: String = "all", engine: String = "all", query: String = ""): JSONObject =
        JSONObject()
            .put("workspaceId", workspaceId.trim().ifEmpty { "all" })
            .put("engine", engine.trim().lowercase().ifEmpty { "all" })
            .put("query", query.trim())

    fun buildPreviewBody(sessionId: String): JSONObject =
        JSONObject().put("sessionId", sessionId.trim())

    fun buildAdoptBody(sessionId: String, targetEngine: String, mode: String): JSONObject =
        JSONObject()
            .put("sessionId", sessionId.trim())
            .put("targetEngine", targetEngine.trim().lowercase())
            .put("mode", if (mode.trim().lowercase() == "handoff") "handoff" else "native")

    fun reduceArchiveEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "archive.list.result" -> reduceListResult(state, body)
            "archive.preview.result" -> reducePreviewResult(state, body)
            "archive.adopt.result" -> reduceAdoptResult(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    fun reduceListResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val parsed = parseArchiveListResult(body)
        val cur = state.archiveState
        val wasScanning = cur.scanning
        return EnvelopeReduction(
            state.copy(
                archiveState = cur.copy(
                    loaded = true, loading = false, scanning = false,
                    engineFilter = if (wasScanning) "all" else cur.engineFilter,
                    query = if (wasScanning) "" else cur.query,
                    sessions = parsed.sessions, stats = parsed.stats, error = ""
                ),
                toastMessage = if (wasScanning) "扫描完成，共发现 ${parsed.sessions.size} 条历史会话" else state.toastMessage
            )
        )
    }

    fun reducePreviewResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val parsed = parseArchivePreviewResult(body)
        val cur = state.archiveState
        if (cur.activeSessionId.isBlank() || parsed.sessionId != cur.activeSessionId) return EnvelopeReduction(state)
        return EnvelopeReduction(
            state.copy(
                archiveState = cur.copy(
                    previewLoading = false,
                    previewError = if (parsed.ok) "" else parsed.error.ifBlank { "读取历史会话预览失败" },
                    previewMessages = if (parsed.ok) parsed.messages else emptyList()
                )
            )
        )
    }

    fun reduceAdoptResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val parsed = parseArchiveAdoptResult(body)
        val cur = state.archiveState
        if (!parsed.ok) {
            val msg = parsed.error.ifBlank { "认领历史会话失败，请稍后重试" }
            return EnvelopeReduction(state.copy(archiveState = cur.copy(adoptingSessionId = "", adoptError = msg), toastMessage = msg))
        }
        val newAgent = ProtocolParser.parseSingleAgent(parsed.agentJson)
        val nextAgents = if (newAgent == null) state.agents
        else if (state.agents.any { it.id == newAgent.id }) state.agents.map { if (it.id == newAgent.id) newAgent else it }
        else state.agents + newAgent
        val adminIds = nextAgents.filter { it.isPlatformAdmin }.map { it.id }.toSet()
        val newThread = ProtocolParser.parseSingleThread(parsed.threadJson, adminIds)
        val nextThreads = if (newThread == null) state.threads
        else if (state.threads.any { it.id == newThread.id }) state.threads.map { if (it.id == newThread.id) newThread else it }
        else listOf(newThread) + state.threads
        val adoptedThreadId = newThread?.id.orEmpty()
        val nextSessions = if (parsed.sessionId.isNotEmpty() && adoptedThreadId.isNotEmpty()) {
            cur.sessions.map { s -> if (s.id == parsed.sessionId) s.copy(adoptedThreadId = adoptedThreadId) else s }
        } else cur.sessions
        return EnvelopeReduction(
            state.copy(
                agents = nextAgents,
                threads = nextThreads,
                archiveState = cur.copy(
                    sessions = nextSessions, adoptingSessionId = "", adoptError = "",
                    lastAdoptedThreadId = adoptedThreadId, adoptSuccessNonce = cur.adoptSuccessNonce + 1
                ),
                toastMessage = "已接管历史会话"
            )
        )
    }

    fun applyListTimeout(state: MuseDeskUiState, expectedSeq: Int): MuseDeskUiState {
        val cur = state.archiveState
        if (cur.listSeq != expectedSeq || (!cur.loading && !cur.scanning)) return state
        return state.copy(archiveState = cur.copy(loading = false, scanning = false, error = "获取历史会话超时，请检查主机连接后重试"))
    }

    fun applyPreviewTimeout(state: MuseDeskUiState, expectedSessionId: String): MuseDeskUiState {
        val cur = state.archiveState
        if (cur.activeSessionId != expectedSessionId || !cur.previewLoading) return state
        return state.copy(archiveState = cur.copy(previewLoading = false, previewError = "加载预览超时，请稍后重试"))
    }

    fun applyAdoptTimeout(state: MuseDeskUiState, expectedSessionId: String): MuseDeskUiState {
        val cur = state.archiveState
        if (cur.adoptingSessionId != expectedSessionId) return state
        val msg = "认领会话超时，请检查主机连接后重试"
        return state.copy(archiveState = cur.copy(adoptingSessionId = "", adoptError = msg), toastMessage = msg)
    }

    fun clearPreview(cur: ArchiveSessionsState): ArchiveSessionsState = cur.copy(
        activeSessionId = "", previewLoading = false, previewError = "",
        previewMessages = emptyList(), adoptingSessionId = "", adoptError = ""
    )

    fun clearOnDisconnect(state: MuseDeskUiState): ArchiveSessionsState {
        val cur = state.archiveState
        val hadPending = cur.loading || cur.scanning || cur.previewLoading || cur.adoptingSessionId.isNotEmpty()
        return cur.copy(
            loading = false, scanning = false, previewLoading = false, adoptingSessionId = "",
            error = if (hadPending) "主机连接已断开，请重连后重试" else cur.error,
            previewError = if (cur.previewLoading) "主机连接已断开，请重连后重试" else cur.previewError,
            adoptError = if (cur.adoptingSessionId.isNotEmpty()) "主机连接已断开，请重连后重试" else cur.adoptError
        )
    }

    fun clearAll(): ArchiveSessionsState = ArchiveSessionsState()
}
