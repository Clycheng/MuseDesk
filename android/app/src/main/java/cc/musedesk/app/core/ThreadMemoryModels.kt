package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

data class ThreadMemoryItem(
    val id: String,
    val threadId: String,
    val slot: String,
    val content: String,
    val source: String = "user_explicit",
    val locked: Boolean = false,
    val stale: Boolean = false,
    val status: String = "active",
    val filePath: String = "",
    val updatedAt: Long = 0L
)

data class ThreadMemoryHealth(
    val threadId: String = "",
    val contextTokens: Int = 0,
    val contextWindow: Int = 200_000,
    val usedPercent: Int = 0,
    val estimated: Boolean = false,
    val epochNum: Int = 1,
    val autoHandoff: Boolean = true,
    val softThreshold: Int = 70,
    val hardThreshold: Int = 78,
    val compactionRescues: Int = 0
)

data class ThreadMemoryEpoch(
    val id: String,
    val epochNum: Int,
    val reason: String,
    val contextPercent: Int = 0,
    val carriedCount: Int = 0,
    val createdAt: Long = 0L
)

data class ThreadMemorySnapshot(
    val threadId: String,
    val items: List<ThreadMemoryItem> = emptyList(),
    val epochs: List<ThreadMemoryEpoch> = emptyList(),
    val health: ThreadMemoryHealth = ThreadMemoryHealth(threadId = threadId)
)

data class ThreadMemoryUiState(
    val byThreadId: Map<String, ThreadMemorySnapshot> = emptyMap(),
    val loading: Boolean = false,
    val loadingThreadId: String = "",
    val handoffLoading: Boolean = false,
    val handoffThreadId: String = "",
    val error: String = ""
)

object ThreadMemoryParser {

    val QUICK_SLOTS: List<Pair<String, String>> = listOf(
        "constraint" to "必须遵守",
        "decision" to "已定方案",
        "dead_end" to "踩过的坑",
        "cursor" to "当前进度"
    )

    fun slotLabel(slot: String): String = when (slot.trim()) {
        "constraint" -> "必须遵守"
        "decision" -> "已定方案"
        "dead_end" -> "踩过的坑"
        "working_set" -> "相关文件"
        "fact" -> "关键信息"
        "cursor" -> "当前进度"
        else -> "关键信息"
    }

    fun slotEmoji(slot: String): String = when (slot.trim()) {
        "constraint" -> "📌"
        "decision" -> "✅"
        "dead_end" -> "⚠️"
        "working_set" -> "📄"
        "cursor" -> "📍"
        else -> "📝"
    }

    fun formatTokens(n: Int): String = when {
        n <= 0 -> "0"
        n >= 1_000_000 -> String.format("%.1fM", n / 1_000_000.0)
        n >= 1_000 -> "${(n / 1_000.0).roundToInt()}k"
        else -> n.toString()
    }

    fun parseSnapshot(body: JSONObject, fallbackThreadId: String = ""): ThreadMemorySnapshot? {
        val tid = body.optString("threadId", fallbackThreadId).trim()
        if (tid.isEmpty()) return null
        val items = parseItems(body.optJSONArray("items"), tid)
        val epochs = parseEpochs(body.optJSONArray("epochs"))
        val health = parseHealth(body.optJSONObject("health"), tid)
        return ThreadMemorySnapshot(threadId = tid, items = items, epochs = epochs, health = health)
    }

    private fun parseItems(arr: JSONArray?, fallbackThreadId: String): List<ThreadMemoryItem> {
        if (arr == null) return emptyList()
        val out = ArrayList<ThreadMemoryItem>(arr.length())
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val id = obj.optString("id").trim()
            val content = obj.optString("content").trim()
            if (id.isEmpty() || content.isEmpty()) continue
            val rawStatus = obj.optString("status", "active").trim()
            out.add(ThreadMemoryItem(
                id = id, threadId = obj.optString("threadId", fallbackThreadId).trim(),
                slot = obj.optString("slot", "fact").trim().ifEmpty { "fact" }, content = content,
                source = obj.optString("source", "user_explicit").trim(), locked = obj.optBoolean("locked", false),
                stale = obj.optBoolean("stale", false), status = if (rawStatus == "archived") "archived" else "active",
                filePath = obj.optString("filePath", "").trim(), updatedAt = obj.optLong("updatedAt", 0L)
            ))
        }
        return out
    }

    private fun parseEpochs(arr: JSONArray?): List<ThreadMemoryEpoch> {
        if (arr == null) return emptyList()
        val out = ArrayList<ThreadMemoryEpoch>(arr.length())
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            out.add(ThreadMemoryEpoch(
                id = obj.optString("id").trim().ifEmpty { "ep_$i" },
                epochNum = obj.optInt("epochNum", i + 1),
                reason = obj.optString("reason", "").trim(),
                contextPercent = obj.optDouble("contextPercent", 0.0).roundToInt().coerceIn(0, 100),
                carriedCount = obj.optInt("carriedCount", 0),
                createdAt = obj.optLong("createdAt", 0L)
            ))
        }
        return out
    }

    private fun parseHealth(obj: JSONObject?, threadId: String): ThreadMemoryHealth {
        if (obj == null) return ThreadMemoryHealth(threadId = threadId)
        val soft = obj.optInt("softThreshold", 70).let { if (it > 0) it else 70 }
        val hard = obj.optInt("hardThreshold", 78).let { if (it > 0) it else 78 }.coerceAtLeast(soft + 1)
        val window = obj.optInt("contextWindow", 200_000).let { if (it > 0) it else 200_000 }
        return ThreadMemoryHealth(
            threadId = obj.optString("threadId", threadId).trim().ifEmpty { threadId },
            contextTokens = obj.optInt("contextTokens", 0).coerceAtLeast(0),
            contextWindow = window,
            usedPercent = obj.optDouble("usedPercent", 0.0).roundToInt().coerceIn(0, 100),
            estimated = obj.optBoolean("estimated", false),
            epochNum = obj.optInt("epochNum", 1).coerceAtLeast(1),
            autoHandoff = obj.optBoolean("autoHandoff", true),
            softThreshold = soft,
            hardThreshold = hard,
            compactionRescues = obj.optInt("compactionRescues", 0).coerceAtLeast(0)
        )
    }
}
