package cc.musedesk.app.state

import cc.musedesk.app.core.FsEntryItem
import cc.musedesk.app.core.WorkspaceFilesSheetActions
import cc.musedesk.app.core.WorkspaceFilesState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.validateFilePreviewCandidate
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Timeout-guarded coordinator for `fs.list` / `fs.readFile` (Owner + `isolated_tenant`; Layer-3 blocks `shared_scope`).
 */
class WorkspaceFilesActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var listTimeoutJob: Job? = null
    private var readTimeoutJob: Job? = null
    val mediaSteps: MediaAndStepsActions = MediaAndStepsActions(scope, sendWs, uiState)
    val upload: WorkspaceUploadActions = WorkspaceUploadActions(scope, sendWs, uiState, onUploadSucceeded = { refresh() })

    fun cancelAllJobs() {
        listTimeoutJob?.cancel(); listTimeoutJob = null
        readTimeoutJob?.cancel(); readTimeoutJob = null
        mediaSteps.cancelAllJobs()
        upload.cancelAllJobs()
    }

    fun onSettled(type: String, stillLoading: Boolean, stillReading: Boolean) {
        if (type == "fs.list.result" && !stillLoading) { listTimeoutJob?.cancel(); listTimeoutJob = null }
        if (type == "fs.readFile.result" && !stillReading) { readTimeoutJob?.cancel(); readTimeoutJob = null }
        mediaSteps.onSettled(type)
        upload.onEnvelopeSettled(type)
    }

    fun openBrowser(workspaceRootPath: String): Boolean {
        if (uiState.value.isSharedMember) return false
        val cleanRoot = workspaceRootPath.trim()
        listTimeoutJob?.cancel(); listTimeoutJob = null
        readTimeoutJob?.cancel(); readTimeoutJob = null
        upload.cancelAllJobs()
        uiState.update {
            it.copy(
                filesState = WorkspaceFilesState(
                    sheetOpen = true,
                    currentPath = cleanRoot,
                    workspaceRootPath = cleanRoot,
                    showHidden = it.filesState.showHidden,
                    messageSteps = it.filesState.messageSteps
                )
            )
        }
        val listed = requestList(cleanRoot, pushHistory = false)
        if (uiState.value.isIsolatedTenant && uiState.value.wsState == WsConnState.CONNECTED) {
            sendWs("fs.shortcuts", "", "", JSONObject())
        }
        return listed
    }

    fun openDir(path: String): Boolean = if (uiState.value.isSharedMember) false else requestList(path.trim(), pushHistory = true)

    fun navigateUp(): Boolean {
        val st = uiState.value
        if (st.isSharedMember) return false
        val cur = st.filesState
        val target = cur.parentPath.ifBlank { cur.pathHistory.lastOrNull().orEmpty() }
        if (target.isBlank() || target == cur.currentPath) return false
        val nextHistory = if (cur.pathHistory.lastOrNull() == target) cur.pathHistory.dropLast(1) else cur.pathHistory
        uiState.update { it.copy(filesState = it.filesState.copy(pathHistory = nextHistory)) }
        return requestList(target, pushHistory = false)
    }

    fun toggleHidden(): Boolean {
        if (uiState.value.isSharedMember) return false
        uiState.update { it.copy(filesState = it.filesState.copy(showHidden = !it.filesState.showHidden)) }
        return requestList(uiState.value.filesState.currentPath, pushHistory = false)
    }

    fun refresh(): Boolean = if (uiState.value.isSharedMember) false else requestList(uiState.value.filesState.currentPath, pushHistory = false)

    fun readFile(entry: FsEntryItem): Boolean {
        val st = uiState.value
        if (st.isSharedMember || !st.filesState.sheetOpen) return false
        val rejectReason = validateFilePreviewCandidate(entry)
        if (rejectReason != null) {
            readTimeoutJob?.cancel(); readTimeoutJob = null
            uiState.update {
                it.copy(filesState = it.filesState.copy(
                    activeReadRequestId = "", previewPath = entry.path, previewName = entry.name,
                    previewExt = entry.ext, previewSize = entry.size, previewContent = "", reading = false, readError = rejectReason
                ))
            }
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法读取文件") }
            return false
        }
        val reqId = "fsr_${UUID.randomUUID().toString().take(10)}"
        readTimeoutJob?.cancel()
        uiState.update {
            it.copy(filesState = it.filesState.copy(
                activeReadRequestId = reqId, previewPath = entry.path, previewName = entry.name,
                previewExt = entry.ext, previewSize = entry.size, previewContent = "", reading = true, readError = ""
            ))
        }
        val sent = sendWs("fs.readFile", "", "", WorkspaceFilesReducer.buildReadFileBody(entry.path, reqId))
        if (!sent) {
            uiState.update { it.copy(filesState = it.filesState.copy(reading = false, readError = "主机未连接，读取请求未发出")) }
            return false
        }
        readTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { WorkspaceFilesReducer.applyReadTimeout(it, reqId) }
        }
        return true
    }

    fun closePreview() {
        readTimeoutJob?.cancel(); readTimeoutJob = null
        uiState.update {
            it.copy(filesState = it.filesState.copy(
                activeReadRequestId = "", previewPath = "", previewName = "",
                previewExt = "", previewSize = 0L, previewContent = "", reading = false, readError = ""
            ))
        }
    }

    fun closeBrowser() {
        listTimeoutJob?.cancel(); listTimeoutJob = null
        readTimeoutJob?.cancel(); readTimeoutJob = null
        mediaSteps.closeImagePreview()
        upload.cancelAllJobs()
        uiState.update { it.copy(filesState = WorkspaceFilesState(messageSteps = it.filesState.messageSteps)) }
    }

    private fun requestList(targetPath: String, pushHistory: Boolean): Boolean {
        val st = uiState.value
        val cur = st.filesState
        listTimeoutJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(filesState = it.filesState.copy(loading = false, listError = "主机未连接，无法浏览工作区文件")) }
            return false
        }
        val nextHistory = if (pushHistory && cur.currentPath.isNotBlank() && cur.currentPath != targetPath) {
            (cur.pathHistory + cur.currentPath).takeLast(12)
        } else cur.pathHistory
        uiState.update { it.copy(filesState = it.filesState.copy(sheetOpen = true, loading = true, listError = "", pathHistory = nextHistory)) }
        val sent = sendWs("fs.list", "", "", WorkspaceFilesReducer.buildListBody(targetPath, cur.workspaceRootPath, cur.showHidden))
        if (!sent) {
            uiState.update { it.copy(filesState = it.filesState.copy(loading = false, listError = "主机未连接，目录请求未发出")) }
            return false
        }
        listTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { WorkspaceFilesReducer.applyListTimeout(it) }
        }
        return true
    }

    fun asSheetActions(): WorkspaceFilesSheetActions = WorkspaceFilesSheetActions(
        onOpen = { openBrowser(it) }, onOpenDir = { openDir(it) }, onNavigateUp = { navigateUp() },
        onToggleHidden = { toggleHidden() }, onRefresh = { refresh() }, onReadFile = { readFile(it) },
        onReadImage = { mediaSteps.openWorkspaceImage(it.path, it.name) },
        onUploadUri = { ctx, uri -> upload.uploadFromUri(ctx, uri) },
        onCancelUpload = { upload.cancelUpload() },
        onClosePreview = ::closePreview, onCloseBrowser = ::closeBrowser
    )
}
