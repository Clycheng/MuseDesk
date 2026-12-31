package cc.musedesk.app.state

import android.content.Context
import android.net.Uri
import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.AndroidUriUploadSource
import cc.musedesk.app.core.GENESIS_ALLOWED_EXTENSIONS
import cc.musedesk.app.core.GENESIS_CHUNK_BYTES
import cc.musedesk.app.core.GENESIS_MAX_CHUNKS
import cc.musedesk.app.core.GENESIS_MAX_FILES
import cc.musedesk.app.core.GENESIS_MAX_FILE_BYTES
import cc.musedesk.app.core.GENESIS_MAX_TOTAL_BYTES
import cc.musedesk.app.core.GenesisUploadAckPayload
import cc.musedesk.app.core.GenesisUploadItem
import cc.musedesk.app.core.WorkspaceUploadSource
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.generateGenesisId
import cc.musedesk.app.core.isValidGenesisId
import cc.musedesk.app.core.readExactUploadChunk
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

private val SAFE_GENESIS_FILE_ID_RE = Regex("^[a-zA-Z0-9_-]{1,64}$")
private val UNSAFE_FILE_NAME_CHARS = charArrayOf('/', '\\', ':', '*', '?', '"', '<', '>', '|')

object GenesisUploadHelper {

    fun sanitizeGenesisFileName(rawName: String): String? {
        val base = rawName.trim().replace('\\', '/').substringAfterLast('/')
        if (base.isEmpty() || base == "." || base == ".." || base.any { it in UNSAFE_FILE_NAME_CHARS }) return null
        return base
    }

    fun validateCandidate(rawName: String, fileSize: Long, existingFiles: List<GenesisUploadItem>): String? {
        val name = sanitizeGenesisFileName(rawName) ?: return "文件名不合法，请重新选择参考资料"
        val dotIdx = name.lastIndexOf('.')
        val ext = if (dotIdx >= 0) name.substring(dotIdx).lowercase() else ""
        if (ext !in GENESIS_ALLOWED_EXTENSIONS) return "仅支持 .md/.txt/.csv/.tsv/.json/.docx/.pdf 参考资料"
        if (existingFiles.size >= GENESIS_MAX_FILES) return "最多只能上传 $GENESIS_MAX_FILES 份参考资料"
        if (fileSize <= 0L) return "文件为空或无法读取大小"
        if (fileSize > GENESIS_MAX_FILE_BYTES) return "单份参考资料不能超过 10 MiB"
        if (existingFiles.sumOf { it.totalSize } + fileSize > GENESIS_MAX_TOTAL_BYTES) return "参考资料总大小不能超过 25 MiB"
        val chunks = ((fileSize + GENESIS_CHUNK_BYTES - 1L) / GENESIS_CHUNK_BYTES).toInt()
        if (chunks !in 1..GENESIS_MAX_CHUNKS) return "文件分片数超出上限（最多 $GENESIS_MAX_CHUNKS 片）"
        return null
    }

    fun buildUploadChunkBody(
        genesisId: String, fileId: String, fileName: String, totalSize: Long,
        chunkIndex: Int, totalChunks: Int, dataBase64: String
    ): JSONObject? {
        val cleanGid = genesisId.trim()
        val cleanFid = fileId.trim()
        val cleanName = sanitizeGenesisFileName(fileName) ?: return null
        if (!isValidGenesisId(cleanGid) || !SAFE_GENESIS_FILE_ID_RE.matches(cleanFid)) return null
        if (totalSize !in 1L..GENESIS_MAX_FILE_BYTES || totalChunks !in 1..GENESIS_MAX_CHUNKS || chunkIndex !in 0 until totalChunks) return null
        return JSONObject()
            .put("genesisId", cleanGid)
            .put("fileId", cleanFid)
            .put("fileName", cleanName)
            .put("totalSize", totalSize)
            .put("chunkIndex", chunkIndex)
            .put("totalChunks", totalChunks)
            .put("dataBase64", dataBase64)
    }

    fun parseUploadAck(body: JSONObject): GenesisUploadAckPayload = GenesisUploadAckPayload(
        ok = body.optBoolean("ok", false),
        genesisId = body.optString("genesisId", "").trim(),
        fileId = body.optString("fileId", "").trim(),
        chunkIndex = body.optInt("chunkIndex", -1),
        receivedBytes = body.optLong("receivedBytes", 0L),
        done = body.optBoolean("done", false),
        error = body.optString("error", "").trim()
    )
}

/** IO-offloaded serial chunked uploader for Owner-only `agent.genesis.uploadChunk` (`US-03A46`). */
class GenesisUploadCoordinator(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val chunkTimeoutMs: Long = 15_000L
) {
    private var uploadJob: Job? = null
    @Volatile private var activeGenesisId: String = ""
    @Volatile private var activeFileId: String = ""
    @Volatile private var awaitingChunkIndex: Int = -1
    @Volatile private var pendingAck: CompletableDeferred<Pair<Boolean, String>>? = null

    fun cancelAllJobs() {
        activeGenesisId = ""; activeFileId = ""; awaitingChunkIndex = -1
        uploadJob?.cancel(); uploadJob = null
        pendingAck?.complete(false to "已取消资料上传"); pendingAck = null
    }

    fun onUploadAckSettled() {
        val g = uiState.value.teamCreateState.genesis
        if (activeFileId.isBlank() || g.genesisId != activeGenesisId || g.lastAckedFileId != activeFileId) return
        if (!g.lastAckOk) {
            pendingAck?.complete(false to g.uploadError.ifBlank { "分片校验失败" })
        } else if (g.lastAckedChunkIndex >= awaitingChunkIndex && awaitingChunkIndex >= 0) {
            pendingAck?.complete(true to "")
        }
    }

    fun uploadFromUri(context: Context, uri: Uri): Boolean =
        uploadFile(AndroidUriUploadSource(context.contentResolver, uri))

    fun uploadFile(source: WorkspaceUploadSource): Boolean {
        val st = uiState.value
        val cur = st.teamCreateState.genesis
        if (st.isNonOwner || cur.uploading || (cur.phase != AgentGenesisPhase.IDLE && cur.phase != AgentGenesisPhase.ERROR)) return false
        if (st.wsState != WsConnState.CONNECTED) { setUploadError("主机未连接，无法上传参考资料"); return false }
        val gid = cur.genesisId.takeIf { isValidGenesisId(it) } ?: generateGenesisId(UUID.randomUUID().toString())
        val fid = "gf_${UUID.randomUUID().toString().replace("-", "").take(10)}"
        activeGenesisId = gid; activeFileId = fid; awaitingChunkIndex = -1
        uiState.update {
            val g = it.teamCreateState.genesis
            it.copy(teamCreateState = it.teamCreateState.copy(genesis = g.copy(genesisId = gid, uploading = true, uploadError = "")))
        }
        uploadJob?.cancel()
        uploadJob = scope.launch(ioDispatcher) {
            try {
                val rawName = source.displayName
                val size = source.declaredSize
                val err = GenesisUploadHelper.validateCandidate(rawName, size, uiState.value.teamCreateState.genesis.uploadedFiles)
                if (err != null) { failUpload(fid, err); return@launch }
                val cleanName = GenesisUploadHelper.sanitizeGenesisFileName(rawName) ?: rawName
                val totalChunks = ((size + GENESIS_CHUNK_BYTES - 1L) / GENESIS_CHUNK_BYTES).toInt()
                uiState.update {
                    val g = it.teamCreateState.genesis
                    it.copy(teamCreateState = it.teamCreateState.copy(genesis = g.copy(
                        uploadedFiles = g.uploadedFiles + GenesisUploadItem(fid, cleanName, size)
                    )))
                }
                val stream = source.openStream() ?: run { failUpload(fid, "无法打开所选参考资料"); return@launch }
                val buf = ByteArray(GENESIS_CHUNK_BYTES)
                stream.use { input ->
                    for (idx in 0 until totalChunks) {
                        val n = readExactUploadChunk(input, buf)
                        if (n <= 0) { failUpload(fid, "读取参考资料分片失败"); return@launch }
                        val chunkBytes = if (n == buf.size) buf else buf.copyOf(n)
                        val body = GenesisUploadHelper.buildUploadChunkBody(
                            gid, fid, cleanName, size, idx, totalChunks, Base64.getEncoder().encodeToString(chunkBytes)
                        ) ?: run { failUpload(fid, "分片参数校验失败"); return@launch }
                        val deferred = CompletableDeferred<Pair<Boolean, String>>()
                        awaitingChunkIndex = idx; pendingAck = deferred
                        if (!sendWs("agent.genesis.uploadChunk", "", "", body)) {
                            failUpload(fid, "主机连接已断开，资料上传中断"); return@launch
                        }
                        val ack = withTimeoutOrNull(chunkTimeoutMs) { deferred.await() }
                        pendingAck = null
                        if (ack == null) { failUpload(fid, "资料分片上传超时，请重试"); return@launch }
                        if (!ack.first) { failUpload(fid, ack.second.ifBlank { "资料上传失败，请重试" }); return@launch }
                    }
                }
                uiState.update {
                    val g = it.teamCreateState.genesis
                    it.copy(teamCreateState = it.teamCreateState.copy(genesis = g.copy(uploading = false, uploadError = "")))
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (t: Throwable) {
                failUpload(fid, "读取参考资料失败：${t.message.orEmpty().ifBlank { "IO 错误" }}")
            } finally {
                if (activeFileId == fid) { activeFileId = ""; awaitingChunkIndex = -1; pendingAck = null }
            }
        }
        return true
    }

    private fun failUpload(fileId: String, msg: String) {
        uiState.update {
            val g = it.teamCreateState.genesis
            it.copy(
                teamCreateState = it.teamCreateState.copy(
                    genesis = g.copy(uploading = false, uploadError = msg, uploadedFiles = g.uploadedFiles.filterNot { f -> f.fileId == fileId && !f.done })
                ),
                toastMessage = msg
            )
        }
    }

    private fun setUploadError(msg: String) {
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(genesis = it.teamCreateState.genesis.copy(uploading = false, uploadError = msg)), toastMessage = msg)
        }
    }
}
