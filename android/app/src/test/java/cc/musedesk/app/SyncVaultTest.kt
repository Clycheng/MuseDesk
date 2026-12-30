package cc.musedesk.app

import cc.musedesk.app.core.CloudVaultMetaItem
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.SyncVaultState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatSyncBytes
import cc.musedesk.app.core.formatSyncEntryTrailing
import cc.musedesk.app.core.formatSyncTimestamp
import cc.musedesk.app.state.ControllerActionHelpers
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.SyncVaultActions
import cc.musedesk.app.state.SyncVaultReducer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SyncVaultTest {

    private fun sampleStatusBody(hasPass: Boolean = true, cloudExists: Boolean = true, inSync: Boolean = true): JSONObject =
        JSONObject()
            .put("hostName", "Mac-Studio")
            .put("hasPassphrase", hasPass)
            .put("autoSync", true)
            .put("lastPushAt", 1735593600000L)
            .put("lastPullAt", 1735593000000L)
            .put("inSync", inSync)
            .put("local", JSONObject().put("agents", 8).put("threads", 20).put("messages", 420).put("docs", 5).put("schedules", 3).put("memoryItems", 18))
            .put(
                "cloud",
                JSONObject()
                    .put("exists", cloudExists)
                    .put("sha256", "abc123")
                    .put("sourceHost", "Mac-Studio")
                    .put("sizeBytes", 24_576L)
                    .put("updatedAt", 1735593600000L)
                    .put("stats", JSONObject().put("agents", 8).put("threads", 20).put("messages", 420).put("docs", 5).put("schedules", 3).put("memoryItems", 18))
            )

    @Test
    fun fiveCommandsPayloadFormattersAndHasPassphraseValidation() {
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner"))
        val actions = SyncVaultActions(scope, { type, _, _, body -> sent += type to body; true }, flow)

        // 1. Empty passphrase blocked when hasPassphrase == false
        assertFalse(actions.pushVault("", true))
        assertTrue(flow.value.syncVaultState.error.contains("同步口令"))
        assertFalse(actions.pullVault("   ", true))
        assertFalse(actions.setAutoSync(true, ""))
        assertTrue(sent.isEmpty())

        // 2. sync.status -> populate hasPassphrase=true & cloud.exists=true
        assertTrue(actions.refreshStatus())
        assertEquals("sync.status", sent.last().first)
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "sync.status.result", sampleStatusBody())!!.state
        assertTrue(flow.value.syncVaultState.loaded)
        assertTrue(flow.value.syncVaultState.hasPassphrase)
        assertEquals(8, flow.value.syncVaultState.local.agents)
        assertEquals(24_576L, flow.value.syncVaultState.cloud.sizeBytes)
        assertEquals("已同步 · 自动 ›", formatSyncEntryTrailing(flow.value.syncVaultState))
        assertEquals("24 KB", formatSyncBytes(24_576L))
        assertEquals("2.00 MB", formatSyncBytes(2_097_152L))
        assertTrue(formatSyncTimestamp(1735593600000L).contains(":"))

        // 3. sync.setAuto uses exact `autoSync` field (NOT `enabled`)
        assertTrue(actions.setAutoSync(false, ""))
        assertEquals("sync.setAuto", sent.last().first)
        assertTrue(sent.last().second.has("autoSync"))
        assertFalse(sent.last().second.has("enabled"))
        assertFalse(sent.last().second.getBoolean("autoSync"))
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "sync.setAuto.result", JSONObject().put("ok", true).put("autoSync", false))!!.state
        assertFalse(flow.value.syncVaultState.autoSync)

        // 4. sync.push -> success bumps passphraseClearNonce & follow-up sync.status.result preserves notice!
        val beforeNonce = flow.value.syncVaultState.passphraseClearNonce
        assertTrue(actions.pushVault("MySecret2026", true))
        assertEquals("sync.push", sent.last().first)
        assertEquals("MySecret2026", sent.last().second.getString("passphrase"))
        assertTrue(sent.last().second.getBoolean("savePassphrase"))
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "sync.push.result", JSONObject().put("ok", true).put("sizeBytes", 12_288L))!!.state
        assertEquals(beforeNonce + 1, flow.value.syncVaultState.passphraseClearNonce)
        assertTrue(flow.value.syncVaultState.notice.contains("12 KB"))
        // Follow-up sync.status.result MUST NOT wipe notice
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "sync.status.result", sampleStatusBody())!!.state
        assertTrue(flow.value.syncVaultState.notice.contains("12 KB"))

        // 5. sync.pull & sync.deleteCloud
        assertTrue(actions.pullVault("", true))
        assertEquals("sync.pull", sent.last().first)
        val pullOk = JSONObject().put("ok", true).put("sourceHost", "Old-Mac").put(
            "report",
            JSONObject().put("agentsMerged", 3).put("threadsMerged", 5).put("messagesAdded", 40).put("docsMerged", 2).put("memoryItemsMerged", 7).put("workspacesRemapped", 1)
        )
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "sync.pull.result", pullOk)!!.state
        assertTrue(flow.value.syncVaultState.notice.contains("Old-Mac"))
        assertTrue(flow.value.syncVaultState.notice.contains("重映射 1 路径"))

        assertTrue(actions.deleteCloudVault())
        assertEquals("sync.deleteCloud", sent.last().first)
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "sync.deleteCloud.result", JSONObject().put("ok", true))!!.state
        assertTrue(flow.value.syncVaultState.notice.contains("彻底删除"))
        scope.cancel()
    }

    @Test
    fun nonOwnerBlockedAtActionsAndAllFiveReducers() {
        val sent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val memberState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            syncVaultState = SyncVaultState(hasPassphrase = true, cloud = CloudVaultMetaItem(exists = true))
        )
        val flow = MutableStateFlow(memberState)
        val actions = SyncVaultActions(scope, { type, _, _, _ -> sent += type; true }, flow)

        assertFalse(actions.refreshStatus())
        assertFalse(actions.pushVault("secret", true))
        assertFalse(actions.pullVault("secret", true))
        assertFalse(actions.setAutoSync(true, "secret"))
        assertFalse(actions.deleteCloudVault())
        assertTrue(sent.isEmpty())

        listOf("sync.status.result", "sync.push.result", "sync.pull.result", "sync.setAuto.result", "sync.deleteCloud.result").forEach { envType ->
            val after = SyncVaultReducer.reduceSyncEnvelope(memberState, envType, sampleStatusBody().put("ok", true)).state
            assertEquals(memberState, after)
        }
        scope.cancel()
    }

    @Test
    fun timeoutDisconnectCloseAndHostSwitchResetSyncVaultState() {
        val busyState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            syncVaultState = SyncVaultState(loaded = true, busyAction = "push", hostName = "Mac-A")
        )
        val timedOut = SyncVaultReducer.applyTimeout(busyState, "加密备份")
        assertFalse(timedOut.syncVaultState.isBusy)
        assertTrue(timedOut.syncVaultState.error.contains("15s"))

        val disconnected = ControllerActionHelpers.applyWsStateChange(busyState, WsConnState.RECONNECTING, "lost")
        assertFalse(disconnected.syncVaultState.isBusy)
        assertTrue(disconnected.syncVaultState.error.contains("断开"))
        assertEquals(busyState.syncVaultState.passphraseClearNonce + 1, disconnected.syncVaultState.passphraseClearNonce)

        val switched = ControllerActionHelpers.applyHostSwitch(
            current = busyState,
            host = HostSummary(id = "h2", name = "Mac-B", os = "darwin", status = "online"),
            cachedSnap = null,
            hostReadIds = emptyMap(),
            hostReadTs = emptyMap()
        )
        assertFalse(switched.syncVaultState.loaded)
        assertEquals("", switched.syncVaultState.hostName)
    }
}
