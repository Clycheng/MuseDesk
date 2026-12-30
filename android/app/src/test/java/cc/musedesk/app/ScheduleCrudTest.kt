package cc.musedesk.app

import cc.musedesk.app.core.ScheduleCrudHelper
import cc.musedesk.app.core.ScheduleItem
import cc.musedesk.app.core.ScheduleUpsertDraft
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.parseSchedulesState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesActions
import cc.musedesk.app.state.SearchAndSchedulesHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScheduleCrudTest {

    @Test
    fun `parses and round-trips fallbackEngine notifyChannels probeType and probeConfigJson without data loss`() {
        val body = JSONObject().put(
            "schedules",
            JSONArray().put(
                JSONObject()
                    .put("id", "sch-1")
                    .put("name", "巡检日志")
                    .put("threadId", "dm-ops")
                    .put("prompt", "检查错误日志")
                    .put("kind", "cron")
                    .put("cronExpr", "*/30 * * * *")
                    .put("enabled", true)
                    .put("fallbackEngine", false)
                    .put("notifyChannels", false)
                    .put("probeType", "diag_error")
                    .put("probeConfigJson", "{\"minSeverity\":\"error\"}")
            )
        )
        val parsed = parseSchedulesState(body)
        assertEquals(1, parsed.size)
        val item = parsed[0]
        assertFalse(item.fallbackEngine)
        assertFalse(item.notifyChannels)
        assertEquals("diag_error", item.probeType)
        assertEquals("{\"minSeverity\":\"error\"}", item.probeConfigJson)

        val draft = ScheduleCrudHelper.fromItem(item).copy(name = "巡检线上错误")
        assertNull(ScheduleCrudHelper.validateDraft(draft))
        val payload = ScheduleCrudHelper.buildUpsertBody(draft)
        assertEquals("sch-1", payload.getString("id"))
        assertEquals("巡检线上错误", payload.getString("name"))
        assertFalse(payload.getBoolean("fallbackEngine"))
        assertFalse(payload.getBoolean("notifyChannels"))
        assertEquals("diag_error", payload.getString("probeType"))
        assertEquals("{\"minSeverity\":\"error\"}", payload.getString("probeConfigJson"))
    }

    @Test
    fun `validates blank fields and builds delete payload`() {
        assertNotNull(ScheduleCrudHelper.validateDraft(ScheduleUpsertDraft(name = "", threadId = "t1", prompt = "p", cronExpr = "0 9 * * *")))
        assertNotNull(ScheduleCrudHelper.validateDraft(ScheduleUpsertDraft(name = "n", threadId = "", prompt = "p", cronExpr = "0 9 * * *")))
        assertNotNull(ScheduleCrudHelper.validateDraft(ScheduleUpsertDraft(name = "n", threadId = "t1", prompt = "", cronExpr = "0 9 * * *")))
        assertNotNull(ScheduleCrudHelper.validateDraft(ScheduleUpsertDraft(name = "n", threadId = "t1", prompt = "p", cronExpr = "")))
        // once schedule does not require cronExpr
        assertNull(ScheduleCrudHelper.validateDraft(ScheduleUpsertDraft(name = "n", threadId = "t1", prompt = "p", kind = "once", cronExpr = "", runAtMs = 1799999999000L)))
        assertEquals("sch-9", ScheduleCrudHelper.buildDeleteBody(" sch-9 ").getString("id"))
    }

    @Test
    fun `upsert error preserves draft via scheduleSaveError, ok increments successNonce, and delete converges via schedules state`() {
        val isoState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT,
            schedules = listOf(ScheduleItem(id = "sch-1", name = "早报", threadId = "dm-1", prompt = "生成早报", cronExpr = "0 9 * * *"))
        )
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val flow = MutableStateFlow(isoState)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = SearchAndSchedulesActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow) {}
            assertTrue(actions.upsertSchedule(ScheduleUpsertDraft(name = "高频任务", threadId = "dm-1", prompt = "跑一下", cronExpr = "* * * * *")))
            assertTrue(flow.value.scheduleSaving)
            assertFalse(actions.upsertSchedule(ScheduleUpsertDraft(name = "防连点", threadId = "dm-1", prompt = "x", cronExpr = "0 9 * * *")))

            // Node rejects <5m interval
            val errRed = SearchAndSchedulesHelper.reduceScheduleActionResult(
                flow.value,
                JSONObject().put("ok", false).put("error", "周期任务最小间隔为 5 分钟")
            ).state
            assertFalse(errRed.scheduleSaving)
            assertEquals("周期任务最小间隔为 5 分钟", errRed.scheduleSaveError)
            assertEquals(0, errRed.scheduleSaveSuccessNonce)

            // Retry with valid 30m cron succeeds
            flow.value = errRed
            assertTrue(actions.upsertSchedule(ScheduleUpsertDraft(name = "巡检", threadId = "dm-1", prompt = "跑一下", cronExpr = "*/30 * * * *")))
            val okRed = SearchAndSchedulesHelper.reduceScheduleActionResult(
                flow.value,
                JSONObject().put("ok", true)
            ).state
            assertFalse(okRed.scheduleSaving)
            assertEquals("", okRed.scheduleSaveError)
            assertEquals(1, okRed.scheduleSaveSuccessNonce)

            // Timeout fallback clears saving
            val timedOut = SearchAndSchedulesHelper.applyScheduleSaveTimeout(okRed.copy(scheduleSaving = true))
            assertFalse(timedOut.scheduleSaving)
            assertTrue(timedOut.scheduleSaveError.contains("超时"))

            // Delete sends schedules.delete and converges when schedules.state drops the item
            flow.value = okRed
            assertTrue(actions.deleteSchedule("sch-1"))
            assertEquals("schedules.delete", sent.last().first)
            assertTrue(flow.value.pendingScheduleIds.contains("sch-1"))
            val afterDel = SearchAndSchedulesHelper.reduceSchedulesState(
                flow.value,
                JSONObject().put("schedules", JSONArray())
            ).state
            assertTrue(afterDel.schedules.isEmpty())
            assertTrue(afterDel.pendingScheduleIds.isEmpty())
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `shared scope member is strictly blocked at both action and reducer layers`() {
        val sharedState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE
        )
        assertTrue(sharedState.isSharedMember)

        val stateRed = SearchAndSchedulesHelper.reduceSchedulesState(
            sharedState,
            JSONObject().put("schedules", JSONArray().put(JSONObject().put("id", "sch-x").put("name", "机密任务").put("threadId", "dm-1")))
        ).state
        assertTrue(stateRed.schedules.isEmpty())

        val actRed = SearchAndSchedulesHelper.reduceScheduleActionResult(
            sharedState,
            JSONObject().put("ok", false).put("error", "leak")
        ).state
        assertEquals("", actRed.toastMessage)

        val sent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = SearchAndSchedulesActions(scope, { t, _, _, _ -> sent.add(t); true }, MutableStateFlow(sharedState)) {}
            assertFalse(actions.upsertSchedule(ScheduleUpsertDraft(name = "越权", threadId = "dm-1", prompt = "p", cronExpr = "0 9 * * *")))
            assertFalse(actions.deleteSchedule("sch-x"))
            assertTrue(sent.isEmpty())
        } finally {
            scope.cancel()
        }
    }
}
