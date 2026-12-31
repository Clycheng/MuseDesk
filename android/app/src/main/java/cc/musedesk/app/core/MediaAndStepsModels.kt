package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject

private val SAFE_ATTACHMENT_ID_RE = Regex("^att_[A-Za-z0-9_-]{4,76}$")

enum class ImagePreviewSource { WORKSPACE_FILE, CHAT_ATTACHMENT }

data class ImagePreviewEntry(
    val source: ImagePreviewSource,
    val title: String,
    val attachmentId: String = "",
    val mimeType: String = "",
    val path: String = "",
    val previewUrl: String = "",
    val threadId: String = ""
)

data class StepLogEntry(val id: String, val name: String, val summary: String, val status: String = "")

data class MessageStepsState(
    val loadingKeys: Set<String> = emptySet(),
    val activeRequestByKey: Map<String, String> = emptyMap(),
    val expandedKeys: Set<String> = emptySet(),
    val stepsByKey: Map<String, List<StepLogEntry>> = emptyMap(),
    val errorByKey: Map<String, String> = emptyMap()
)

data class ImagePreviewState(
    val open: Boolean = false,
    val source: ImagePreviewSource = ImagePreviewSource.WORKSPACE_FILE,
    val requestId: String = "",
    val attachmentId: String = "",
    val title: String = "",
    val mimeType: String = "",
    val sizeBytes: Long = 0L,
    val dataUrl: String = "",
    val isText: Boolean = false,
    val textContent: String = "",
    val loading: Boolean = false,
    val error: String = "",
    val gallery: List<ImagePreviewEntry> = emptyList(),
    val currentIndex: Int = 0
)

data class MessageStepsResultPayload(
    val requestId: String, val threadId: String, val messageId: Long,
    val ok: Boolean, val stepsRaw: String, val error: String
)

data class FsReadImageResultPayload(
    val ok: Boolean, val requestId: String, val path: String, val name: String,
    val mimeType: String, val size: Long, val dataUrl: String, val error: String
)

data class AttachmentReadResultPayload(
    val ok: Boolean, val attachmentId: String, val name: String, val mimeType: String,
    val size: Long, val dataUrl: String, val isText: Boolean, val textContent: String, val error: String
)

fun messageStepsKey(threadId: String, dbId: Long): String = "${threadId.trim()}:$dbId"

fun isSafeAttachmentId(id: String): Boolean = SAFE_ATTACHMENT_ID_RE.matches(id.trim())

fun parseStepsLogEntries(raw: String): List<StepLogEntry> {
    val clean = raw.trim()
    if (clean.isEmpty()) return emptyList()
    if (clean.startsWith("[")) {
        runCatching {
            val arr = JSONArray(clean)
            return buildList {
                for (i in 0 until arr.length()) {
                    when (val item = arr.opt(i)) {
                        is JSONObject -> {
                            val name = item.optString("name", "").trim()
                                .ifEmpty { item.optString("tool", "").trim() }
                                .ifEmpty { item.optString("type", "").trim() }
                                .ifEmpty { "步骤 ${i + 1}" }
                            val summary = item.optString("summary", "").trim()
                                .ifEmpty { item.optString("detail", "").trim() }
                                .ifEmpty { item.optString("title", "").trim() }
                                .ifEmpty { item.optString("text", "").trim() }
                            val id = item.optString("id", "step_$i").trim().ifEmpty { "step_$i" }
                            add(StepLogEntry(id = id, name = name, summary = summary, status = item.optString("status", "").trim()))
                        }
                        is String -> item.trim().takeIf { it.isNotEmpty() }?.let {
                            add(StepLogEntry(id = "step_$i", name = "步骤 ${i + 1}", summary = it))
                        }
                    }
                }
            }
        }
    }
    return clean.lines().map { it.trim() }.filter { it.isNotEmpty() }.take(80)
        .mapIndexed { idx, line -> StepLogEntry(id = "line_$idx", name = "执行记录", summary = line) }
}

fun parseMessageStepsResult(body: JSONObject, envThreadId: String = ""): MessageStepsResultPayload {
    val rawSteps = when {
        body.isNull("steps") -> ""
        body.optJSONArray("steps") != null -> body.optJSONArray("steps")?.toString().orEmpty()
        else -> body.optString("steps", "").trim()
    }
    return MessageStepsResultPayload(
        requestId = body.optString("requestId", "").trim(),
        threadId = body.optString("threadId", "").trim().ifEmpty { envThreadId.trim() },
        messageId = body.optLong("messageId", 0L),
        ok = body.optBoolean("ok", false),
        stepsRaw = rawSteps,
        error = body.optString("error", "").trim()
    )
}

fun parseFsReadImageResult(body: JSONObject): FsReadImageResultPayload = FsReadImageResultPayload(
    ok = body.optBoolean("ok", false),
    requestId = body.optString("requestId", "").trim(),
    path = body.optString("path", "").trim(),
    name = body.optString("name", "").trim(),
    mimeType = body.optString("mimeType", "").trim(),
    size = body.optLong("size", 0L),
    dataUrl = body.optString("dataUrl", "").trim(),
    error = body.optString("error", "").trim()
)

fun parseAttachmentReadResult(body: JSONObject): AttachmentReadResultPayload = AttachmentReadResultPayload(
    ok = body.optBoolean("ok", false),
    attachmentId = body.optString("attachmentId", "").trim(),
    name = body.optString("name", "").trim(),
    mimeType = body.optString("mimeType", "").trim(),
    size = body.optLong("size", 0L),
    dataUrl = body.optString("dataUrl", "").trim(),
    isText = body.optBoolean("isText", false),
    textContent = body.optString("textContent", ""),
    error = body.optString("error", "").trim()
)
