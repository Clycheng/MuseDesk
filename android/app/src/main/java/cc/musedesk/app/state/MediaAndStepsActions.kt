package cc.musedesk.app.state

import androidx.compose.runtime.staticCompositionLocalOf
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.ImagePreviewEntry
import cc.musedesk.app.core.ImagePreviewSource
import cc.musedesk.app.core.ImagePreviewState
import cc.musedesk.app.core.MessageAttachmentItem
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.isSafeAttachmentId
import cc.musedesk.app.core.messageStepsKey
import cc.musedesk.app.core.parseStepsLogEntries
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

val LocalMediaAndStepsActions = staticCompositionLocalOf<MediaAndStepsActions?> { null }

/** Timeout-guarded coordinator for `message.steps.fetch`, `fs.readImage`, and `attachment.read` (`US-03A39`). */
class MediaAndStepsActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    val genesis: AgentGenesisActions = AgentGenesisActions(scope, sendWs, uiState)
    val tasks: WorkspaceTaskActions = WorkspaceTaskActions(scope, sendWs, uiState)
    val drafts: DraftPlanActions = DraftPlanActions(scope, sendWs, uiState)
    val evals: EvalCenterActions = EvalCenterActions(scope, sendWs, uiState)
    val orgGov: OrgGovernanceActions = OrgGovernanceActions(scope, sendWs, uiState)
    private val stepJobs = mutableMapOf<String, Job>()
    private var previewTimeoutJob: Job? = null

    fun cancelAllJobs() {
        stepJobs.values.forEach { it.cancel() }
        stepJobs.clear()
        previewTimeoutJob?.cancel(); previewTimeoutJob = null
        genesis.cancelAllJobs()
        tasks.cancelAllJobs()
        drafts.cancelAllJobs()
        evals.cancelAllJobs()
        orgGov.cancelAllJobs()
    }

    fun onSettled(type: String) {
        if ((type == "fs.readImage.result" || type == "attachment.read.result") && !uiState.value.filesState.imagePreview.loading) {
            previewTimeoutJob?.cancel(); previewTimeoutJob = null
        } else if (type == "message.steps.result") {
            val active = uiState.value.filesState.messageSteps.loadingKeys
            stepJobs.keys.filter { it !in active }.forEach { k -> stepJobs.remove(k)?.cancel() }
        } else {
            genesis.onSettled(type)
            tasks.onSettled(type)
            drafts.onSettled(type)
            evals.onSettled(type)
            orgGov.onSettled(type)
        }
    }

    fun toggleOrFetchSteps(threadId: String, msg: ChatMessageItem): Boolean {
        val cleanTid = threadId.trim()
        if (cleanTid.isEmpty() || msg.dbId <= 0L) return false
        val key = messageStepsKey(cleanTid, msg.dbId)
        val curSteps = uiState.value.filesState.messageSteps
        if (key in curSteps.expandedKeys) {
            uiState.update { it.copy(filesState = it.filesState.copy(messageSteps = it.filesState.messageSteps.copy(expandedKeys = it.filesState.messageSteps.expandedKeys - key))) }
            return true
        }
        if (curSteps.stepsByKey.containsKey(key)) {
            uiState.update {
                val ms = it.filesState.messageSteps
                it.copy(filesState = it.filesState.copy(messageSteps = ms.copy(expandedKeys = ms.expandedKeys + key, errorByKey = ms.errorByKey - key)))
            }
            return true
        }
        if (msg.stepsRaw.isNotBlank()) {
            val inlineEntries = parseStepsLogEntries(msg.stepsRaw)
            if (inlineEntries.isNotEmpty()) {
                uiState.update {
                    val ms = it.filesState.messageSteps
                    it.copy(filesState = it.filesState.copy(messageSteps = ms.copy(expandedKeys = ms.expandedKeys + key, stepsByKey = ms.stepsByKey + (key to inlineEntries), errorByKey = ms.errorByKey - key)))
                }
                return true
            }
        }
        return fetchMessageSteps(cleanTid, msg.dbId)
    }

    fun fetchMessageSteps(threadId: String, dbId: Long): Boolean {
        val st = uiState.value
        val cleanTid = threadId.trim()
        if (cleanTid.isEmpty() || dbId <= 0L || st.threads.none { it.id == cleanTid }) return false
        val key = messageStepsKey(cleanTid, dbId)
        if (key in st.filesState.messageSteps.loadingKeys) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法加载执行轨迹") }
            return false
        }
        val reqId = "stp_${UUID.randomUUID().toString().take(10)}"
        val body = MediaAndStepsReducer.buildMessageStepsBody(reqId, cleanTid, dbId) ?: return false
        if (!sendWs("message.steps.fetch", cleanTid, "", body)) {
            uiState.update { it.copy(toastMessage = "主机未连接，轨迹请求未发出") }
            return false
        }
        stepJobs.remove(key)?.cancel()
        uiState.update {
            val ms = it.filesState.messageSteps
            it.copy(filesState = it.filesState.copy(messageSteps = ms.copy(loadingKeys = ms.loadingKeys + key, activeRequestByKey = ms.activeRequestByKey + (key to reqId), errorByKey = ms.errorByKey - key)))
        }
        stepJobs[key] = scope.launch {
            delay(10_000L)
            uiState.update { MediaAndStepsReducer.applyStepsTimeout(it, key, reqId) }
        }
        return true
    }

    fun openWorkspaceImage(path: String, name: String, gallery: List<ImagePreviewEntry> = emptyList(), index: Int = 0): Boolean {
        val st = uiState.value
        if (st.isSharedMember) return false
        val cleanPath = path.trim()
        if (cleanPath.isEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法预览工作区图片") }
            return false
        }
        val reqId = "img_${UUID.randomUUID().toString().take(10)}"
        val body = MediaAndStepsReducer.buildFsReadImageBody(cleanPath, reqId) ?: return false
        val safeIdx = if (gallery.isEmpty()) 0 else index.coerceIn(0, gallery.lastIndex)
        previewTimeoutJob?.cancel()
        uiState.update {
            it.copy(filesState = it.filesState.copy(imagePreview = ImagePreviewState(open = true, source = ImagePreviewSource.WORKSPACE_FILE, requestId = reqId, title = name.trim().ifEmpty { cleanPath.substringAfterLast('/') }, loading = true, gallery = gallery, currentIndex = safeIdx)))
        }
        if (!sendWs("fs.readImage", "", "", body)) {
            uiState.update { it.copy(filesState = it.filesState.copy(imagePreview = it.filesState.imagePreview.copy(loading = false, error = "主机未连接，图片请求未发出"))) }
            return false
        }
        previewTimeoutJob = scope.launch {
            delay(12_000L)
            uiState.update { MediaAndStepsReducer.applyImagePreviewTimeout(it, expectedRequestId = reqId) }
        }
        return true
    }

    fun openChatAttachment(threadId: String, attachment: MessageAttachmentItem, gallery: List<ImagePreviewEntry> = emptyList(), index: Int = 0): Boolean {
        val st = uiState.value
        val cleanId = attachment.id.trim()
        if (!isSafeAttachmentId(cleanId)) return false
        val thread = st.threads.firstOrNull { it.id == threadId.trim() } ?: return false
        if (thread.messages.none { m -> m.attachments.any { it.id.trim() == cleanId } }) return false
        val safeIdx = if (gallery.isEmpty()) 0 else index.coerceIn(0, gallery.lastIndex)
        val inlineDataUrl = attachment.previewUrl.trim()
        if (inlineDataUrl.startsWith("data:image/", ignoreCase = true)) {
            previewTimeoutJob?.cancel(); previewTimeoutJob = null
            uiState.update {
                it.copy(filesState = it.filesState.copy(imagePreview = ImagePreviewState(open = true, source = ImagePreviewSource.CHAT_ATTACHMENT, attachmentId = cleanId, title = attachment.name.trim().ifEmpty { cleanId }, mimeType = attachment.mimeType.trim(), dataUrl = inlineDataUrl, loading = false, gallery = gallery, currentIndex = safeIdx)))
            }
            return true
        }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法加载附件") }
            return false
        }
        val body = MediaAndStepsReducer.buildAttachmentReadBody(cleanId) ?: return false
        previewTimeoutJob?.cancel()
        uiState.update {
            it.copy(filesState = it.filesState.copy(imagePreview = ImagePreviewState(open = true, source = ImagePreviewSource.CHAT_ATTACHMENT, attachmentId = cleanId, title = attachment.name.trim().ifEmpty { cleanId }, mimeType = attachment.mimeType.trim(), loading = true, gallery = gallery, currentIndex = safeIdx)))
        }
        if (!sendWs("attachment.read", "", "", body)) {
            uiState.update { it.copy(filesState = it.filesState.copy(imagePreview = it.filesState.imagePreview.copy(loading = false, error = "主机未连接，附件请求未发出"))) }
            return false
        }
        previewTimeoutJob = scope.launch {
            delay(12_000L)
            uiState.update { MediaAndStepsReducer.applyImagePreviewTimeout(it, expectedAttachmentId = cleanId) }
        }
        return true
    }

    fun openGalleryEntry(index: Int): Boolean {
        val preview = uiState.value.filesState.imagePreview
        val gallery = preview.gallery
        if (!preview.open || index !in gallery.indices) return false
        val entry = gallery[index]
        return when (entry.source) {
            ImagePreviewSource.WORKSPACE_FILE -> if (uiState.value.isSharedMember) false else openWorkspaceImage(entry.path, entry.title, gallery, index)
            ImagePreviewSource.CHAT_ATTACHMENT -> openChatAttachment(entry.threadId, MessageAttachmentItem(entry.attachmentId, entry.title, entry.mimeType, entry.previewUrl), gallery, index)
        }
    }

    fun closeImagePreview() {
        previewTimeoutJob?.cancel(); previewTimeoutJob = null
        uiState.update { it.copy(filesState = it.filesState.copy(imagePreview = MediaAndStepsReducer.clearPreview())) }
    }
}
