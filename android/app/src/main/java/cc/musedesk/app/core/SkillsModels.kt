package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject

val SKILL_SOURCE_FILTERS: List<Pair<String, String>> = listOf(
    "all" to "全部", "official" to "官方内置", "private" to "私有技能", "agent" to "员工专属"
)

data class SkillItem(
    val name: String,
    val displayName: String = "",
    val description: String = "",
    val category: String = "",
    val source: String = "private",
    val version: String = "",
    val readonly: Boolean = false,
    val agentId: String = "",
    val enabled: Boolean = true,
    val mountedEngines: List<String> = emptyList()
) {
    val isReadonly: Boolean get() = readonly || source.equals("official", ignoreCase = true)
    val title: String get() = displayName.ifBlank { name }
    val uniqueKey: String get() = "$source:$agentId:$name"
}

data class SkillsLibraryState(
    val loaded: Boolean = false,
    val refreshing: Boolean = false,
    val skills: List<SkillItem> = emptyList(),
    val pendingSkillNames: Set<String> = emptySet(),
    val error: String = ""
)

data class SkillsSheetActions(
    val onRefresh: () -> Unit = {},
    val onToggle: (name: String, enabled: Boolean) -> Unit = { _, _ -> },
    val onRemove: (SkillItem) -> Unit = {},
    val onCloseSheet: () -> Unit = {}
)

data class SkillSyncResultPayload(
    val ok: Boolean,
    val action: String,
    val name: String,
    val enabled: Boolean?,
    val error: String
)

fun parseSkillsArray(arr: JSONArray?): List<SkillItem> {
    if (arr == null) return emptyList()
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val name = o.optString("name", "").trim()
            if (name.isEmpty()) continue
            val engArr = o.optJSONArray("mountedEngines")
            val engines = buildList {
                if (engArr != null) {
                    for (j in 0 until engArr.length()) {
                        val e = engArr.optString(j, "").trim()
                        if (e.isNotEmpty()) add(e)
                    }
                }
            }
            add(
                SkillItem(
                    name = name,
                    displayName = o.optString("displayName", "").trim(),
                    description = o.optString("description", "").trim(),
                    category = o.optString("category", "").trim(),
                    source = o.optString("source", "private").trim().lowercase().ifEmpty { "private" },
                    version = o.optString("version", "").trim(),
                    readonly = o.optBoolean("readonly", false),
                    agentId = o.optString("agentId", "").trim(),
                    enabled = o.optBoolean("enabled", true),
                    mountedEngines = engines
                )
            )
        }
    }
}

fun parseSkillSyncResult(body: JSONObject): SkillSyncResultPayload = SkillSyncResultPayload(
    ok = body.optBoolean("ok", false),
    action = body.optString("action", "").trim().lowercase(),
    name = body.optString("name", "").trim(),
    enabled = if (body.has("enabled")) body.optBoolean("enabled", false) else null,
    error = body.optString("error", "").trim()
)

fun skillSourceLabel(source: String): String = when (source.trim().lowercase()) {
    "official" -> "官方内置"
    "agent" -> "员工专属"
    else -> "私有技能"
}

fun formatSkillsEntryTrailing(state: SkillsLibraryState): String {
    if (!state.loaded && state.skills.isEmpty()) return "管理 ›"
    val enabledCount = state.skills.count { it.enabled }
    return "$enabledCount/${state.skills.size} 启用 ›"
}
