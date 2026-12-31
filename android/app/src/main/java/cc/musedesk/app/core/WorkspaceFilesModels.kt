package cc.musedesk.app.core

import org.json.JSONObject

const val MAX_PREVIEW_FILE_BYTES: Long = 2L * 1024L * 1024L

private val BINARY_OR_IMAGE_EXTS: Set<String> = setOf(
    "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico",
    "pdf", "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar",
    "apk", "aab", "ipa", "dmg", "pkg", "exe", "msi", "dll", "so", "dylib",
    "mp4", "mov", "mkv", "avi", "webm", "mp3", "wav", "m4a", "flac", "ogg",
    "doc", "docx", "xls", "xlsx", "ppt", "pptx",
    "wasm", "class", "jar", "o", "a", "bin", "db", "sqlite", "sqlite3",
    "ttf", "otf", "woff", "woff2", "eot"
)

data class FsShortcutItem(val label: String, val path: String, val isWorkspace: Boolean = false)

data class FsEntryItem(
    val name: String, val path: String, val isDir: Boolean,
    val isImage: Boolean = false, val ext: String = "", val size: Long = 0L, val modTimeMs: Long = 0L
)

data class WorkspaceFilesState(
    val sheetOpen: Boolean = false, val currentPath: String = "", val parentPath: String = "",
    val workspaceRootPath: String = "", val showHidden: Boolean = false, val loading: Boolean = false,
    val truncated: Boolean = false, val shortcuts: List<FsShortcutItem> = emptyList(),
    val entries: List<FsEntryItem> = emptyList(), val pathHistory: List<String> = emptyList(),
    val listError: String = "", val activeReadRequestId: String = "", val previewPath: String = "",
    val previewName: String = "", val previewExt: String = "", val previewSize: Long = 0L,
    val previewContent: String = "", val reading: Boolean = false, val readError: String = "",
    val imagePreview: ImagePreviewState = ImagePreviewState(),
    val messageSteps: MessageStepsState = MessageStepsState(),
    val upload: WorkspaceUploadState = WorkspaceUploadState()
)

data class WorkspaceFilesSheetActions(
    val onOpen: (String) -> Unit, val onOpenDir: (String) -> Unit, val onNavigateUp: () -> Unit,
    val onToggleHidden: () -> Unit, val onRefresh: () -> Unit, val onReadFile: (FsEntryItem) -> Unit,
    val onReadImage: (FsEntryItem) -> Unit = {},
    val onUploadUri: (android.content.Context, android.net.Uri) -> Unit = { _, _ -> },
    val onCancelUpload: () -> Unit = {},
    val onClosePreview: () -> Unit, val onCloseBrowser: () -> Unit
)

data class FsListResultPayload(
    val ok: Boolean, val path: String, val parentPath: String, val truncated: Boolean,
    val shortcuts: List<FsShortcutItem>, val entries: List<FsEntryItem>, val error: String
)

data class FsReadFileResultPayload(
    val ok: Boolean, val requestId: String, val path: String, val name: String, val ext: String,
    val size: Long, val textContent: String, val isText: Boolean?, val chunked: Boolean, val error: String
)

fun extractFileExt(name: String): String {
    val clean = name.trim()
    val dot = clean.lastIndexOf('.')
    return if (dot <= 0 || dot >= clean.length - 1) "" else clean.substring(dot + 1).lowercase()
}

fun validateFilePreviewCandidate(entry: FsEntryItem): String? {
    if (entry.isDir) return "目标路径是目录"
    val ext = entry.ext.trim().lowercase().ifEmpty { extractFileExt(entry.name) }
    if (entry.isImage || BINARY_OR_IMAGE_EXTS.contains(ext)) {
        return "该文件为二进制或图片格式，暂不支持手机端文本预览"
    }
    if (entry.size > MAX_PREVIEW_FILE_BYTES) {
        return "文件体积 ${formatFileSizeBytes(entry.size)} 超过 2 MB，暂不支持手机端直接阅读"
    }
    return null
}

fun deriveParentPath(path: String): String {
    val trimmed = path.trim().trimEnd('/', '\\')
    if (trimmed.isEmpty()) return ""
    val sep = maxOf(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
    return when {
        sep < 0 -> ""
        sep == 0 -> "/"
        else -> trimmed.substring(0, sep)
    }
}

fun formatFileSizeBytes(bytes: Long): String = when {
    bytes <= 0L -> "0 B"
    bytes < 1024L -> "$bytes B"
    bytes < 1024L * 1024L -> "${bytes / 1024L} KB"
    else -> String.format(java.util.Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
}

fun parseFsListResult(body: JSONObject): FsListResultPayload {
    val sArr = body.optJSONArray("shortcuts")
    val shortcuts = buildList {
        if (sArr != null) {
            for (i in 0 until sArr.length()) {
                val o = sArr.optJSONObject(i) ?: continue
                val p = o.optString("path", "").trim()
                val l = o.optString("label", "").trim().ifEmpty { p.substringAfterLast('/').ifEmpty { p } }
                if (p.isNotEmpty()) add(FsShortcutItem(label = l, path = p, isWorkspace = o.optBoolean("isWorkspace", false)))
            }
        }
    }
    val eArr = body.optJSONArray("entries")
    val entries = buildList {
        if (eArr != null) {
            for (i in 0 until eArr.length()) {
                val o = eArr.optJSONObject(i) ?: continue
                val name = o.optString("name", "").trim()
                val p = o.optString("path", "").trim()
                if (name.isEmpty() || p.isEmpty()) continue
                val isDir = o.optBoolean("isDir", false)
                val ext = o.optString("ext", "").trim().lowercase().ifEmpty { if (isDir) "" else extractFileExt(name) }
                val modMs = if (o.has("modTimeMs")) o.optLong("modTimeMs", 0L) else o.optLong("modTime", 0L)
                add(FsEntryItem(name, p, isDir, o.optBoolean("isImage", false), ext, o.optLong("size", 0L), modMs))
            }
        }
    }
    return FsListResultPayload(
        ok = body.optBoolean("ok", false),
        path = body.optString("path", "").trim(),
        parentPath = body.optString("parentPath", "").trim(),
        truncated = body.optBoolean("truncated", false),
        shortcuts = shortcuts,
        entries = entries,
        error = body.optString("error", "").trim()
    )
}

fun parseFsReadFileResult(body: JSONObject): FsReadFileResultPayload {
    val text = when {
        body.has("textContent") -> body.optString("textContent", "")
        body.has("content") -> body.optString("content", "")
        else -> ""
    }
    val isText = if (body.has("isText") && !body.isNull("isText")) body.optBoolean("isText") else null
    val name = body.optString("name", "").trim()
    return FsReadFileResultPayload(
        ok = body.optBoolean("ok", false),
        requestId = body.optString("requestId", "").trim(),
        path = body.optString("path", "").trim(),
        name = name,
        ext = body.optString("ext", "").trim().lowercase().ifEmpty { extractFileExt(name) },
        size = body.optLong("size", 0L),
        textContent = text,
        isText = isText,
        chunked = body.optBoolean("chunked", false),
        error = body.optString("error", "").trim()
    )
}
