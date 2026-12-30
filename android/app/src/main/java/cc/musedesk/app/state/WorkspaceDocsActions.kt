package cc.musedesk.app.state

import cc.musedesk.app.core.WorkspaceDocsState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.sanitizeDocItemForMember
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Debounced `doc.list` and 6s-timeout-guarded `doc.read` coroutine coordinator for `US-03A10`.
 */
internal class WorkspaceDocsActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var listDebounceJob: Job? = null
    private var listTimeoutJob: Job? = null
    private var readTimeoutJob: Job? = null

    fun cancelAllJobs() {
        listDebounceJob?.cancel(); listDebounceJob = null
        listTimeoutJob?.cancel(); listTimeoutJob = null
        readTimeoutJob?.cancel(); readTimeoutJob = null
    }

    fun onDocListSettled() {
        listTimeoutJob?.cancel()
        listTimeoutJob = null
    }

    fun onDocReadSettled(stillReading: Boolean) {
        if (!stillReading) {
            readTimeoutJob?.cancel()
            readTimeoutJob = null
        }
    }

    fun loadWorkspaceDocs(query: String = "") {
        listDebounceJob?.cancel()
        listTimeoutJob?.cancel()
        val st = uiState.value
        val prevQuery = st.docsState.query
        val wsId = WorkspaceDocsReducer.effectiveDocsWorkspaceId(st.selectedWorkspaceId)
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update {
                it.copy(
                    docsState = it.docsState.copy(
                        query = query,
                        loading = false,
                        error = "主机未连接，无法获取当前空间共享文档"
                    )
                )
            }
            return
        }
        val shouldDebounce = query.isNotEmpty() || prevQuery.isNotEmpty()
        uiState.update {
            it.copy(docsState = it.docsState.copy(query = query, loading = true, error = ""))
        }
        listDebounceJob = scope.launch {
            if (shouldDebounce) delay(200L)
            val cur = uiState.value
            if (cur.wsState != WsConnState.CONNECTED || cur.docsState.query != query) return@launch
            val sent = sendWs("doc.list", "", "", WorkspaceDocsReducer.buildDocListBody(wsId, query))
            if (!sent) {
                uiState.update {
                    it.copy(docsState = it.docsState.copy(loading = false, error = "主机未连接，无法获取文档列表"))
                }
                return@launch
            }
            listTimeoutJob = scope.launch {
                delay(6_000L)
                uiState.update { WorkspaceDocsReducer.applyDocListTimeout(it, query) }
            }
        }
    }

    fun readWorkspaceDoc(docId: String) {
        val cleanId = docId.trim()
        if (cleanId.isEmpty()) return
        readTimeoutJob?.cancel()
        val st = uiState.value
        val previewDoc = st.docsState.docs.firstOrNull { it.id == cleanId }
            ?.let { sanitizeDocItemForMember(it, st.isSharedMember) }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update {
                it.copy(
                    docsState = it.docsState.copy(
                        activeDocId = cleanId,
                        activeDoc = previewDoc,
                        activeContent = "",
                        reading = false,
                        readError = "主机未连接，无法读取文档内容"
                    )
                )
            }
            return
        }
        uiState.update {
            it.copy(
                docsState = it.docsState.copy(
                    activeDocId = cleanId,
                    activeDoc = previewDoc,
                    activeContent = "",
                    reading = true,
                    readError = ""
                )
            )
        }
        val sent = sendWs("doc.read", "", "", WorkspaceDocsReducer.buildDocReadBody(cleanId))
        if (!sent) {
            uiState.update {
                it.copy(docsState = it.docsState.copy(reading = false, readError = "主机未连接，读取请求未发出"))
            }
            return
        }
        readTimeoutJob = scope.launch {
            delay(6_000L)
            uiState.update { WorkspaceDocsReducer.applyDocReadTimeout(it, cleanId) }
        }
    }

    fun closeWorkspaceDoc() {
        readTimeoutJob?.cancel()
        readTimeoutJob = null
        uiState.update {
            it.copy(
                docsState = it.docsState.copy(
                    activeDocId = "",
                    activeDoc = null,
                    activeContent = "",
                    reading = false,
                    readError = ""
                )
            )
        }
    }

    fun resetState() {
        cancelAllJobs()
        uiState.update { it.copy(docsState = WorkspaceDocsState()) }
    }
}
