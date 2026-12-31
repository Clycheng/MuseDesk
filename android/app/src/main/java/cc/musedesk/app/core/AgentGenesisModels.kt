package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject

private val GENESIS_ID_RE = Regex("^[a-zA-Z0-9_-]{4,64}$")
const val GENESIS_MAX_PROMPT_CHARS = 2000
const val GENESIS_MAX_FILES = 5
const val GENESIS_MAX_FILE_BYTES = 10L * 1024L * 1024L
const val GENESIS_MAX_TOTAL_BYTES = 25L * 1024L * 1024L
const val GENESIS_CHUNK_BYTES = 512 * 1024
const val GENESIS_MAX_CHUNKS = 32
val GENESIS_ALLOWED_EXTENSIONS = setOf(".md", ".txt", ".csv", ".tsv", ".json", ".docx", ".pdf")

enum class AgentGenesisPhase { IDLE, RUNNING, READY, CONFIRMING, ERROR }

data class GenesisUploadItem(
    val fileId: String,
    val fileName: String,
    val totalSize: Long,
    val receivedBytes: Long = 0L,
    val done: Boolean = false,
    val error: String = ""
)

data class GenesisUploadAckPayload(
    val ok: Boolean,
    val genesisId: String,
    val fileId: String,
    val chunkIndex: Int,
    val receivedBytes: Long,
    val done: Boolean,
    val error: String
)

data class AgentGenesisDraft(
    val name: String,
    val role: String,
    val engine: String = "",
    val summary: String = "",
    val strengths: List<String> = emptyList(),
    val redLines: List<String> = emptyList(),
    val instructions: String = "",
    val greeting: String = "",
    val customSkillName: String = "",
    val degraded: Boolean = false,
    val degradedReason: String = ""
)

data class AgentGenesisUiState(
    val sheetOpen: Boolean = false,
    val genesisId: String = "",
    val prompt: String = "",
    val selectedEngine: String = "",
    val phase: AgentGenesisPhase = AgentGenesisPhase.IDLE,
    val act: String = "",
    val progress: Int = 0,
    val statusMessage: String = "",
    val errorCode: String = "",
    val error: String = "",
    val draft: AgentGenesisDraft? = null,
    val includeCustomSkill: Boolean = true,
    val editedName: String = "",
    val editedRole: String = "",
    val editedGreeting: String = "",
    val cancelling: Boolean = false,
    val uploadedFiles: List<GenesisUploadItem> = emptyList(),
    val uploading: Boolean = false,
    val uploadError: String = "",
    val lastAckedFileId: String = "",
    val lastAckedChunkIndex: Int = -1,
    val lastAckOk: Boolean = true,
    val lastConfirmedThreadId: String = "",
    val lastConfirmedSeq: Long = 0L
)

data class AgentGenesisEventPayload(
    val genesisId: String,
    val act: String,
    val status: String,
    val progress: Int,
    val message: String,
    val errorCode: String,
    val degraded: Boolean,
    val degradedReason: String,
    val draft: AgentGenesisDraft?
)

fun isValidGenesisId(id: String): Boolean = GENESIS_ID_RE.matches(id.trim())

fun generateGenesisId(rawUuid: String): String {
    val clean = rawUuid.replace("-", "").filter { it.isLetterOrDigit() }.take(12)
    return "gen_${clean.ifEmpty { "0000" }}"
}

private fun parseStringList(arr: JSONArray?): List<String> {
    if (arr == null) return emptyList()
    return buildList {
        for (i in 0 until arr.length()) {
            val s = arr.optString(i, "").trim()
            if (s.isNotEmpty()) add(s)
        }
    }
}

fun parseGenesisDraft(obj: JSONObject?): AgentGenesisDraft? {
    if (obj == null) return null
    val name = obj.optString("name", "").trim()
    val role = obj.optString("role", "").trim()
    if (name.isEmpty() && role.isEmpty()) return null
    val skillObj = obj.optJSONObject("customSkill")
    val skillName = skillObj?.optString("displayName", "")?.trim()
        ?.ifEmpty { skillObj.optString("skillId", "").trim() }.orEmpty()
    return AgentGenesisDraft(
        name = name.ifEmpty { "定制 AI 员工" },
        role = role.ifEmpty { "全能专家" },
        engine = obj.optString("engine", "").trim(),
        summary = obj.optString("summary", "").trim(),
        strengths = parseStringList(obj.optJSONArray("strengths")),
        redLines = parseStringList(obj.optJSONArray("redLines")),
        instructions = obj.optString("instructions", "").trim(),
        greeting = obj.optString("greeting", "").trim(),
        customSkillName = skillName,
        degraded = obj.optBoolean("degraded", false),
        degradedReason = obj.optString("degradedReason", "").trim()
    )
}

fun parseGenesisEventPayload(body: JSONObject): AgentGenesisEventPayload = AgentGenesisEventPayload(
    genesisId = body.optString("genesisId", "").trim(),
    act = body.optString("act", "").trim(),
    status = body.optString("status", "").trim().lowercase(),
    progress = body.optInt("progress", 0).coerceIn(0, 100),
    message = body.optString("message", "").trim(),
    errorCode = body.optString("errorCode", "").trim(),
    degraded = body.optBoolean("degraded", false),
    degradedReason = body.optString("degradedReason", "").trim(),
    draft = parseGenesisDraft(body.optJSONObject("draft"))
)

fun formatGenesisActLabel(act: String): String = when (act) {
    "act1_identity" -> "第一幕 · 塑形身份与岗位定位"
    "act2_skills" -> "第二幕 · 匹配与编写专属技能"
    "act3_rehearsal" -> "第三幕 · 场景预演与盲区加固"
    "act4_ready" -> "第四幕 · 员工档案已就绪"
    else -> "正在孵化定制 AI 员工…"
}
