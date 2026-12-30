package cc.musedesk.app.core

import org.json.JSONObject

data class SharedDocItem(
    val id: String,
    val workspaceId: String = "",
    val workspaceName: String = "",
    val sourceEngine: String = "",
    val title: String = "",
    val sourcePath: String = "",
    val pinned: Boolean = false,
    val summary: String = "",
    val updatedAt: Long = 0L
)

data class WorkspaceDocsState(
    val docs: List<SharedDocItem> = emptyList(),
    val loading: Boolean = false,
    val error: String = "",
    val query: String = "",
    val activeDocId: String = "",
    val activeDoc: SharedDocItem? = null,
    val activeContent: String = "",
    val reading: Boolean = false,
    val readError: String = "",
    val saving: Boolean = false,
    val saveError: String = "",
    val saveSuccessNonce: Int = 0,
    val pinningDocIds: Set<String> = emptySet()
)

data class DocSaveResult(
    val ok: Boolean,
    val doc: SharedDocItem?,
    val docs: List<SharedDocItem>?,
    val error: String
)

data class WorkspaceDocsSheetActions(
    val onLoadDocs: (String) -> Unit,
    val onReadDoc: (String) -> Unit,
    val onCloseDoc: () -> Unit,
    val onSaveDoc: (title: String, content: String, pinned: Boolean) -> Unit,
    val onPinDoc: (docId: String, pinned: Boolean) -> Unit,
    val onClearSaveError: () -> Unit
)

data class DocReadResult(
    val ok: Boolean,
    val docId: String,
    val doc: SharedDocItem?,
    val content: String,
    val error: String
)

fun parseSharedDocItem(o: JSONObject): SharedDocItem? {
    val id = o.optString("id", "").trim()
    if (id.isEmpty()) return null
    val title = o.optString("title", "").trim().ifEmpty { "未命名文档" }
    return SharedDocItem(
        id = id,
        workspaceId = o.optString("workspaceId", "").trim(),
        workspaceName = o.optString("workspaceName", "").trim(),
        sourceEngine = o.optString("sourceEngine", "").trim(),
        title = title,
        sourcePath = o.optString("sourcePath", "").trim(),
        pinned = o.optBoolean("pinned", false),
        summary = o.optString("summary", "").trim(),
        updatedAt = o.optLong("updatedAt", 0L)
    )
}

fun parseDocListResult(body: JSONObject): List<SharedDocItem> {
    val arr = body.optJSONArray("docs") ?: return emptyList()
    val out = ArrayList<SharedDocItem>(arr.length())
    for (i in 0 until arr.length()) {
        val item = arr.optJSONObject(i)?.let(::parseSharedDocItem)
        if (item != null) out.add(item)
    }
    return out.sortedWith(
        compareByDescending<SharedDocItem> { it.pinned }
            .thenByDescending { it.updatedAt }
    )
}

fun parseDocReadResult(body: JSONObject): DocReadResult = DocReadResult(
    ok = body.optBoolean("ok", false),
    docId = body.optString("docId", "").trim(),
    doc = body.optJSONObject("doc")?.let(::parseSharedDocItem),
    content = body.optString("content", ""),
    error = body.optString("error", "").trim()
)

fun parseDocSaveResult(body: JSONObject): DocSaveResult = DocSaveResult(
    ok = body.optBoolean("ok", false),
    doc = body.optJSONObject("doc")?.let(::parseSharedDocItem),
    docs = if (body.has("docs")) parseDocListResult(body) else null,
    error = body.optString("error", "").trim()
)

fun visibleDocSourcePath(doc: SharedDocItem?, isSharedMember: Boolean): String {
    if (isSharedMember || doc == null) return ""
    return doc.sourcePath.trim()
}

fun sanitizeDocItemForMember(doc: SharedDocItem, isSharedMember: Boolean): SharedDocItem =
    if (isSharedMember && doc.sourcePath.isNotEmpty()) doc.copy(sourcePath = "") else doc

fun formatSourceEngineLabel(engine: String): String = when (engine.trim().lowercase()) {
    "claude", "claude-code", "claude_code" -> "Claude"
    "codex" -> "Codex"
    "antigravity" -> "Antigravity"
    "gemini" -> "Gemini"
    "musedesk", "custom", "manual", "" -> "空间文档"
    else -> engine.trim().take(16)
}
