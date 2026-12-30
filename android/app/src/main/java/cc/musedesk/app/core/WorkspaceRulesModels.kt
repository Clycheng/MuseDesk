package cc.musedesk.app.core

import org.json.JSONObject

const val MAX_WORKSPACE_ACTIVE_RULES = 30
const val MAX_WORKSPACE_RULE_RUNES = 300

data class WorkspaceRuleItem(
    val id: String,
    val workspaceId: String,
    val content: String,
    val status: String = "active",
    val locked: Boolean = true,
    val updatedAt: Long = 0L
) {
    val isActive: Boolean
        get() = !status.equals("archived", ignoreCase = true)
}

data class WorkspaceRulesState(
    val activeWorkspaceId: String = "",
    val loading: Boolean = false,
    val saving: Boolean = false,
    val pendingRuleIds: Set<String> = emptySet(),
    val items: List<WorkspaceRuleItem> = emptyList(),
    val error: String = "",
    val saveError: String = "",
    val saveSuccessNonce: Int = 0
) {
    val activeCount: Int
        get() = items.count { it.isActive }
}

data class WorkspaceRulesSheetActions(
    val onLoad: (selectedWorkspaceId: String) -> Unit,
    val onUpsert: (editingId: String, content: String) -> Unit,
    val onSetStatus: (ruleId: String, status: String) -> Unit,
    val onDelete: (ruleId: String) -> Unit,
    val onClearSaveError: () -> Unit,
    val onClose: () -> Unit
)

data class WorkspaceRulesResultPayload(
    val ok: Boolean,
    val workspaceId: String,
    val items: List<WorkspaceRuleItem>,
    val error: String
)

fun effectiveRulesWorkspaceId(selectedWorkspaceId: String): String {
    val clean = selectedWorkspaceId.trim()
    return when {
        clean.isEmpty() || clean.equals("all", ignoreCase = true) || clean.equals("ws_shared", ignoreCase = true) ->
            ProtocolParser.GENERAL_WORKSPACE_ID
        else -> clean
    }
}

fun countUnicodeRunes(text: String): Int = if (text.isEmpty()) 0 else text.codePointCount(0, text.length)

fun countActiveRulesExcluding(items: List<WorkspaceRuleItem>, excludeId: String, normContent: String): Int =
    items.count { item ->
        if (!item.isActive) return@count false
        if (excludeId.isNotBlank() && item.id == excludeId) return@count false
        if (normContent.isNotBlank() && item.content.trim().equals(normContent, ignoreCase = true)) return@count false
        true
    }

/**
 * Validates rule content and 30-active-rule cap matching Node `workspace_rules.go:102-143`.
 * Allows editing an existing active rule even when active count is already 30.
 */
fun validateRuleDraft(content: String, editingId: String, items: List<WorkspaceRuleItem>): String? {
    val clean = content.trim()
    if (clean.isEmpty()) return "规矩内容不能为空"
    if (countUnicodeRunes(clean) > MAX_WORKSPACE_RULE_RUNES) {
        return "单条规矩不能超过 $MAX_WORKSPACE_RULE_RUNES 字"
    }
    val existing = editingId.trim().takeIf { it.isNotEmpty() }?.let { id -> items.firstOrNull { it.id == id } }
    val targetIsActive = existing?.isActive ?: true
    if (targetIsActive && countActiveRulesExcluding(items, editingId.trim(), clean) >= MAX_WORKSPACE_ACTIVE_RULES) {
        return "当前空间最多保留 $MAX_WORKSPACE_ACTIVE_RULES 条活跃规矩，请先停用或删除部分旧规矩"
    }
    return null
}

fun parseWorkspaceRulesResult(body: JSONObject): WorkspaceRulesResultPayload {
    val ok = body.optBoolean("ok", false)
    val wsId = body.optString("workspaceId", "").trim()
    val err = body.optString("error", "").trim()
    val arr = body.optJSONArray("items")
    val list = buildList {
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("id", "").trim()
                val text = obj.optString("content", "").trim()
                if (id.isEmpty() || text.isEmpty()) continue
                add(
                    WorkspaceRuleItem(
                        id = id,
                        workspaceId = obj.optString("workspaceId", wsId).trim().ifEmpty { wsId },
                        content = text,
                        status = obj.optString("status", "active").trim().lowercase().ifEmpty { "active" },
                        locked = obj.optBoolean("locked", true),
                        updatedAt = obj.optLong("updatedAt", 0L)
                    )
                )
            }
        }
    }
    return WorkspaceRulesResultPayload(ok = ok, workspaceId = wsId, items = list, error = err)
}
