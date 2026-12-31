package cc.musedesk.app.core

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.io.InputStream

const val UPLOAD_OWNER_MAX_BYTES: Long = 25L * 1024L * 1024L
const val UPLOAD_TENANT_MAX_BYTES: Long = 8L * 1024L * 1024L
const val UPLOAD_SINGLE_FRAME_LIMIT_BYTES: Long = 4L * 1024L * 1024L
const val UPLOAD_CHUNK_BYTES: Int = 1024 * 1024

private val SENSITIVE_UPLOAD_EXACT_NAMES = setOf(
    ".env", ".npmrc", ".netrc", ".pypirc", "id_rsa", "id_ed25519", "id_ecdsa",
    "id_dsa", "authorized_keys", "known_hosts", "credentials", "credentials.json",
    "secrets.json", "keystore.properties"
)

private val SENSITIVE_UPLOAD_EXTS = setOf("pem", "key", "p12", "pfx", "jks", "keystore")

data class WorkspaceUploadState(
    val uploading: Boolean = false,
    val requestId: String = "",
    val fileName: String = "",
    val sentBytes: Long = 0L,
    val totalBytes: Long = 0L,
    val chunkIndex: Int = 0,
    val totalChunks: Int = 0,
    val ackedChunkIndex: Int = -1,
    val error: String = "",
    val lastSavedName: String = "",
    val lastRenamed: Boolean = false,
    val lastSuccessSeq: Long = 0L
) {
    val progressFraction: Float
        get() = if (totalBytes <= 0L) 0f else (sentBytes.toFloat() / totalBytes.toFloat()).coerceIn(0f, 1f)
}

interface WorkspaceUploadSource {
    val displayName: String
    val declaredSize: Long
    fun openStream(): InputStream?
}

class AndroidUriUploadSource(
    private val resolver: ContentResolver,
    private val uri: Uri
) : WorkspaceUploadSource {
    private val meta: Pair<String, Long> by lazy { queryMetadata() }
    override val displayName: String get() = meta.first
    override val declaredSize: Long get() = meta.second
    override fun openStream(): InputStream? = runCatching { resolver.openInputStream(uri) }.getOrNull()

    private fun queryMetadata(): Pair<String, Long> {
        var name = ""
        var size = -1L
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = c.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0 && !c.isNull(nameIdx)) name = c.getString(nameIdx).orEmpty().trim()
                    if (sizeIdx >= 0 && !c.isNull(sizeIdx)) size = c.getLong(sizeIdx)
                }
            }
        }
        val fallbackName = uri.lastPathSegment?.substringAfterLast('/')?.substringAfterLast(':')?.trim().orEmpty()
        return (name.ifBlank { fallbackName }.ifBlank { "upload.bin" }) to size
    }
}

fun isSensitiveUploadFileName(fileName: String): Boolean {
    val lower = fileName.trim().lowercase()
    if (lower.isEmpty()) return false
    if (lower in SENSITIVE_UPLOAD_EXACT_NAMES || lower.startsWith(".env.")) return true
    val ext = extractFileExt(lower)
    return ext in SENSITIVE_UPLOAD_EXTS
}

fun readCappedUploadBytes(input: InputStream, cap: Long): ByteArray? {
    val out = ByteArrayOutputStream()
    val buf = ByteArray(64 * 1024)
    var total = 0L
    while (true) {
        val n = input.read(buf)
        if (n < 0) break
        total += n.toLong()
        if (total > cap) return null
        out.write(buf, 0, n)
    }
    return out.toByteArray()
}

fun readExactUploadChunk(input: InputStream, buf: ByteArray): Int {
    var offset = 0
    while (offset < buf.size) {
        val n = input.read(buf, offset, buf.size - offset)
        if (n < 0) break
        offset += n
    }
    return offset
}
