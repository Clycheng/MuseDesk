package cc.musedesk.app.state

import cc.musedesk.app.core.UPLOAD_OWNER_MAX_BYTES
import cc.musedesk.app.core.UPLOAD_SINGLE_FRAME_LIMIT_BYTES
import cc.musedesk.app.core.UPLOAD_TENANT_MAX_BYTES
import cc.musedesk.app.core.WorkspaceUploadState
import cc.musedesk.app.core.formatFileSizeBytes
import cc.musedesk.app.core.isSensitiveUploadFileName
import org.json.JSONObject

/**
 * Pure validators, wire builders, and state reducers for `fs.uploadFile` / `fs.uploadFile.chunk` (`US-03A41`).
 * Layer-4 guard: `!state.isSharedMember` (allows Owner & `isolated_tenant`, blocks `shared_scope`).
 * Strictly enforces Node limits: Owner <= 25 MiB (<= 4 MiB single, > 4 MiB 1 MiB chunked),
 * `isolated_tenant` <= 8 MiB single-frame ONLY (never chunked).
 */
object WorkspaceUploadReducer {

    fun isUploadEnvelope(type: String): Boolean =
        type == "fs.uploadFile.ack" || type == "fs.uploadFile.result"

    fun maxUploadBytes(isIsolatedTenant: Boolean): Long =
        if (isIsolatedTenant) UPLOAD_TENANT_MAX_BYTES else UPLOAD_OWNER_MAX_BYTES

    fun shouldUseChunkedUpload(sizeBytes: Long, isIsolatedTenant: Boolean): Boolean =
        !isIsolatedTenant && sizeBytes > UPLOAD_SINGLE_FRAME_LIMIT_BYTES

    fun validateUploadCandidate(fileName: String, sizeBytes: Long, isIsolatedTenant: Boolean): String? {
        val clean = fileName.trim()
        if (clean.isEmpty() || clean == "." || clean == ".." || clean.contains('/') || clean.contains('\\') || clean.contains('\u0000')) {
            return "文件名不合法，请重新选择文件"
        }
        if (isSensitiveUploadFileName(clean)) {
            return "出于安全策略，禁止上传敏感凭证或密钥文件"
        }
        if (sizeBytes <= 0L) {
            return "不支持上传空文件（0 B）"
        }
        val cap = maxUploadBytes(isIsolatedTenant)
        if (sizeBytes > cap) {
            val capLabel = if (isIsolatedTenant) "8 MB" else "25 MB"
            return "文件体积 ${formatFileSizeBytes(sizeBytes)} 超过上限（$capLabel）"
        }
        return null
    }

    fun buildSingleUploadBody(requestId: String, dirPath: String, workspacePath: String, fileName: String, size: Long, dataBase64: String): JSONObject =
        JSONObject().put("requestId", requestId.trim()).put("dirPath", dirPath.trim()).put("workspacePath", workspacePath.trim())
            .put("fileName", fileName.trim()).put("size", size).put("dataBase64", dataBase64)

    fun buildChunkUploadBody(
        requestId: String, dirPath: String, workspacePath: String, fileName: String,
        totalSize: Long, chunkIndex: Int, totalChunks: Int, dataBase64: String
    ): JSONObject = JSONObject().put("requestId", requestId.trim()).put("dirPath", dirPath.trim()).put("workspacePath", workspacePath.trim())
        .put("fileName", fileName.trim()).put("totalSize", totalSize).put("chunkIndex", chunkIndex).put("totalChunks", totalChunks).put("dataBase64", dataBase64)

    fun reduceUploadEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isSharedMember) return EnvelopeReduction(state)
        return when (type) {
            "fs.uploadFile.ack" -> reduceUploadAck(state, body)
            "fs.uploadFile.result" -> reduceUploadResult(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceUploadAck(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.filesState.upload
        val reqId = body.optString("requestId", "").trim()
        if (!cur.uploading || cur.requestId.isBlank() || reqId != cur.requestId) return EnvelopeReduction(state)
        val ok = body.optBoolean("ok", false)
        if (!ok) {
            val err = body.optString("error", "").trim().ifBlank { "文件分片上传失败，请重试" }
            return EnvelopeReduction(
                state.copy(
                    filesState = state.filesState.copy(upload = cur.copy(uploading = false, error = err)),
                    toastMessage = err
                )
            )
        }
        val chunkIdx = body.optInt("chunkIndex", cur.chunkIndex)
        val received = body.optLong("receivedBytes", cur.sentBytes).coerceAtLeast(cur.sentBytes)
        return EnvelopeReduction(
            state.copy(
                filesState = state.filesState.copy(
                    upload = cur.copy(
                        chunkIndex = chunkIdx,
                        ackedChunkIndex = maxOf(cur.ackedChunkIndex, chunkIdx),
                        sentBytes = if (cur.totalBytes > 0L) received.coerceAtMost(cur.totalBytes) else received,
                        error = ""
                    )
                )
            )
        )
    }

    private fun reduceUploadResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.filesState.upload
        val reqId = body.optString("requestId", "").trim()
        if (cur.requestId.isBlank() || reqId != cur.requestId) return EnvelopeReduction(state)
        val ok = body.optBoolean("ok", false)
        if (!ok) {
            val code = body.optString("code", "").trim()
            val rawErr = body.optString("error", "").trim()
            val msg = when {
                code == "tenant_quota_exceeded" -> "专属空间磁盘配额已满，请清理旧文件后再上传"
                rawErr.isNotBlank() -> rawErr
                else -> "文件上传失败，请稍后重试"
            }
            return EnvelopeReduction(
                state.copy(
                    filesState = state.filesState.copy(upload = cur.copy(uploading = false, error = msg)),
                    toastMessage = msg
                )
            )
        }
        val pathFallback = body.optString("path", "").trim()
            .substringAfterLast('/')
            .substringAfterLast('\\')
            .trim()
        val savedName = body.optString("savedName", "").trim()
            .ifBlank { pathFallback }
            .ifBlank { cur.fileName }
        val renamed = body.optBoolean("renamed", false)
        val finalSize = body.optLong("size", cur.totalBytes).coerceAtLeast(cur.totalBytes)
        val toast = if (renamed) "已上传并自动重命名为 $savedName" else "已上传 $savedName"
        return EnvelopeReduction(
            state.copy(
                filesState = state.filesState.copy(
                    upload = cur.copy(
                        uploading = false,
                        sentBytes = finalSize,
                        totalBytes = finalSize,
                        error = "",
                        lastSavedName = savedName,
                        lastRenamed = renamed,
                        lastSuccessSeq = cur.lastSuccessSeq + 1L
                    )
                ),
                toastMessage = toast
            )
        )
    }

    fun applyTimeout(state: MuseDeskUiState, requestId: String): MuseDeskUiState {
        val cur = state.filesState.upload
        if (!cur.uploading || cur.requestId != requestId) return state
        val msg = "文件上传超时，请检查主机连接后重试"
        return state.copy(
            filesState = state.filesState.copy(upload = cur.copy(uploading = false, error = msg)),
            toastMessage = msg
        )
    }

    fun clearOnDisconnect(cur: WorkspaceUploadState): WorkspaceUploadState {
        if (!cur.uploading) return cur
        return cur.copy(uploading = false, error = "主机连接已断开，文件上传已中止")
    }
}
