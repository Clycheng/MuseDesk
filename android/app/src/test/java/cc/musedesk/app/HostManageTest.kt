package cc.musedesk.app

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.HostManageHelpers
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.PairCodeInfo
import cc.musedesk.app.core.PairPlatform
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.UserIdentity
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.data.ApiCallResult
import cc.musedesk.app.state.HostManageActions
import cc.musedesk.app.state.MuseDeskUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HostManageTest {

    @Test
    fun parsePairCodeFallbackCommandsAndCountdownFormat() {
        val raw = JSONObject().put("code", "ABCD-1234").put("expiresAt", 1_700_000_300L)
        val info = HostManageHelpers.parsePairCodeResponse(raw, "https://musedesk.cc")
        assertNotNull(info)
        assertEquals(1_700_000_300_000L, info!!.expiresAtMs)
        assertTrue(info.command.contains("https://musedesk.cc/install.sh"))
        assertTrue(info.command.contains("--pair ABCD-1234"))
        assertTrue(info.windowsCommand.contains("install.ps1"))
        assertTrue(info.windowsCommand.contains("-Pair ABCD-1234"))
        assertEquals(info.windowsCommand, HostManageHelpers.resolveInstallCommand(info, PairPlatform.WINDOWS, "https://musedesk.cc"))

        val (cd1, exp1) = HostManageHelpers.formatPairCountdown(1_700_000_300_000L, 1_700_000_175_000L)
        assertEquals("02:05", cd1)
        assertFalse(exp1)
        val (cd2, exp2) = HostManageHelpers.formatPairCountdown(1_700_000_300_000L, 1_700_000_300_000L)
        assertEquals("00:00", cd2)
        assertTrue(exp2)
    }

    @Test
    fun singleFlightPollingDetectsNewOwnerHostIgnoresSharedAndStopsOnExpiryOrCancel() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val h1 = HostSummary(id = "h1", name = "OldMac", status = "online", accessRole = "owner")
            val sharedNew = HostSummary(id = "h_shared", name = "TeamBox", status = "online", accessRole = "member")
            val ownerNew = HostSummary(id = "h2", name = "NewMac", status = "online", accessRole = "owner")
            val flow = MutableStateFlow(MuseDeskUiState(serverUrl = "https://musedesk.cc", authToken = "tok", hosts = listOf(h1), activeHostId = "h1"))

            var polls = 0
            val selected = mutableListOf<String>()
            val toasts = mutableListOf<String>()
            var fakeNow = 10_000L
            lateinit var actions: HostManageActions
            actions = HostManageActions(
                scope = scope,
                uiState = flow,
                createPairCodeCall = { _, _ ->
                    ApiCallResult(true, 201, PairCodeInfo("PAIR99", 70_000L, "curl cmd", "irm cmd"))
                },
                listHostsCall = { _, _ ->
                    polls += 1
                    val list = if (polls == 1) listOf(h1, sharedNew) else listOf(h1, sharedNew, ownerNew)
                    ApiCallResult(true, 200, list, JSONObject())
                },
                deleteHostCall = { _, _, _ -> ApiCallResult(true, 200, true) },
                saveCachedHosts = {},
                clearHostCache = {},
                setActiveHostId = {},
                onSelectHost = { selected.add(it); actions.cancelPairPolling() },
                onClearActiveHost = {},
                onToast = { toasts.add(it) },
                nowMs = { fakeNow },
                tickDelayMs = 1L
            )

            actions.startPairCode()
            val deadline = System.currentTimeMillis() + 2_000L
            while (selected.isEmpty() && System.currentTimeMillis() < deadline) {
                kotlinx.coroutines.delay(5L)
            }
            assertEquals(listOf("h2"), selected)
            assertEquals("NewMac", actions.manageState.value.pairedHostName)
            assertTrue(toasts.any { it.contains("NewMac") })

            // Expiry stops polling cleanly
            fakeNow = 71_000L
            actions.startPairCode()
            assertTrue(actions.manageState.value.expired)
            assertEquals("00:00", actions.manageState.value.countdownText)

            // Cancel resets transient pair state
            actions.cancelPairPolling()
            assertEquals(null, actions.manageState.value.pair)
            assertFalse(actions.manageState.value.expired)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun unbindStrictlyBlocksNonOwnersAndCleanlyDisconnectsOrSwitchesOwnerHost() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val own1 = HostSummary(id = "h1", name = "MyMac", status = "online", accessRole = "owner")
            val own2 = HostSummary(id = "h2", name = "MyLinux", status = "online", accessRole = "owner")
            val shared = HostSummary(id = "h_sh", name = "SharedBox", status = "online", accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
            val iso = HostSummary(id = "h_iso", name = "IsoBox", status = "online", accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT)

            val flow = MutableStateFlow(
                MuseDeskUiState(
                    serverUrl = "https://musedesk.cc",
                    authToken = "tok",
                    user = UserIdentity("u1", "a@b.com", "Alice"),
                    hosts = listOf(own1, own2, shared, iso),
                    activeHostId = "h1",
                    wsState = WsConnState.CONNECTED,
                    agents = listOf(AgentSummary("a1", "Dev")),
                    threads = listOf(ThreadSummary("t1", "dm", "Dev"))
                )
            )

            val deleted = mutableListOf<String>()
            val clearedCaches = mutableListOf<String>()
            val selected = mutableListOf<String>()
            val activeIds = mutableListOf<String>()
            var disconnectedCount = 0
            val actions = HostManageActions(
                scope = scope,
                uiState = flow,
                createPairCodeCall = { _, _ -> ApiCallResult(false, 404) },
                listHostsCall = { _, _ -> ApiCallResult(true, 200, flow.value.hosts, JSONObject()) },
                deleteHostCall = { _, _, id -> deleted.add(id); ApiCallResult(true, 200, true) },
                saveCachedHosts = {},
                clearHostCache = { clearedCaches.add(it) },
                setActiveHostId = { activeIds.add(it) },
                onSelectHost = { selected.add(it); flow.value = flow.value.copy(activeHostId = it) },
                onClearActiveHost = { disconnectedCount += 1 },
                onToast = {}
            )

            // Non-owner hosts strictly rejected with zero DELETE requests
            assertFalse(actions.unbindHost("h_sh"))
            assertFalse(actions.unbindHost("h_iso"))
            assertTrue(deleted.isEmpty())

            // Unbinding active owner host with another online host switches to next host
            assertTrue(actions.unbindHost("h1"))
            assertEquals(listOf("h1"), deleted)
            assertEquals(listOf("h1"), clearedCaches)
            assertEquals(listOf("h2"), selected)
            assertEquals(0, disconnectedCount)

            // Keep only last owner host h2 active, then unbind -> must disconnect WS & clear host state while keeping login
            flow.value = flow.value.copy(hosts = listOf(own2), activeHostId = "h2", wsState = WsConnState.CONNECTED)
            assertTrue(actions.unbindHost("h2"))
            assertEquals(1, disconnectedCount)
            assertEquals(listOf(""), activeIds)
            assertEquals("", flow.value.activeHostId)
            assertEquals(WsConnState.IDLE, flow.value.wsState)
            assertTrue(flow.value.hosts.isEmpty())
            assertTrue(flow.value.threads.isEmpty())
            assertTrue(flow.value.agents.isEmpty())
            assertTrue(flow.value.isLoggedIn)
        } finally {
            scope.cancel()
        }
    }
}
