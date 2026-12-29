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

/**
 * Pure Kotlin helper for US-03N3 multi-device read cursor sync (`readCursors`, `thread.read.updated`,
 * `thread.mark_read`), host-switch isolation, and reconnect catch-up fetch construction.
 */
object ReadSyncHelper {

    const val WIRE_TYPE_MARK_READ = "thread.mark_read"
    private const val EPOCH_MS_THRESHOLD = 1_000_000_000_000L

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
            is JSONArray -> {
                for (i in 0 until raw.length()) ingest("", raw.optJSONObject(i))
            }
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

    /**
     * Monotonically merges remote read cursors into local `(readWatermarks, readTimestamps)`.
     * Never regresses an existing higher message ID or timestamp.
     */
    fun mergeReadCursors(
        localWatermarks: Map<String, Long>,
        localTimestamps: Map<String, Long>,
        incoming: Map<String, ReadCursorItem>
    ): Pair<Map<String, Long>, Map<String, Long>> {
        if (incoming.isEmpty()) return localWatermarks to localTimestamps
        val nextIds = localWatermarks.toMutableMap()
        val nextTs = localTimestamps.toMutableMap()
        for ((tid, cursor) in incoming) {
            if (cursor.lastReadMsgId > 0L) {
                nextIds[tid] = maxOf(nextIds[tid] ?: 0L, cursor.lastReadMsgId)
            }
            if (cursor.lastReadTs > 0L) {
                nextTs[tid] = maxOf(nextTs[tid] ?: 0L, cursor.lastReadTs)
            }
        }
        return nextIds to nextTs
    }

    /**
     * Advances local read state for a single thread monotonically without regressing.
     */
    fun advanceLocalReadState(
        state: MuseDeskUiState,
        threadId: String,
        msgId: Long,
        ts: Long
    ): Pair<Map<String, Long>, Map<String, Long>> {
        val prevId = state.readWatermarks[threadId] ?: 0L
        val prevTs = state.readTimestamps[threadId] ?: 0L
        val nextIds = if (msgId > prevId) state.readWatermarks + (threadId to msgId) else state.readWatermarks
        val nextTs = if (ts > prevTs) state.readTimestamps + (threadId to ts) else state.readTimestamps
        return nextIds to nextTs
    }

    /**
     * Separates legacy mixed watermark entries (where epoch-ms timestamps were stored in `readWatermarks`)
     * into strict `(dbIds, timestamps)` maps.
     */
    fun normalizeLegacyWatermarks(
        rawIds: Map<String, Long>,
        rawTs: Map<String, Long>
    ): Pair<Map<String, Long>, Map<String, Long>> {
        val cleanIds = mutableMapOf<String, Long>()
        val cleanTs = rawTs.toMutableMap()
        for ((tid, v) in rawIds) {
            if (v >= EPOCH_MS_THRESHOLD) {
                cleanTs[tid] = maxOf(cleanTs[tid] ?: 0L, v)
            } else if (v > 0L) {
                cleanIds[tid] = v
            }
        }
        return cleanIds to cleanTs
    }

    /**
     * Builds the `thread.mark_read` command for Owner accounts only.
     * Security red line: returns `null` when `state.isSharedMember == true`.
     * Deduplicates against [lastSent] so identical or older cursors are never re-emitted.
     */
    fun buildMarkReadCommand(
        state: MuseDeskUiState,
        threadId: String,
        lastSent: Map<String, Pair<Long, Long>> = emptyMap()
    ): MarkReadCommand? {
        if (state.isSharedMember) return null
        val tid = threadId.trim()
        if (tid.isEmpty()) return null
        val th = state.threads.firstOrNull { it.id == tid }
        val msgId = maxOf(
            th?.lastMessageId ?: 0L,
            th?.messages?.maxOfOrNull { it.dbId } ?: 0L,
            state.readWatermarks[tid] ?: 0L
        )
        val ts = maxOf(
            th?.lastMessageAt ?: 0L,
            th?.messages?.maxOfOrNull { it.ts } ?: 0L,
            state.readTimestamps[tid] ?: 0L
        )
        if (msgId <= 0L && ts <= 0L) return null
        val prev = lastSent[tid]
        if (prev != null && prev.first >= msgId && prev.second >= ts) return null
        val cursorObj = JSONObject()
            .put("threadId", tid)
            .put("lastReadMsgId", msgId)
            .put("lastReadTs", ts)
            .put("countableCount", 0)
        val body = JSONObject()
            .put("threadId", tid)
            .put("lastReadMsgId", msgId)
            .put("lastReadTs", ts)
            .put("cursors", JSONArray().put(cursorObj))
        return MarkReadCommand(
            type = WIRE_TYPE_MARK_READ,
            threadId = tid,
            lastReadMsgId = msgId,
            lastReadTs = ts,
            body = body
        )
    }

    /**
     * Resets host-scoped state when switching hosts so read cursors never leak across hosts.
     */
    fun clearReadStateForHostSwitch(state: MuseDeskUiState): MuseDeskUiState {
        return state.copy(
            readWatermarks = emptyMap(),
            readTimestamps = emptyMap(),
            openThreadId = null
        )
    }

    /**
     * Applies `thread.read.updated` envelope body monotonically to [state].
     */
    fun reduceThreadReadUpdated(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val raw = body.opt("cursors") ?: body.opt("readCursors") ?: body
        val incoming = parseReadCursors(raw)
        if (incoming.isEmpty()) return EnvelopeReduction(state)
        val (nextIds, nextTs) = mergeReadCursors(state.readWatermarks, state.readTimestamps, incoming)
        return EnvelopeReduction(state.copy(readWatermarks = nextIds, readTimestamps = nextTs))
    }

    /**
     * Computes reconciled read cursors, `markReadThreadId`, and `catchUpThreadId` during `host.state`.
     */
    fun reconcileHostStateReadSync(
        prevState: MuseDeskUiState,
        mergedThreads: List<ThreadSummary>,
        remoteCursors: Map<String, ReadCursorItem>,
        nextIsSharedMember: Boolean
    ): HostStateReadSyncResult {
        var (nextIds, nextTs) = mergeReadCursors(prevState.readWatermarks, prevState.readTimestamps, remoteCursors)
        val openTh = prevState.openThreadId?.let { oid -> mergedThreads.firstOrNull { it.id == oid } }
        if (openTh != null) {
            val openMsgId = maxOf(openTh.lastMessageId, openTh.messages.maxOfOrNull { it.dbId } ?: 0L)
            val openMsgTs = maxOf(openTh.lastMessageAt, openTh.messages.maxOfOrNull { it.ts } ?: 0L)
            if (openMsgId > 0L) nextIds = nextIds + (openTh.id to maxOf(nextIds[openTh.id] ?: 0L, openMsgId))
            if (openMsgTs > 0L) nextTs = nextTs + (openTh.id to maxOf(nextTs[openTh.id] ?: 0L, openMsgTs))
        }
        val shouldCatchUp = openTh != null && (
            openTh.messages.any { it.dbId > 0L } || openTh.totalMessages > 0 || openTh.lastMessageId > 0L
        )
        return HostStateReadSyncResult(
            readWatermarks = nextIds,
            readTimestamps = nextTs,
            markReadThreadId = if (openTh != null && !nextIsSharedMember) openTh.id else null,
            catchUpThreadId = if (shouldCatchUp) openTh?.id else null
        )
    }

    fun preserveNeedsUser(prev: ThreadSummary?, incoming: ThreadSummary): Boolean = when {
        incoming.needsUser -> true
        incoming.lastMessageFrom == "user" -> false
        prev != null && prev.needsUser &&
            incoming.lastMessageId <= prev.lastMessageId &&
            incoming.lastMessageAt <= prev.lastMessageAt -> true
        else -> false
    }

    fun markThreadReadLocal(
        state: MuseDeskUiState,
        threadId: String,
        fallbackNowMs: Long = 0L
    ): Pair<Map<String, Long>, Map<String, Long>> {
        val th = state.threads.firstOrNull { it.id == threadId }
        val msgId = maxOf(th?.lastMessageId ?: 0L, th?.messages?.maxOfOrNull { it.dbId } ?: 0L)
        val ts = maxOf(th?.lastMessageAt ?: 0L, th?.messages?.maxOfOrNull { it.ts } ?: 0L, fallbackNowMs)
        return advanceLocalReadState(state, threadId, msgId, ts)
    }

    /**
     * Builds a `thread.messages.fetch` body for reconnect / foreground catch-up (`mode="after"` when messages exist).
     */
    fun buildCatchUpFetchBody(thread: ThreadSummary, limit: Int = 40): Pair<Long, JSONObject> {
        val afterId = thread.messages.maxOfOrNull { it.dbId } ?: 0L
        val body = JSONObject().put("threadId", thread.id).put("limit", limit)
        if (afterId > 0L) {
            body.put("mode", "after").put("afterId", afterId)
        }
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
