package cc.musedesk.app.state

import cc.musedesk.app.core.ReadCursorItem
import cc.musedesk.app.core.ThreadSummary
import org.json.JSONArray
import org.json.JSONObject

data class MarkReadCommand(
    val type: String,
    val threadId: String,
    val lastReadMsgId: Long,
    val lastReadTs: Long,
    val body: JSONObject
)

data class HostStateReadSyncResult(
    val readWatermarks: Map<String, Long>,
    val readTimestamps: Map<String, Long>,
    val markReadThreadId: String?,
    val catchUpThreadId: String?
)

internal object ReadSyncCursorCore {
    const val EPOCH_MS_THRESHOLD = 1_000_000_000_000L

    fun parseReadCursors(raw: Any?): Map<String, ReadCursorItem> {
        val out = linkedMapOf<String, ReadCursorItem>()
        fun ingest(fallbackTid: String, obj: JSONObject?) {
            if (obj == null) return
            val tid = obj.optString("threadId", fallbackTid).trim()
            if (tid.isEmpty()) return
            val msgId = maxOf(obj.optLong("lastReadMsgId", 0L), obj.optLong("lastReadMessageId", 0L)).coerceAtLeast(0L)
            val ts = maxOf(obj.optLong("lastReadTs", 0L), obj.optLong("lastReadAt", 0L), obj.optLong("lastTs", 0L)).coerceAtLeast(0L)
            val count = obj.optInt("countableCount", 0).coerceAtLeast(0)
            val updatedAt = obj.optLong("updatedAt", 0L).coerceAtLeast(0L)
            if (msgId == 0L && ts == 0L && count == 0) return
            val prev = out[tid]
            out[tid] = if (prev == null) {
                ReadCursorItem(tid, msgId, ts, count, updatedAt)
            } else {
                ReadCursorItem(
                    threadId = tid,
                    lastReadMsgId = maxOf(prev.lastReadMsgId, msgId),
                    lastReadTs = maxOf(prev.lastReadTs, ts),
                    countableCount = maxOf(prev.countableCount, count),
                    updatedAt = maxOf(prev.updatedAt, updatedAt)
                )
            }
        }
        when (raw) {
            is JSONArray -> for (i in 0 until raw.length()) ingest("", raw.optJSONObject(i))
            is JSONObject -> {
                val keys = raw.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    ingest(key, raw.optJSONObject(key))
                }
            }
        }
        return out
    }

    fun mergeReadCursors(
        localWatermarks: Map<String, Long>,
        localTimestamps: Map<String, Long>,
        incoming: Map<String, ReadCursorItem>
    ): Pair<Map<String, Long>, Map<String, Long>> {
        if (incoming.isEmpty()) return localWatermarks to localTimestamps
        val nextIds = localWatermarks.toMutableMap()
        val nextTs = localTimestamps.toMutableMap()
        for ((tid, cursor) in incoming) {
            if (cursor.lastReadMsgId > 0L) nextIds[tid] = maxOf(nextIds[tid] ?: 0L, cursor.lastReadMsgId)
            if (cursor.lastReadTs > 0L) nextTs[tid] = maxOf(nextTs[tid] ?: 0L, cursor.lastReadTs)
        }
        return nextIds to nextTs
    }

    fun normalizeLegacyWatermarks(
        rawIds: Map<String, Long>,
        rawTs: Map<String, Long>
    ): Pair<Map<String, Long>, Map<String, Long>> {
        val cleanIds = mutableMapOf<String, Long>()
        val cleanTs = rawTs.toMutableMap()
        for ((tid, v) in rawIds) {
            if (v >= EPOCH_MS_THRESHOLD) cleanTs[tid] = maxOf(cleanTs[tid] ?: 0L, v)
            else if (v > 0L) cleanIds[tid] = v
        }
        return cleanIds to cleanTs
    }

    fun buildCatchUpFetchBody(thread: ThreadSummary, limit: Int = 40): Pair<Long, JSONObject> {
        val afterId = thread.messages.maxOfOrNull { it.dbId } ?: 0L
        val body = JSONObject().put("threadId", thread.id).put("limit", limit)
        if (afterId > 0L) body.put("mode", "after").put("afterId", afterId)
        return afterId to body
    }
}

/**
 * Lightweight stateful dedup & anti-burst tracker owned by [MuseDeskController].
 */
class ReadSyncTracker(private val catchUpCooldownMs: Long = 1_500L) {
    private val lastSentCursors = HashMap<String, Pair<Long, Long>>()
    private var lastCatchUpKey: String = ""
    private var lastCatchUpAtMs: Long = 0L

    fun snapshotLastSent(): Map<String, Pair<Long, Long>> = lastSentCursors

    fun recordMarkReadSent(cmd: MarkReadCommand) {
        val prev = lastSentCursors[cmd.threadId]
        val nextId = maxOf(prev?.first ?: 0L, cmd.lastReadMsgId)
        val nextTs = maxOf(prev?.second ?: 0L, cmd.lastReadTs)
        lastSentCursors[cmd.threadId] = nextId to nextTs
    }

    fun shouldSendCatchUp(threadId: String, afterId: Long, nowMs: Long = System.currentTimeMillis()): Boolean {
        val key = "$threadId:$afterId"
        if (key == lastCatchUpKey && nowMs - lastCatchUpAtMs < catchUpCooldownMs) return false
        lastCatchUpKey = key
        lastCatchUpAtMs = nowMs
        return true
    }

    fun onConnected() {
        lastCatchUpKey = ""
        lastCatchUpAtMs = 0L
    }

    fun reset() {
        lastSentCursors.clear()
        lastCatchUpKey = ""
        lastCatchUpAtMs = 0L
    }
}
