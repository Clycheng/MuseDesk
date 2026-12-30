package cc.musedesk.app

import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.ControllerActionHelpers
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.NodeUpgradeActions
import cc.musedesk.app.state.NodeUpgradeHelper
import cc.musedesk.app.state.SearchAndSchedulesHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NodeUpgradeTest {

    private fun ownerState(
        nodeVer: String = "0.6.33",
        latestVer: String = "0.6.49",
        wsState: WsConnState = WsConnState.CONNECTED
    ): MuseDeskUiState = MuseDeskUiState(
        hosts = listOf(HostSummary(id = "h1", name = "Owner Mac", status = "online", nodeVersion = nodeVer, accessRole = "owner")),
        activeHostId = "h1",
        latestVersion = latestVer,
        wsState = wsState,
        accessRole = "owner"
    )

    @Test
    fun semverComparisonAndUpgradeDetection() {
        assertTrue(NodeUpgradeHelper.compareSemver("0.6.33", "0.6.49") < 0)
        assertTrue(NodeUpgradeHelper.compareSemver("v0.6.9", "v0.6.10") < 0)
        assertEquals(0, NodeUpgradeHelper.compareSemver("v0.6.49", "0.6.49"))
        assertTrue(NodeUpgradeHelper.compareSemver("0.7.0", "0.6.49") > 0)

        val outdated = ownerState(nodeVer = "0.6.33", latestVer = "0.6.49")
        assertTrue(NodeUpgradeHelper.hasNewerNodeVersion(outdated.activeHost, outdated.latestVersion))

        val current = ownerState(nodeVer = "0.6.49", latestVer = "0.6.49")
        assertFalse(NodeUpgradeHelper.hasNewerNodeVersion(current.activeHost, current.latestVersion))
    }

    @Test
    fun progressStagesErrorsAndRestartReconnectCompletion() {
        val st0 = ownerState()
        val rDown = SearchAndSchedulesHelper.reduceAuxEnvelope(
            st0,
            "node.upgrade.progress",
            JSONObject().put("stage", "downloading").put("percent", 45).put("currentVersion", "0.6.33").put("targetVersion", "0.6.49")
        )
        assertNotNull(rDown)
        assertEquals("downloading", rDown!!.state.nodeUpgradeState.phase)
        assertEquals(45, rDown.state.nodeUpgradeState.percent)

        val rRestart = SearchAndSchedulesHelper.reduceAuxEnvelope(
            rDown.state,
            "node.upgrade.progress",
            JSONObject().put("stage", "restarting").put("percent", 95).put("targetVersion", "0.6.49")
        )!!
        assertEquals("restarting", rRestart.state.nodeUpgradeState.phase)

        // Disconnect during restarting MUST preserve restarting phase instead of failing
        val afterDisconnect = ControllerActionHelpers.applyWsStateChange(rRestart.state, WsConnState.RECONNECTING, "reconnecting")
        assertEquals("restarting", afterDisconnect.nodeUpgradeState.phase)

        // Reconnect receiving fresh host.state completes upgrade cleanly
        val flow = MutableStateFlow(afterDisconnect.copy(wsState = WsConnState.CONNECTED))
        val actions = NodeUpgradeActions(CoroutineScope(SupervisorJob() + Dispatchers.Unconfined), { _, _, _, _ -> true }, flow)
        assertTrue(actions.completeAfterReconnectIfRestarting())
        assertEquals("completed", flow.value.nodeUpgradeState.phase)
        assertEquals(100, flow.value.nodeUpgradeState.percent)

        // Busy & cloud sandbox error codes
        val rBusy = NodeUpgradeHelper.reduceNodeUpgradeProgress(
            st0,
            JSONObject().put("stage", "failed").put("code", "busy_active_turns").put("activeTurns", 2)
        )
        assertEquals("busy", rBusy.state.nodeUpgradeState.phase)
        assertTrue(rBusy.state.nodeUpgradeState.message.contains("2"))

        val rSandbox = NodeUpgradeHelper.reduceNodeUpgradeProgress(
            st0,
            JSONObject().put("stage", "failed").put("code", "cloud_sandbox_disabled")
        )
        assertEquals("error", rSandbox.state.nodeUpgradeState.phase)
        assertEquals("cloud_sandbox_disabled", rSandbox.state.nodeUpgradeState.code)
        assertTrue(rSandbox.state.nodeUpgradeState.message.contains("云端托管沙盒"))
    }

    @Test
    fun nonOwnerSharedAndIsolatedBlockedAndTimeoutsHandled() {
        val sent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        listOf(TEAM_ACCESS_MODE_SHARED_SCOPE, TEAM_ACCESS_MODE_ISOLATED_TENANT).forEach { mode ->
            val guest = MuseDeskUiState(
                hosts = listOf(HostSummary(id = "h_g", name = "Host", status = "online", nodeVersion = "0.6.33", accessRole = "member", accessMode = mode)),
                activeHostId = "h_g",
                latestVersion = "0.6.49",
                wsState = WsConnState.CONNECTED,
                accessRole = "member",
                accessMode = mode
            )
            assertFalse(NodeUpgradeHelper.hasNewerNodeVersion(guest.activeHost, guest.latestVersion))
            val flow = MutableStateFlow(guest)
            val actions = NodeUpgradeActions(scope, { cmd, _, _, _ -> sent.add(cmd); true }, flow)
            actions.triggerUpgrade()
            assertTrue("non-owner ($mode) must never send node.upgrade", sent.isEmpty())

            val reduced = NodeUpgradeHelper.reduceNodeUpgradeProgress(
                guest,
                JSONObject().put("stage", "downloading").put("percent", 50)
            )
            assertEquals("idle", reduced.state.nodeUpgradeState.phase)
        }

        // Legacy 15s no-response timeout -> unsupported error
        val checking = ownerState().copy(nodeUpgradeState = ownerState().nodeUpgradeState.copy(phase = "checking"))
        val timedOut = NodeUpgradeHelper.applyNoResponseTimeout(checking)
        assertEquals("error", timedOut.nodeUpgradeState.phase)
        assertEquals("unsupported", timedOut.nodeUpgradeState.code)
        assertTrue(timedOut.nodeUpgradeState.message.contains("musedesk-node upgrade"))
    }
}
