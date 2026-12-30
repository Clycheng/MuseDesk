package cc.musedesk.app.state

import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

data class ArchiveSheetActions(
    val onList: (engine: String, query: String) -> Unit,
    val onScan: () -> Unit,
    val onOpenPreview: (sessionId: String) -> Unit,
    val onClosePreview: () -> Unit,
    val onAdopt: (sessionId: String, targetEngine: String, mode: String) -> Unit,
    val onCloseSheet: () -> Unit
)

/**
 * Owner-only (`!state.isNonOwner`) coordinator for `archive.scan` / `archive.list` /
 * `archive.preview` / `archive.adopt` (`US-03A26`).
 */
class ArchiveSessionsActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var listTimeoutJob: Job? = null
    private var previewTimeoutJob: Job? = null
    private var adoptTimeoutJob: Job? = null

    fun cancelAllJobs() {
        listTimeoutJob?.cancel(); listTimeoutJob = null
        previewTimeoutJob?.cancel(); previewTimeoutJob = null
        adoptTimeoutJob?.cancel(); adoptTimeoutJob = null
    }

    fun listSessions(engine: String = "all", query: String = ""): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val cleanEng = engine.trim().lowercase().ifEmpty { "all" }
        val cleanQ = query.trim()
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(archiveState = it.archiveState.copy(loading = false, engineFilter = cleanEng, query = cleanQ, error = "主机未连接，无法获取历史会话")) }
            return false
        }
        if (!sendWs("archive.list", "", "", ArchiveSessionsReducer.buildListBody("all", cleanEng, cleanQ))) {
            uiState.update { it.copy(archiveState = it.archiveState.copy(loading = false, error = "主机未连接，请求未发出")) }
            return false
        }
        val nextSeq = st.archiveState.listSeq + 1
        listTimeoutJob?.cancel()
        uiState.update { it.copy(archiveState = it.archiveState.copy(loading = true, listSeq = nextSeq, engineFilter = cleanEng, query = cleanQ, error = "")) }
        listTimeoutJob = scope.launch { delay(15_000L); uiState.update { ArchiveSessionsReducer.applyListTimeout(it, nextSeq) } }
        return true
    }

    fun scanSessions(): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.archiveState.scanning) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法扫描本机历史会话") }
            return false
        }
        if (!sendWs("archive.scan", "", "", JSONObject())) {
            uiState.update { it.copy(toastMessage = "主机未连接，扫描请求未发出") }
            return false
        }
        val nextSeq = st.archiveState.listSeq + 1
        listTimeoutJob?.cancel()
        uiState.update { it.copy(archiveState = it.archiveState.copy(scanning = true, loading = false, listSeq = nextSeq, error = "")) }
        listTimeoutJob = scope.launch { delay(15_000L); uiState.update { ArchiveSessionsReducer.applyListTimeout(it, nextSeq) } }
        return true
    }

    fun previewSession(sessionId: String): Boolean {
        val st = uiState.value
        val cleanId = sessionId.trim()
        if (st.isNonOwner || cleanId.isEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法预览历史会话") }
            return false
        }
        if (!sendWs("archive.preview", "", "", ArchiveSessionsReducer.buildPreviewBody(cleanId))) {
            uiState.update { it.copy(toastMessage = "主机未连接，预览请求未发出") }
            return false
        }
        previewTimeoutJob?.cancel()
        uiState.update {
            it.copy(archiveState = it.archiveState.copy(activeSessionId = cleanId, previewLoading = true, previewError = "", previewMessages = emptyList(), adoptError = ""))
        }
        previewTimeoutJob = scope.launch { delay(10_000L); uiState.update { ArchiveSessionsReducer.applyPreviewTimeout(it, cleanId) } }
        return true
    }

    fun closePreview() {
        previewTimeoutJob?.cancel(); previewTimeoutJob = null
        adoptTimeoutJob?.cancel(); adoptTimeoutJob = null
        uiState.update { it.copy(archiveState = ArchiveSessionsReducer.clearPreview(it.archiveState)) }
    }

    fun adoptSession(sessionId: String, targetEngine: String, mode: String): Boolean {
        val st = uiState.value
        val cleanId = sessionId.trim()
        val cleanEng = targetEngine.trim().lowercase()
        val cleanMode = if (mode.trim().lowercase() == "handoff") "handoff" else "native"
        if (st.isNonOwner || cleanId.isEmpty() || cleanEng.isEmpty() || st.archiveState.adoptingSessionId.isNotEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法认领历史会话") }
            return false
        }
        if (!sendWs("archive.adopt", "", "", ArchiveSessionsReducer.buildAdoptBody(cleanId, cleanEng, cleanMode))) {
            uiState.update { it.copy(toastMessage = "主机未连接，认领请求未发出") }
            return false
        }
        adoptTimeoutJob?.cancel()
        uiState.update { it.copy(archiveState = it.archiveState.copy(adoptingSessionId = cleanId, adoptError = "")) }
        adoptTimeoutJob = scope.launch { delay(15_000L); uiState.update { ArchiveSessionsReducer.applyAdoptTimeout(it, cleanId) } }
        return true
    }

    fun closeSheet() {
        cancelAllJobs()
        uiState.update { it.copy(archiveState = ArchiveSessionsReducer.clearPreview(it.archiveState).copy(loading = false, scanning = false, error = "")) }
    }

    fun asSheetActions(): ArchiveSheetActions = ArchiveSheetActions(
        onList = { eng, q -> listSessions(eng, q) },
        onScan = { scanSessions() },
        onOpenPreview = { sid -> previewSession(sid) },
        onClosePreview = { closePreview() },
        onAdopt = { sid, eng, mode -> adoptSession(sid, eng, mode) },
        onCloseSheet = { closeSheet() }
    )
}
