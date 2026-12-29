package cc.musedesk.app.state

import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkspaceSearchState
import cc.musedesk.app.core.formatScheduleCountdown
import cc.musedesk.app.core.parseScheduleActionResult
import cc.musedesk.app.core.parseSchedulesState
import cc.musedesk.app.core.parseWorkspaceSearchResult
import cc.musedesk.app.core.searchMemberLocalMessages
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * JVM unit tests for US-03A5 (AC-1 & AC-2) using real Node wire payloads
 * from `node/internal/orchestrator/workspace_search.go` and `scheduler.go`.
 */
class SearchAndSchedulesTest {

    @Test
    fun ac1_parseWorkspaceSearchResult_parsesMessagesAndDocs() {
        val wireBody = JSONObject(
            """
            {
              "ok": true,
              "requestId": "srch_abc123",
              "workspaceId": "ws_alpha",
              "query": "发版",
              "messages": [
                {
                  "messageId": "db-88",
                  "dbId": 88,
                  "threadId": "grp-dev",
                  "threadName": "研发群",
                  "threadType": "group",
                  "sender": "后端工程师",
                  "snippet": "准备 v0.6.30 发版检查",
                  "ts": 1735000000000
                }
              ],
              "docs": [
                {
                  "id": "doc-1",
                  "title": "发版 SOP",
                  "summary": "先跑单测再打签名 APK",
                  "sourceEngine": "antigravity",
                  "updatedAt": 1735000001000
                }
              ]
            }
            """.trimIndent()
        )
        val parsed = parseWorkspaceSearchResult(wireBody)
        assertTrue(parsed.ok)
        assertEquals("srch_abc123", parsed.requestId)
        assertEquals("ws_alpha", parsed.workspaceId)
        assertEquals(1, parsed.messages.size)
        assertEquals(88L, parsed.messages[0].dbId)
        assertEquals("group", parsed.messages[0].threadType)
        assertEquals("后端工程师", parsed.messages[0].sender)
        assertEquals(1, parsed.docs.size)
        assertEquals("发版 SOP", parsed.docs[0].title)
        assertEquals("antigravity", parsed.docs[0].sourceEngine)
    }

    @Test
    fun ac1_reduceWorkspaceSearchResult_dropsStaleRequestIdAndMismatchedWorkspace() {
        val baseState = MuseDeskUiState(
            selectedWorkspaceId = "ws_alpha",
            searchState = WorkspaceSearchState(
                query = "发版",
                activeRequestId = "srch_current",
                workspaceId = "ws_alpha",
                loading = true
            )
        )
        val staleReqEnv = JSONObject()
            .put("type", "workspace.search.result")
            .put(
                "body",
                JSONObject()
                    .put("ok", true)
                    .put("requestId", "srch_old")
                    .put("workspaceId", "ws_alpha")
                    .put("messages", JSONArray().put(JSONObject().put("threadId", "grp-1").put("snippet", "stale")))
                    .put("docs", JSONArray())
            )
        val afterStale = WsEnvelopeReducer.reduce(baseState, staleReqEnv).state
        assertTrue(afterStale.searchState.loading)
        assertTrue(afterStale.searchState.messages.isEmpty())

        val wrongWsEnv = JSONObject()
            .put("type", "workspace.search.result")
            .put(
                "body",
                JSONObject()
                    .put("ok", true)
                    .put("requestId", "srch_current")
                    .put("workspaceId", "ws_beta")
                    .put("messages", JSONArray().put(JSONObject().put("threadId", "grp-beta").put("snippet", "leak")))
                    .put("docs", JSONArray())
            )
        val afterWrongWs = WsEnvelopeReducer.reduce(baseState, wrongWsEnv).state
        assertTrue(afterWrongWs.searchState.loading)
        assertTrue(afterWrongWs.searchState.messages.isEmpty())

        val validEnv = JSONObject()
            .put("type", "workspace.search.result")
            .put(
                "body",
                JSONObject()
                    .put("ok", true)
                    .put("requestId", "srch_current")
                    .put("workspaceId", "ws_alpha")
                    .put("messages", JSONArray().put(JSONObject().put("messageId", "db-9").put("dbId", 9).put("threadId", "grp-alpha").put("threadName", "Alpha 群").put("snippet", "命中发版记录")))
                    .put("docs", JSONArray())
            )
        val afterValid = WsEnvelopeReducer.reduce(baseState, validEnv).state
        assertFalse(afterValid.searchState.loading)
        assertEquals(1, afterValid.searchState.messages.size)
        assertEquals("grp-alpha", afterValid.searchState.messages[0].threadId)
    }

    @Test
    fun ac1_buildWorkspaceSearchBody_normalizesEmptyAndLegacySharedToGeneralSentinel() {
        assertEquals(
            ProtocolParser.GENERAL_WORKSPACE_ID,
            SearchAndSchedulesHelper.buildWorkspaceSearchBody("r1", "", "hello").getString("workspaceId")
        )
        assertEquals(
            ProtocolParser.GENERAL_WORKSPACE_ID,
            SearchAndSchedulesHelper.buildWorkspaceSearchBody("r2", "ws_shared", "hello").getString("workspaceId")
        )
        assertEquals(
            "all",
            SearchAndSchedulesHelper.buildWorkspaceSearchBody("r3", "all", "hello").getString("workspaceId")
        )
        assertEquals(
            "ws_alpha",
            SearchAndSchedulesHelper.buildWorkspaceSearchBody("r4", "ws_alpha", "hello").getString("workspaceId")
        )
    }

    @Test
    fun ac1_searchMemberLocalMessages_enforcesWorkspaceFilterSkipsSystemAndStripsMarker() {
        val alphaThread = ThreadSummary(
            id = "grp-alpha",
            type = "group",
            name = "Alpha 协作群",
            workspaceId = "ws_alpha",
            messages = listOf(
                ChatMessageItem(id = "m1", dbId = 1, from = "system", text = "系统提示：上线核对清单", ts = 100L),
                ChatMessageItem(
                    id = "m2",
                    dbId = 2,
                    from = "agent-1",
                    senderName = "产品经理",
                    text = "结论：准备发布<!--MUSEDESK_DETAILS-->\n详细上线核对清单已完成，确认无阻断。",
                    ts = 200L
                )
            )
        )
        val betaThread = ThreadSummary(
            id = "grp-beta",
            type = "group",
            name = "Beta 群",
            workspaceId = "ws_beta",
            messages = listOf(
                ChatMessageItem(id = "m3", dbId = 3, from = "agent-2", text = "Beta 的上线核对清单", ts = 300L)
            )
        )
        val hits = searchMemberLocalMessages(
            threads = listOf(alphaThread, betaThread),
            selectedWorkspaceId = "ws_alpha",
            query = "上线核对清单"
        )
        assertEquals(1, hits.size)
        assertEquals("grp-alpha", hits[0].threadId)
        assertEquals("产品经理", hits[0].sender)
        assertFalse(hits[0].snippet.contains("MUSEDESK_DETAILS"))
        assertTrue(hits[0].snippet.length <= 140)
    }

    @Test
    fun ac2_schedulesParseFilterPendingAntiDoubleClickAndActionError() {
        val wireBody = JSONObject(
            """
            {
              "schedules": [
                {
                  "id": "sch_alpha",
                  "name": "Alpha 晨报",
                  "threadId": "grp-alpha",
                  "kind": "cron",
                  "cronExpr": "0 9 * * *",
                  "nextRunMs": 1735003600000,
                  "lastStatus": "ok",
                  "lastSummary": "昨日零报错",
                  "runCount": 4,
                  "enabled": true,
                  "workspaceId": "ws_alpha"
                },
                {
                  "id": "sch_fallback_alpha",
                  "name": "Alpha 兜底归属",
                  "threadId": "grp-alpha",
                  "kind": "once",
                  "nextRunMs": 0,
                  "lastStatus": "running",
                  "enabled": true,
                  "workspaceId": ""
                },
                {
                  "id": "sch_beta",
                  "name": "Beta 巡检",
                  "threadId": "grp-beta",
                  "kind": "cron",
                  "cronExpr": "*/15 * * * *",
                  "lastStatus": "ok",
                  "enabled": true,
                  "workspaceId": "ws_beta"
                },
                {
                  "id": "sch_orphan",
                  "name": "未知空间任务",
                  "threadId": "grp-deleted",
                  "kind": "cron",
                  "cronExpr": "0 10 * * *",
                  "lastStatus": "",
                  "enabled": true,
                  "workspaceId": ""
                }
              ]
            }
            """.trimIndent()
        )
        val parsed = parseSchedulesState(wireBody)
        assertEquals(4, parsed.size)

        val threads = listOf(
            ThreadSummary(id = "grp-alpha", type = "group", name = "Alpha", workspaceId = "ws_alpha"),
            ThreadSummary(id = "grp-beta", type = "group", name = "Beta", workspaceId = "ws_beta")
        )
        val alphaOnly = SearchAndSchedulesHelper.filterSchedulesByWorkspace(parsed, threads, "ws_alpha")
        assertEquals(listOf("sch_alpha", "sch_fallback_alpha"), alphaOnly.map { it.id })

        val okJob = parsed[0]
        val runningJob = parsed[1]
        assertTrue(SearchAndSchedulesHelper.canRunScheduleNow(okJob, emptySet()))
        assertFalse(SearchAndSchedulesHelper.canRunScheduleNow(okJob, setOf("sch_alpha")))
        assertFalse(SearchAndSchedulesHelper.canRunScheduleNow(runningJob, emptySet()))

        val stateWithPending = MuseDeskUiState(
            schedules = parsed,
            schedulesLoading = true,
            pendingScheduleIds = setOf("sch_alpha")
        )
        val errEnv = JSONObject()
            .put("type", "schedules.action.result")
            .put("body", JSONObject().put("ok", false).put("error", "该任务正在执行中，请勿重复试跑"))
        val (okFlag, errText) = parseScheduleActionResult(errEnv.getJSONObject("body"))
        assertFalse(okFlag)
        assertEquals("该任务正在执行中，请勿重复试跑", errText)

        val afterErr = WsEnvelopeReducer.reduce(stateWithPending, errEnv).state
        assertTrue(afterErr.pendingScheduleIds.isEmpty())
        assertFalse(afterErr.schedulesLoading)
        assertEquals("该任务正在执行中，请勿重复试跑", afterErr.toastMessage)
    }

    @Test
    fun ac2_formatScheduleCountdown_formatsChineseDurationsAndPaused() {
        val now = 1_735_000_000_000L
        assertEquals("已暂停", formatScheduleCountdown(0L, now))
        assertEquals("已暂停", formatScheduleCountdown(now + 12 * 60_000L, now, enabled = false))
        assertEquals("即将触发", formatScheduleCountdown(now - 1000L, now))
        assertEquals("1 分钟内", formatScheduleCountdown(now + 30_000L, now))
        assertEquals("12 分钟后", formatScheduleCountdown(now + 12 * 60_000L, now))
        assertEquals("2 小时后", formatScheduleCountdown(now + 2 * 3_600_000L, now))
        assertEquals("3 天后", formatScheduleCountdown(now + 3 * 86_400_000L, now))
    }

    @Test
    fun ac1_timeoutAndDisconnectClearLoadingAndRemoteResults() {
        val loadingState = MuseDeskUiState(
            selectedWorkspaceId = "ws_alpha",
            searchState = WorkspaceSearchState(
                query = "构建",
                activeRequestId = "srch_1",
                workspaceId = "ws_alpha",
                loading = true
            )
        )
        val timedOut = SearchAndSchedulesHelper.applySearchTimeout(loadingState, "srch_1")
        assertFalse(timedOut.searchState.loading)
        assertTrue(timedOut.searchState.error.contains("超时"))

        val disconnected = SearchAndSchedulesHelper.clearRemoteSearchOnDisconnect(loadingState)
        assertFalse(disconnected.loading)
        assertEquals("", disconnected.activeRequestId)
        assertTrue(disconnected.messages.isEmpty())
        assertTrue(disconnected.error.contains("断开"))
    }
}
