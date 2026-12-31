package cc.musedesk.app.state

import android.content.Context
import android.net.Uri
import cc.musedesk.app.core.AndroidUriUploadSource
import cc.musedesk.app.core.UPLOAD_CHUNK_BYTES
import cc.musedesk.app.core.WorkspaceUploadSource
import cc.musedesk.app.core.WorkspaceUploadState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.readCappedUploadBytes
import cc.musedesk.app.core.readExactUploadChunk
import java.io.InputStream
import java.util.Base64
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/**
 * IO-offloaded upload coordinator for `fs.uploadFile` / `fs.uploadFile.chunk` (`US-03A41`).
 * Never reads `ContentResolver` on the main thread and never stores raw bytes in `MuseDeskUiState`.
 */
class WorkspaceUploadActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>,
    private val onUploadSucceeded: () -> Unit,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val chunkTimeoutMs: Long = 20_000L,
    private val singleTimeoutMs: Long = 25_000L
) {
    private var uploadJob: Job? = null
    @Volatile private var activeReqId: String = ""
    @Volatile private var awaitingChunkIndex: Int = -1
    @Volatile private var pendingAck: CompletableDeferred<Pair<Boolean, String>>? = null
    @Volatile private var pendingResult: CompletableDeferred<Boolean>? = null
    @Volatile private var startedSuccessSeq: Long = 0L

    fun cancelAllJobs() {
        activeReqId = ""
        uploadJob?.cancel(); uploadJob = null
        clearPendingSync()
    }

    fun cancelUpload() {
        val wasUploading = uiState.value.filesState.upload.uploading
        cancelAllJobs()
        uiState.update {
            val u = it.filesState.upload
            it.copy(
                filesState = it.filesState.copy(
                    upload = WorkspaceUploadState(
                        lastSavedName = u.lastSavedName, lastRenamed = u.lastRenamed,
                        lastSuccessSeq = u.lastSuccessSeq, error = if (wasUploading) "已取消文件上传" else ""
                    )
                )
            )
        }
    }

    fun onEnvelopeSettled(type: String) {
        if (!WorkspaceUploadReducer.isUploadEnvelope(type)) return
        val u = uiState.value.filesState.upload
        if (activeReqId.isBlank() || u.requestId != activeReqId) return
        if (type == "fs.uploadFile.ack") {
            if (!u.uploading && u.error.isNotBlank()) pendingAck?.complete(false to u.error)
            else if (u.ackedChunkIndex >= awaitingChunkIndex && awaitingChunkIndex >= 0) pendingAck?.complete(true to "")
        } else if (type == "fs.uploadFile.result") {
            val ok = u.lastSuccessSeq > startedSuccessSeq
            pendingAck?.complete(ok to u.error)
            pendingResult?.complete(ok)
            if (ok) onUploadSucceeded()
        }
    }

    fun uploadFromUri(context: Context, uri: Uri): Boolean =
        uploadFile(AndroidUriUploadSource(context.contentResolver, uri))

    fun uploadFile(source: WorkspaceUploadSource): Boolean {
        val st = uiState.value
        if (st.isSharedMember || !st.filesState.sheetOpen || st.filesState.upload.uploading) return false
        if (st.wsState != WsConnState.CONNECTED) {
            setUploadError("主机未连接，无法上传文件")
            return false
        }
        val isIsolated = st.isNonOwner
        val dirPath = st.filesState.currentPath.trim()
        val wsPath = st.filesState.workspaceRootPath.trim()
        val reqId = "fsu_${UUID.randomUUID().toString().take(10)}"
        activeReqId = reqId
        startedSuccessSeq = st.filesState.upload.lastSuccessSeq
        uiState.update {
            it.copy(
                filesState = it.filesState.copy(
                    upload = it.filesState.upload.copy(
                        uploading = true, requestId = reqId, fileName = "读取文件中…",
                        sentBytes = 0L, totalBytes = 0L, chunkIndex = 0, totalChunks = 0, ackedChunkIndex = -1, error = ""
                    )
                )
            )
        }
        uploadJob = scope.launch(ioDispatcher) {
            try {
                runUploadIo(source, reqId, dirPath, wsPath, isIsolated)
            } catch (e: CancellationException) {
                throw e
            } catch (t: Throwable) {
                failActive(reqId, t.message?.takeIf { it.isNotBlank() } ?: "读取本机文件失败，请重试")
            } finally {
                clearPendingSync()
            }
        }
        return true
    }

    private suspend fun runUploadIo(
        source: WorkspaceUploadSource, reqId: String, dirPath: String, wsPath: String, isIsolated: Boolean
    ) {
        val fileName = source.displayName.trim()
        val declared = source.declaredSize
        val cap = WorkspaceUploadReducer.maxUploadBytes(isIsolated)
        val preErr = WorkspaceUploadReducer.validateUploadCandidate(fileName, if (declared > 0L) declared else 1L, isIsolated)
        if (preErr != null) { failActive(reqId, preErr); return }
        val stream = source.openStream() ?: run { failActive(reqId, "无法读取所选文件，请重试"); return }
        stream.use { input ->
            if (declared > 0L && WorkspaceUploadReducer.shouldUseChunkedUpload(declared, isIsolated)) {
                uploadChunkedStream(input, reqId, dirPath, wsPath, fileName, declared)
            } else {
                val bytes = readCappedUploadBytes(input, cap)
                    ?: run { failActive(reqId, "文件体积超过上限（${if (isIsolated) "8 MB" else "25 MB"}）"); return }
                val err = WorkspaceUploadReducer.validateUploadCandidate(fileName, bytes.size.toLong(), isIsolated)
                if (err != null) { failActive(reqId, err); return }
                if (WorkspaceUploadReducer.shouldUseChunkedUpload(bytes.size.toLong(), isIsolated)) {
                    uploadChunkedStream(bytes.inputStream(), reqId, dirPath, wsPath, fileName, bytes.size.toLong())
                } else {
                    uploadSingleBytes(bytes, reqId, dirPath, wsPath, fileName)
                }
            }
        }
    }

    private suspend fun uploadSingleBytes(bytes: ByteArray, reqId: String, dirPath: String, wsPath: String, fileName: String) {
        val total = bytes.size.toLong()
        uiState.update { it.copy(filesState = it.filesState.copy(upload = it.filesState.upload.copy(fileName = fileName, totalBytes = total, totalChunks = 1))) }
        val b64 = Base64.getEncoder().encodeToString(bytes)
        val resDef = CompletableDeferred<Boolean>().also { pendingResult = it }
        if (!sendWs("fs.uploadFile", "", "", WorkspaceUploadReducer.buildSingleUploadBody(reqId, dirPath, wsPath, fileName, total, b64))) {
            failActive(reqId, "主机未连接，上传请求未发出"); return
        }
        if (withTimeoutOrNull(singleTimeoutMs) { resDef.await() } == null) uiState.update { WorkspaceUploadReducer.applyTimeout(it, reqId) }
    }

    private suspend fun uploadChunkedStream(
        input: InputStream, reqId: String, dirPath: String, wsPath: String, fileName: String, totalSize: Long
    ) {
        val totalChunks = ((totalSize + UPLOAD_CHUNK_BYTES - 1L) / UPLOAD_CHUNK_BYTES).toInt().coerceAtLeast(1)
        uiState.update { it.copy(filesState = it.filesState.copy(upload = it.filesState.upload.copy(fileName = fileName, totalBytes = totalSize, totalChunks = totalChunks))) }
        val buf = ByteArray(UPLOAD_CHUNK_BYTES)
        val resDef = CompletableDeferred<Boolean>().also { pendingResult = it }
        var totalRead = 0L
        for (idx in 0 until totalChunks) {
            val readLen = readExactUploadChunk(input, buf)
            if (readLen <= 0) { failActive(reqId, "文件读取不完整，请重试"); return }
            totalRead += readLen.toLong()
            val b64 = Base64.getEncoder().encodeToString(if (readLen == buf.size) buf else buf.copyOf(readLen))
            awaitingChunkIndex = idx
            val ackDef = CompletableDeferred<Pair<Boolean, String>>().also { pendingAck = it }
            val body = WorkspaceUploadReducer.buildChunkUploadBody(reqId, dirPath, wsPath, fileName, totalSize, idx, totalChunks, b64)
            if (!sendWs("fs.uploadFile.chunk", "", "", body)) { failActive(reqId, "主机未连接，分片上传中断"); return }
            val ack = withTimeoutOrNull(chunkTimeoutMs) { ackDef.await() }
            if (ack == null) { uiState.update { WorkspaceUploadReducer.applyTimeout(it, reqId) }; return }
            if (!ack.first) return
        }
        if (totalRead != totalSize) { failActive(reqId, "文件大小与声明不一致，请重试"); return }
        if (withTimeoutOrNull(chunkTimeoutMs) { resDef.await() } == null) uiState.update { WorkspaceUploadReducer.applyTimeout(it, reqId) }
    }

    private fun clearPendingSync() {
        awaitingChunkIndex = -1
        pendingAck?.cancel(); pendingAck = null
        pendingResult?.cancel(); pendingResult = null
    }

    private fun failActive(reqId: String, msg: String) {
        uiState.update {
            val u = it.filesState.upload
            if (u.requestId != reqId) it else it.copy(filesState = it.filesState.copy(upload = u.copy(uploading = false, error = msg)), toastMessage = msg)
        }
    }

    private fun setUploadError(msg: String) {
        uiState.update { it.copy(filesState = it.filesState.copy(upload = it.filesState.upload.copy(uploading = false, error = msg)), toastMessage = msg) }
    }
}
