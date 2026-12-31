package cc.musedesk.app.state

import cc.musedesk.app.core.ImagePreviewSource
import cc.musedesk.app.core.ImagePreviewState
import cc.musedesk.app.core.MessageStepsState
import cc.musedesk.app.core.isSafeAttachmentId
import cc.musedesk.app.core.messageStepsKey
import cc.musedesk.app.core.parseAttachmentReadResult
import cc.musedesk.app.core.parseFsReadImageResult
import cc.musedesk.app.core.parseMessageStepsResult
import cc.musedesk.app.core.parseStepsLogEntries
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for `message.steps.fetch`, `fs.readImage`, and `attachment.read` (`US-03A39`).
 * Enforces `!state.isSharedMember` on `fs.readImage` (allowing Owner + `isolated_tenant`, blocking `shared_scope`),
 * `requestId` / `attachmentId` deduplication, and single-active `ImagePreviewState` memory safety.
 */
object MediaAndStepsReducer {

    fun buildMessageStepsBody(requestId: String, threadId: String, messageId: Long): JSONObject? {
        val cleanReq = requestId.trim()
        val cleanTid = threadId.trim()
        if (cleanReq.isEmpty() || cleanTid.isEmpty() || messageId <= 0L) return null
        return JSONObject()
            .put("requestId", cleanReq)
            .put("threadId", cleanTid)
            .put("messageId", messageId)
    }

    fun buildFsReadImageBody(path: String, requestId: String): JSONObject? {
        val cleanPath = path.trim()
        val cleanReq = requestId.trim()
        if (cleanPath.isEmpty() || cleanReq.isEmpty()) return null
        return JSONObject()
            .put("path", cleanPath)
            .put("requestId", cleanReq)
    }

    fun buildAttachmentReadBody(attachmentId: String): JSONObject? {
        val cleanId = attachmentId.trim()
        if (!isSafeAttachmentId(cleanId)) return null
        return JSONObject().put("attachmentId", cleanId)
    }

    fun reduceMessageStepsResult(
        state: MuseDeskUiState,
        body: JSONObject,
        envThreadId: String = ""
    ): EnvelopeReduction {
        val parsed = parseMessageStepsResult(body, envThreadId)
        if (parsed.threadId.isEmpty() || parsed.messageId <= 0L) return EnvelopeReduction(state)
        val key = messageStepsKey(parsed.threadId, parsed.messageId)
        val cur = state.filesState.messageSteps
        val expectedReq = cur.activeRequestByKey[key]
        if (expectedReq.isNullOrBlank() || (parsed.requestId.isNotBlank() && parsed.requestId != expectedReq)) {
            return EnvelopeReduction(state)
        }
        val nextLoading = cur.loadingKeys - key
        val nextReqs = cur.activeRequestByKey - key
        if (!parsed.ok) {
            val err = parsed.error.ifBlank { "拉取执行轨迹失败，请稍后重试" }
            val nextSteps = cur.copy(
                loadingKeys = nextLoading,
                activeRequestByKey = nextReqs,
                errorByKey = cur.errorByKey + (key to err)
            )
            return EnvelopeReduction(state.copy(filesState = state.filesState.copy(messageSteps = nextSteps)))
        }
        val entries = parseStepsLogEntries(parsed.stepsRaw)
        val nextSteps = cur.copy(
            loadingKeys = nextLoading,
            activeRequestByKey = nextReqs,
            expandedKeys = cur.expandedKeys + key,
            stepsByKey = cur.stepsByKey + (key to entries),
            errorByKey = cur.errorByKey - key
        )
        return EnvelopeReduction(state.copy(filesState = state.filesState.copy(messageSteps = nextSteps)))
    }

    fun reduceFsReadImageResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isSharedMember) return EnvelopeReduction(state)
        val preview = state.filesState.imagePreview
        if (!preview.open || preview.source != ImagePreviewSource.WORKSPACE_FILE) return EnvelopeReduction(state)
        val parsed = parseFsReadImageResult(body)
        if (preview.requestId.isBlank() || parsed.requestId != preview.requestId) return EnvelopeReduction(state)
        val nextPreview = if (!parsed.ok) {
            preview.copy(
                loading = false,
                dataUrl = "",
                error = parsed.error.ifBlank { "加载工作区图片失败，请稍后重试" }
            )
        } else {
            preview.copy(
                title = parsed.name.ifBlank { preview.title },
                mimeType = parsed.mimeType.ifBlank { preview.mimeType },
                sizeBytes = if (parsed.size > 0L) parsed.size else preview.sizeBytes,
                dataUrl = parsed.dataUrl,
                isText = false,
                textContent = "",
                loading = false,
                error = if (parsed.dataUrl.isBlank()) "图片内容为空" else ""
            )
        }
        return EnvelopeReduction(state.copy(filesState = state.filesState.copy(imagePreview = nextPreview)))
    }

    fun reduceAttachmentReadResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val preview = state.filesState.imagePreview
        if (!preview.open || preview.source != ImagePreviewSource.CHAT_ATTACHMENT) return EnvelopeReduction(state)
        val parsed = parseAttachmentReadResult(body)
        if (preview.attachmentId.isBlank() || parsed.attachmentId != preview.attachmentId) return EnvelopeReduction(state)
        val nextPreview = if (!parsed.ok) {
            preview.copy(
                loading = false,
                dataUrl = "",
                textContent = "",
                error = parsed.error.ifBlank { "加载附件失败，请稍后重试" }
            )
        } else {
            preview.copy(
                title = parsed.name.ifBlank { preview.title },
                mimeType = parsed.mimeType.ifBlank { preview.mimeType },
                sizeBytes = if (parsed.size > 0L) parsed.size else preview.sizeBytes,
                dataUrl = parsed.dataUrl,
                isText = parsed.isText,
                textContent = parsed.textContent,
                loading = false,
                error = if (!parsed.isText && parsed.dataUrl.isBlank()) "附件内容为空" else ""
            )
        }
        return EnvelopeReduction(state.copy(filesState = state.filesState.copy(imagePreview = nextPreview)))
    }

    fun applyStepsTimeout(state: MuseDeskUiState, key: String, requestId: String): MuseDeskUiState {
        val cur = state.filesState.messageSteps
        if (cur.activeRequestByKey[key] != requestId || key !in cur.loadingKeys) return state
        val next = cur.copy(
            loadingKeys = cur.loadingKeys - key,
            activeRequestByKey = cur.activeRequestByKey - key,
            errorByKey = cur.errorByKey + (key to "拉取执行轨迹超时，请点击重试")
        )
        return state.copy(filesState = state.filesState.copy(messageSteps = next))
    }

    fun applyImagePreviewTimeout(
        state: MuseDeskUiState,
        expectedRequestId: String = "",
        expectedAttachmentId: String = ""
    ): MuseDeskUiState {
        val cur = state.filesState.imagePreview
        if (!cur.open || !cur.loading) return state
        val matched = when {
            expectedRequestId.isNotBlank() -> cur.requestId == expectedRequestId
            expectedAttachmentId.isNotBlank() -> cur.attachmentId == expectedAttachmentId
            else -> false
        }
        if (!matched) return state
        return state.copy(
            filesState = state.filesState.copy(
                imagePreview = cur.copy(loading = false, error = "加载超时，请检查主机连接后重试")
            )
        )
    }

    fun clearPreview(): ImagePreviewState = ImagePreviewState()

    fun clearInFlightSteps(cur: MessageStepsState): MessageStepsState {
        if (cur.loadingKeys.isEmpty() && cur.activeRequestByKey.isEmpty()) return cur
        return cur.copy(loadingKeys = emptySet(), activeRequestByKey = emptyMap())
    }
}
