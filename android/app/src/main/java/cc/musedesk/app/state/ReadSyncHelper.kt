package cc.musedesk.app.state

import cc.musedesk.app.core.ReadCursorItem
import cc.musedesk.app.core.ThreadSummary
import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure Kotlin helper for US-03N3 multi-device read cursor sync (`readCursors`, `thread.read.updated`,
 * `thread.mark_read`), host-switch isolation, and reconnect catch-up fetch construction.
 */
object ReadSyncHelper {

    const val WIRE_TYPE_MARK_READ = "thread.mark_read"

    fun parseReadCursors(raw: Any?): Map<String, ReadCursorItem> =
        ReadSyncCursorCore.parseReadCursors(raw)

    /**
     * Monotonically merges remote read cursors into local `(readWatermarks, readTimestamps)`.
     * Never regresses an existing higher message ID or timestamp.
     */
    fun mergeReadCursors(
        localWatermarks: Map<String, Long>,
        localTimestamps: Map<String, Long>,
        incoming: Map<String, ReadCursorItem>
    ): Pair<Map<String, Long>, Map<String, Long>> =
        ReadSyncCursorCore.mergeReadCursors(localWatermarks, localTimestamps, incoming)

    /** Advances local read state for a single thread monotonically without regressing. */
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

    /** Separates legacy mixed watermark entries (epoch-ms stored in `readWatermarks`) into strict `(dbIds, timestamps)`. */
    fun normalizeLegacyWatermarks(
        rawIds: Map<String, Long>,
        rawTs: Map<String, Long>
    ): Pair<Map<String, Long>, Map<String, Long>> =
        ReadSyncCursorCore.normalizeLegacyWatermarks(rawIds, rawTs)

    /**
     * Builds the `thread.mark_read` command for non-shared-member accounts (Owner & Isolated Tenant).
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
            .put("threadId", tid).put("lastReadMsgId", msgId).put("lastReadTs", ts).put("countableCount", 0)
        val body = JSONObject()
            .put("threadId", tid).put("lastReadMsgId", msgId).put("lastReadTs", ts)
            .put("cursors", JSONArray().put(cursorObj))
        return MarkReadCommand(WIRE_TYPE_MARK_READ, tid, msgId, ts, body)
    }

    /** Resets host-scoped state when switching hosts so read cursors never leak across hosts. */
    fun clearReadStateForHostSwitch(state: MuseDeskUiState): MuseDeskUiState =
        state.copy(readWatermarks = emptyMap(), readTimestamps = emptyMap(), openThreadId = null)

    /** Applies `thread.read.updated` envelope body monotonically to [state]. */
    fun reduceThreadReadUpdated(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val raw = body.opt("cursors") ?: body.opt("readCursors") ?: body
        val incoming = parseReadCursors(raw)
        if (incoming.isEmpty()) return EnvelopeReduction(state)
        val (nextIds, nextTs) = mergeReadCursors(state.readWatermarks, state.readTimestamps, incoming)
        return EnvelopeReduction(state.copy(readWatermarks = nextIds, readTimestamps = nextTs))
    }

    /** Computes reconciled read cursors, `markReadThreadId`, and `catchUpThreadId` during `host.state`. */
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

    fun buildCatchUpFetchBody(thread: ThreadSummary, limit: Int = 40): Pair<Long, JSONObject> =
        ReadSyncCursorCore.buildCatchUpFetchBody(thread, limit)
}
