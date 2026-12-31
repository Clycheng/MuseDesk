package cc.musedesk.app

import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WeixinQrPhase
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.isSafeWeixinAuthUrl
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
import java.util.concurrent.CopyOnWriteArrayList

class WeixinAuthFlowTest {

    private fun confirmedSnapshot(qrcode: String): JSONObject = JSONObject()
        .put("ok", true)
        .put("qrcode", qrcode)
        .put("status", "confirmed")
        .put("defaultThreadId", "dm-sec")
        .put(
            "channels",
            JSONArray().put(
                JSONObject()
                    .put("kind", "weixin")
                    .put("enabled", true)
                    .put("configured", true)
                    .put("state", "connected")
                    .put("accountLabel", "wx_mobile_user")
            )
        )
        .put(
            "weixin",
            JSONObject()
                .put("enabled", true)
                .put("loggedIn", true)
                .put("botId", "bot_99")
                .put("userId", "u_99")
                .put("baseUrl", "https://ilinkai.weixin.qq.com")
        )

    @Test
    fun safeWeixinAuthUrlWhitelistStrictlyEnforced() {
        assertTrue(isSafeWeixinAuthUrl("https://liteapp.weixin.qq.com/q/live123"))
        assertTrue(isSafeWeixinAuthUrl("HTTPS://ilinkai.weixin.qq.com/auth?k=1"))
        assertFalse(isSafeWeixinAuthUrl("http://liteapp.weixin.qq.com/q/live123"))
        assertFalse(isSafeWeixinAuthUrl("javascript:alert(1)"))
        assertFalse(isSafeWeixinAuthUrl("file:///etc/passwd"))
        assertFalse(isSafeWeixinAuthUrl("intent://scan/#Intent;end"))
        assertFalse(isSafeWeixinAuthUrl("https://user@liteapp.weixin.qq.com/q/1"))
        assertFalse(isSafeWeixinAuthUrl("https://"))
        assertFalse(isSafeWeixinAuthUrl(""))
        assertFalse(isSafeWeixinAuthUrl("https://liteapp.weixin.qq.com/q/bad space"))
    }

    @Test
    fun ownerOnlyFourLayerIsolationBlocksNonOwners() {
        val sent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            listOf(TEAM_ACCESS_MODE_ISOLATED_TENANT, TEAM_ACCESS_MODE_SHARED_SCOPE).forEach { mode ->
                val flow = MutableStateFlow(
                    MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = mode)
                )
                val actions = ChannelsControlActions(scope, { type, _, _, _ -> sent.add(type); true }, flow)
                assertFalse(actions.startWeixinAuth())
                assertTrue(sent.isEmpty())

                val qrRes = SearchAndSchedulesHelper.reduceAuxEnvelope(
                    flow.value,
                    "channels.weixin.qr.result",
                    JSONObject().put("ok", true).put("qrcode", "qr_1").put("qrcodeImgUrl", "https://liteapp.weixin.qq.com/q/1")
                )!!.state
                assertEquals(WeixinQrPhase.IDLE, qrRes.channelsState.wxQr.phase)

                val pollRes = SearchAndSchedulesHelper.reduceAuxEnvelope(
                    qrRes, "channels.weixin.poll.result", confirmedSnapshot("qr_1")
                )!!.state
                assertFalse(pollRes.channelsState.weixin.loggedIn)
                assertEquals(WeixinQrPhase.IDLE, pollRes.channelsState.wxQr.phase)
            }
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun singleFlightLoopHandlesWaitScanedRecoverableStaleAndConfirmedSnapshot() {
        val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner"))
        val sent = CopyOnWriteArrayList<Pair<String, JSONObject>>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val actions = ChannelsControlActions(
                scope = scope,
                sendWs = { type, _, _, body -> sent.add(type to body); true },
                uiState = flow,
                qrTimeoutMs = 2_000L,
                pollTimeoutMs = 2_000L,
                nextPollDelayMs = 20L,
                errorRetryDelayMs = 30L
            )

            assertTrue(actions.startWeixinAuth())
            assertEquals("channels.weixin.qr", sent.single().first)
            assertEquals(WeixinQrPhase.LOADING, flow.value.channelsState.wxQr.phase)

            // Deliver valid QR result -> starts 1st single-flight poll
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "channels.weixin.qr.result",
                JSONObject()
                    .put("ok", true)
                    .put("qrcode", "qr_live_1")
                    .put("qrcodeImgUrl", "https://liteapp.weixin.qq.com/q/live1")
                    .put("baseUrl", "https://ilinkai.weixin.qq.com")
            )!!.state
            assertEquals(WeixinQrPhase.WAIT, flow.value.channelsState.wxQr.phase)
            waitUntil { sent.count { it.first == "channels.weixin.poll" } == 1 }
            assertEquals("qr_live_1", sent.last().second.getString("qrcode"))

            // Stale qrcode poll result MUST be ignored (no pollSeq bump, no extra poll)
            val beforeSeq = flow.value.channelsState.wxQr.pollSeq
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "channels.weixin.poll.result",
                JSONObject().put("ok", true).put("qrcode", "qr_old_0").put("status", "confirmed")
            )!!.state
            assertEquals(beforeSeq, flow.value.channelsState.wxQr.pollSeq)
            assertEquals(WeixinQrPhase.WAIT, flow.value.channelsState.wxQr.phase)

            // Scaned -> advances to SCANED and triggers 2nd serial poll
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "channels.weixin.poll.result",
                JSONObject().put("ok", true).put("qrcode", "qr_live_1").put("status", "scaned")
            )!!.state
            assertEquals(WeixinQrPhase.SCANED, flow.value.channelsState.wxQr.phase)
            waitUntil { sent.count { it.first == "channels.weixin.poll" } == 2 }

            // Recoverable error -> RECOVERABLE_ERROR and triggers 3rd serial poll after retry delay
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "channels.weixin.poll.result",
                JSONObject().put("ok", false).put("qrcode", "qr_live_1").put("error", "temporary network blip")
            )!!.state
            assertEquals(WeixinQrPhase.RECOVERABLE_ERROR, flow.value.channelsState.wxQr.phase)
            waitUntil { sent.count { it.first == "channels.weixin.poll" } == 3 }

            // Confirmed -> merges bundled snapshot and stops polling permanently
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "channels.weixin.poll.result",
                confirmedSnapshot("qr_live_1")
            )!!.state
            assertEquals(WeixinQrPhase.CONFIRMED, flow.value.channelsState.wxQr.phase)
            assertTrue(flow.value.channelsState.weixin.loggedIn)
            assertEquals("bot_99", flow.value.channelsState.weixin.botId)
            assertEquals("dm-sec", flow.value.channelsState.defaultThreadId)
            Thread.sleep(60L)
            assertEquals(3, sent.count { it.first == "channels.weixin.poll" })
            actions.cancelAllJobs()
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun expiredDisconnectAndCloseSheetStopPollingCleanly() {
        val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner"))
        val sent = CopyOnWriteArrayList<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val actions = ChannelsControlActions(
                scope = scope,
                sendWs = { type, _, _, _ -> sent.add(type); true },
                uiState = flow,
                qrTimeoutMs = 2_000L,
                pollTimeoutMs = 2_000L,
                nextPollDelayMs = 20L,
                errorRetryDelayMs = 30L
            )
            // 1. Expired stops loop
            assertTrue(actions.startWeixinAuth())
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "channels.weixin.qr.result",
                JSONObject().put("ok", true).put("qrcode", "qr_exp").put("qrcodeImgUrl", "https://liteapp.weixin.qq.com/q/exp")
            )!!.state
            waitUntil { sent.count { it == "channels.weixin.poll" } == 1 }
            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "channels.weixin.poll.result",
                JSONObject().put("ok", true).put("qrcode", "qr_exp").put("status", "expired")
            )!!.state
            assertEquals(WeixinQrPhase.EXPIRED, flow.value.channelsState.wxQr.phase)
            Thread.sleep(60L)
            assertEquals(1, sent.count { it == "channels.weixin.poll" })

            // 2. Disconnect clears active QR into ERROR & closeSheet resets to IDLE
            assertTrue(actions.startWeixinAuth())
            val afterDisconnect = flow.value.copy(
                wsState = WsConnState.DISCONNECTED,
                channelsState = ChannelsControlReducer.clearOnDisconnect(flow.value)
            )
            assertEquals(WeixinQrPhase.ERROR, afterDisconnect.channelsState.wxQr.phase)
            assertTrue(afterDisconnect.channelsState.wxQr.message.contains("已断开"))

            flow.value = afterDisconnect.copy(wsState = WsConnState.CONNECTED)
            actions.closeSheet()
            assertEquals(WeixinQrPhase.IDLE, flow.value.channelsState.wxQr.phase)
            actions.cancelAllJobs()
        } finally {
            scope.cancel()
        }
    }

    private fun waitUntil(timeoutMs: Long = 1_500L, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (condition()) return
            Thread.sleep(10L)
        }
        assertTrue("Condition not met within ${timeoutMs}ms", condition())
    }
}
