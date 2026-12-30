package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

data class BuiltinEngineStatusItem(
    val id: String,
    val displayName: String = "",
    val installed: Boolean = false,
    val loggedIn: Boolean = false,
    val version: String = ""
) {
    val title: String get() = displayName.ifBlank { id }
}

data class CustomEngineItem(
    val id: String,
    val displayName: String = "",
    val kind: String = "api_openai",
    val provider: String = "",
    val baseUrl: String = "",
    val model: String = "",
    val contextWindow: Int = 128_000,
    val enabled: Boolean = true,
    val enableTools: Boolean = true,
    val hasApiKey: Boolean = false,
    val apiKeyPreview: String = "",
    val envVarMissing: Boolean = false,
    val command: String = "",
    val installed: Boolean? = null,
    val version: String = ""
) {
    val title: String get() = displayName.ifBlank { id }
    val isApiFamily: Boolean get() = kind == "api_openai" || kind == "api_anthropic"
}

data class ApiEnginePreset(
    val id: String,
    val label: String,
    val kind: String,
    val provider: String,
    val baseUrl: String,
    val model: String,
    val contextWindow: Int
)

val MOBILE_API_ENGINE_PRESETS: List<ApiEnginePreset> = listOf(
    ApiEnginePreset("deepseek", "DeepSeek", "api_openai", "deepseek", "https://api.deepseek.com/v1", "deepseek-chat", 128_000),
    ApiEnginePreset("openai", "OpenAI", "api_openai", "openai", "https://api.openai.com/v1", "gpt-4o", 128_000),
    ApiEnginePreset("anthropic", "Anthropic", "api_anthropic", "anthropic", "https://api.anthropic.com", "claude-sonnet-4-20250514", 200_000),
    ApiEnginePreset("kimi-api", "Kimi", "api_openai", "kimi", "https://api.moonshot.cn/v1", "moonshot-v1-128k", 128_000),
    ApiEnginePreset("qwen", "通义千问", "api_openai", "qwen", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-plus", 131_072),
    ApiEnginePreset("ollama", "Ollama", "api_openai", "ollama", "http://127.0.0.1:11434/v1", "qwen2.5-coder:14b", 32_768)
)

data class EngineTestResultItem(
    val ok: Boolean,
    val latencyMs: Long = 0L,
    val version: String = "",
    val resolvedPath: String = "",
    val error: String = ""
)

data class ApiEngineDraft(
    val editingId: String = "",
    val displayName: String = "",
    val slug: String = "",
    val kind: String = "api_openai",
    val provider: String = "custom",
    val baseUrl: String = "",
    val model: String = "",
    val apiKey: String = "",
    val clearApiKey: Boolean = false,
    val hasSavedKey: Boolean = false,
    val enabled: Boolean = true,
    val enableTools: Boolean = true,
    val contextWindow: Int = 128_000
)

data class CustomEnginesUiState(
    val loaded: Boolean = false,
    val loading: Boolean = false,
    val saving: Boolean = false,
    val deletingId: String = "",
    val testingId: String = "",
    val configPath: String = "",
    val builtinEngines: List<BuiltinEngineStatusItem> = emptyList(),
    val customEngines: List<CustomEngineItem> = emptyList(),
    val testResults: Map<String, EngineTestResultItem> = emptyMap(),
    val formTestResult: EngineTestResultItem? = null,
    val notice: String = "",
    val error: String = "",
    val secretClearNonce: Int = 0
) {
    val isBusy: Boolean get() = loading || saving || deletingId.isNotEmpty() || testingId.isNotEmpty()
}

data class CustomEnginesSheetActions(
    val onRefresh: () -> Unit = {},
    val onUpsert: (ApiEngineDraft) -> Unit = {},
    val onDelete: (String) -> Unit = {},
    val onTestExisting: (CustomEngineItem) -> Unit = {},
    val onTestDraft: (ApiEngineDraft) -> Unit = {},
    val onCloseSheet: () -> Unit = {}
)

private val ENGINE_SLUG_RE = Regex("^[a-z0-9][a-z0-9_-]{0,31}$")
private val HTTP_URL_RE = Regex("^https?://\\S+$", RegexOption.IGNORE_CASE)
private val BUILTIN_IDS = setOf("claude", "codex", "antigravity", "gemini", "opencode", "kimi")

fun isLocalEndpoint(baseUrl: String): Boolean {
    val host = runCatching { URI(baseUrl.trim()).host?.lowercase().orEmpty() }.getOrDefault("")
    return host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "[::1]" || host == "0.0.0.0"
}

fun validateApiEngineDraft(draft: ApiEngineDraft, forTest: Boolean = false): String? {
    if (draft.kind != "api_openai" && draft.kind != "api_anthropic") return "手机端仅支持编辑 API 协议引擎，CLI/兼容引擎请在桌面端编辑"
    val cleanName = draft.displayName.trim()
    if (!forTest && (cleanName.isEmpty() || cleanName.length > 32)) return "引擎名称需为 1–32 个字符"
    val cleanSlug = draft.slug.trim().lowercase()
    if (!forTest && draft.editingId.isEmpty() && cleanSlug.isNotEmpty()) {
        if (!ENGINE_SLUG_RE.matches(cleanSlug) || BUILTIN_IDS.contains(cleanSlug)) return "ID 仅支持小写字母/数字/-/_，且不可与内置引擎重名"
    }
    val cleanUrl = draft.baseUrl.trim()
    if (!HTTP_URL_RE.matches(cleanUrl)) return "接口地址须以 http:// 或 https:// 开头"
    if (draft.model.trim().isEmpty()) return "请填写模型名称"
    val allowsEmptyKey = draft.provider.equals("ollama", ignoreCase = true) || isLocalEndpoint(cleanUrl)
    val keepsExisting = draft.editingId.isNotEmpty() && draft.hasSavedKey && !draft.clearApiKey
    if (!allowsEmptyKey && draft.apiKey.trim().isEmpty() && !keepsExisting) return "请填写 API Key（或 \$ENV_VAR 环境变量名）"
    return null
}

fun parseBuiltinEngineList(arr: JSONArray?): List<BuiltinEngineStatusItem> = buildList {
    if (arr == null) return@buildList
    for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val id = o.optString("engine", o.optString("id", "")).trim().lowercase()
        if (id.isEmpty()) continue
        add(BuiltinEngineStatusItem(
            id = id, displayName = o.optString("displayName", id).trim(),
            installed = o.optBoolean("installed", false),
            loggedIn = o.optBoolean("loggedIn", false),
            version = o.optString("version", "").trim()
        ))
    }
}

fun parseCustomEngineList(arr: JSONArray?): List<CustomEngineItem> = buildList {
    if (arr == null) return@buildList
    for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val id = o.optString("id", "").trim().lowercase()
        if (id.isEmpty()) continue
        add(CustomEngineItem(
            id = id, displayName = o.optString("displayName", id).trim(),
            kind = o.optString("kind", "api_openai").trim().ifEmpty { "api_openai" },
            provider = o.optString("provider", "").trim(),
            baseUrl = o.optString("baseUrl", "").trim(),
            model = o.optString("model", "").trim(),
            contextWindow = o.optInt("contextWindow", 128_000).coerceAtLeast(1024),
            enabled = o.optBoolean("enabled", true),
            enableTools = o.optBoolean("enableTools", true),
            hasApiKey = o.optBoolean("hasApiKey", false),
            apiKeyPreview = o.optString("apiKeyPreview", "").trim(),
            envVarMissing = o.optBoolean("envVarMissing", false),
            command = o.optString("command", "").trim(),
            installed = if (o.has("installed") && !o.isNull("installed")) o.optBoolean("installed") else null,
            version = o.optString("version", "").trim()
        ))
    }
}

fun formatCustomEnginesEntryTrailing(state: CustomEnginesUiState): String = when {
    state.isBusy -> "处理中…"
    !state.loaded -> "配置 ›"
    state.customEngines.isEmpty() -> "内置 ${state.builtinEngines.count { it.loggedIn }} ›"
    else -> "${state.customEngines.size} 自定义 ›"
}
