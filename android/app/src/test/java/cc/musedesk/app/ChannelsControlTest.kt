package cc.musedesk.app

import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatChannelsEntryTrailing
import cc.musedesk.app.state.ChannelsControlActions
import cc.musedesk.app.state.ChannelsControlReducer
import cc.musedesk.app.state.MuseDeskUiState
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
import org.junit.Assert.assertTrue
import org.junit.Test

class ChannelsControlTest {

    private fun sampleSnapshot(hasSecret: Boolean = true, wxLoggedIn: Boolean = true, wxEnabled: Boolean = true): JSONObject =
        JSONObject()
            .put("ok", true)
            .put("defaultThreadId", "th_sec")
            .put(
                "channels",
                JSONArray()
                    .put(JSONObject().put("kind", "weixin").put("enabled", wxEnabled).put("configured", wxLoggedIn).put("state", if (wxEnabled) "connected" else "paused").put("accountLabel", "wx_demo"))
                    .put(JSONObject().put("kind", "feishu").put("enabled", true).put("configured", hasSecret).put("state", "connected"))
            )
            .put("feishu", JSONObject().put("enabled", true).put("appId", "cli_demo").put("hasAppSecret", hasSecret).put("domain", "feishu"))
            .put("weixin", JSONObject().put("enabled", wxEnabled).put("loggedIn", wxLoggedIn).put("botId", "bot_1").put("userId", "u_1"))

    @Test
    fun `status feishu secret blank keep weixin logout toggle and default thread flows`() {
        val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner"))
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = ChannelsControlActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)

            // 1. Load status & parse snapshot
            assertTrue(actions.loadStatus())
            assertEquals("channels.status", sent.last().first)
            val afterStatus = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "channels.status.result", sampleSnapshot(hasSecret = false))!!.state
            assertTrue(afterStatus.channelsState.loaded)
            assertEquals("th_sec", afterStatus.channelsState.defaultThreadId)
            assertEquals("2 路在线 ›", formatChannelsEntryTrailing(afterStatus.channelsState))
            flow.value = afterStatus

            // 2. First-time enable Feishu without Secret is blocked locally
            assertFalse(actions.saveFeishu(true, "cli_new", "", "lark"))
            assertTrue(flow.value.channelsState.feishuError.contains("App Secret"))

            // 3. When hasAppSecret=true, blank Secret is allowed (preserves server secret) and ok increments feishuSavedNonce
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "channels.status.result", sampleSnapshot(hasSecret = true))!!.state
            assertTrue(actions.saveFeishu(true, "cli_demo", "", "lark"))
            assertEquals("channels.feishu.save", sent.last().first)
            assertEquals("", sent.last().second.optString("appSecret"))
            assertEquals("lark", sent.last().second.optString("domain"))

            val afterSaveOk = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "channels.feishu.result", sampleSnapshot(hasSecret = true))!!.state
            assertEquals(1, afterSaveOk.channelsState.feishuSavedNonce)
            assertFalse(afterSaveOk.channelsState.saving)
            assertEquals("", afterSaveOk.channelsState.feishuError)

            // 4. Feishu save failure preserves state and exposes error
            val afterSaveErr = ChannelsControlReducer.reduceFeishuResult(afterSaveOk, JSONObject().put("ok", false).put("error", "AppID 无效")).state
            assertEquals("AppID 无效", afterSaveErr.channelsState.feishuError)
            flow.value = afterSaveOk

            // 5. Weixin toggle differentiates pause vs destructive logout + setDefaultThread
            assertTrue(actions.toggleWeixin(enabled = false, logout = true))
            assertEquals("channels.weixin.toggle", sent.last().first)
            assertFalse(sent.last().second.optBoolean("enabled"))
            assertTrue(sent.last().second.optBoolean("logout"))
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "channels.status.result", sampleSnapshot(wxLoggedIn = false, wxEnabled = false))!!.state

            assertTrue(actions.setDefaultThread("th_group_1"))
            assertEquals("channels.setDefaultThread", sent.last().first)
            assertEquals("th_group_1", sent.last().second.optString("threadId"))

            // 6. Wave 7J P2-1: applySaveTimeout routes Feishu timeout to feishuError and non-Feishu to error
            val pending = flow.value.copy(channelsState = flow.value.channelsState.copy(saving = true, saveSeq = 7, error = "", feishuError = ""))
            val nonFsTimeout = ChannelsControlReducer.applySaveTimeout(pending, 7, isFeishu = false)
            assertTrue(nonFsTimeout.channelsState.error.isNotBlank())
            assertEquals("", nonFsTimeout.channelsState.feishuError)
            val fsTimeout = ChannelsControlReducer.applySaveTimeout(pending, 7, isFeishu = true)
            assertTrue(fsTimeout.channelsState.feishuError.isNotBlank())
            assertEquals("", fsTimeout.channelsState.error)
            actions.cancelAllJobs()
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `non-owner isolated_tenant and shared_scope blocked on all 4 actions and reducers`() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            for (mode in listOf(TEAM_ACCESS_MODE_ISOLATED_TENANT, TEAM_ACCESS_MODE_SHARED_SCOPE)) {
                val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = mode))
                val sent = mutableListOf<String>()
                val actions = ChannelsControlActions(scope, { t, _, _, _ -> sent.add(t); true }, flow)
                assertFalse(actions.loadStatus())
                assertFalse(actions.setDefaultThread("th_1"))
                assertFalse(actions.toggleWeixin(false, false))
                assertFalse(actions.saveFeishu(true, "cli_x", "sec_x", "feishu"))
                assertTrue(sent.isEmpty())

                val r1 = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "channels.status.result", sampleSnapshot())!!.state
                assertFalse(r1.channelsState.loaded)
                val r2 = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "channels.feishu.result", sampleSnapshot())!!.state
                assertEquals(0, r2.channelsState.feishuSavedNonce)
            }
        } finally {
            scope.cancel()
        }
    }
}
