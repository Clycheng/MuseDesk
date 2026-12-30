package cc.musedesk.app

import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.HostMaintenanceActions
import cc.musedesk.app.state.HostMaintenanceHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HostMaintenanceTest {

    private fun sampleReportJson(mode: String, lowDisk: Boolean, reclaimable: Long, freed: Long): JSONObject =
        JSONObject()
            .put("mode", mode)
            .put("generatedAt", 1798600000000L)
            .put("managedBytes", 524_288_000L)
            .put("totalReclaimableBytes", reclaimable)
            .put("totalFreedBytes", freed)
            .put("lastRunAt", 1798599900000L)
            .put("lastAuditSummary", "L2 rotated 1 log, L3 freed 2 orphan files")
            .put(
                "disk",
                JSONObject()
                    .put("path", "/Users/owner/.musedesk")
                    .put("totalBytes", 500_000_000_000L)
                    .put("freeBytes", 12_884_901_888L)
                    .put("freePercent", 2.58)
                    .put("lowDiskAlert", lowDisk)
            )
            .put(
                "config",
                JSONObject()
                    .put("autoEnabled", true)
                    .put("intervalHours", 24)
                    .put("optInDevCaches", false)
            )
            .put(
                "categories",
                JSONArray()
                    .put(
                        JSONObject()
                            .put("layer", "L2")
                            .put("id", "logs_wal")
                            .put("label", "日志与 WAL")
                            .put("safeAuto", true)
                            .put("itemCount", 2)
                            .put("reclaimableBytes", reclaimable)
                            .put("freedBytes", freed)
                            .put("skippedCount", 0)
                    )
                    .put(
                        JSONObject()
                            .put("layer", "L4")
                            .put("id", "dev_caches")
                            .put("label", "开发构建缓存")
                            .put("safeAuto", false)
                            .put("itemCount", 1)
                            .put("reclaimableBytes", 0L)
                            .put("freedBytes", 0L)
                            .put("skippedCount", 1)
                    )
            )

    private fun ownerState(wsState: WsConnState = WsConnState.CONNECTED): MuseDeskUiState = MuseDeskUiState(
        hosts = listOf(HostSummary(id = "h_owner", name = "MacBook Pro", status = "online", accessRole = "owner")),
        activeHostId = "h_owner",
        wsState = wsState,
        accessRole = "owner"
    )

    @Test
    fun parseAndReduceStatusDryRunCleanFlow() {
        val st0 = ownerState()
        val r1 = SearchAndSchedulesHelper.reduceAuxEnvelope(
            st0,
            "maintenance.state",
            JSONObject().put("ok", true).put("report", sampleReportJson("status", true, 10_485_760L, 0L))
        )
        assertNotNull(r1)
        assertEquals("ready", r1!!.state.maintenanceState.status)
        assertTrue(r1.state.maintenanceState.hasLowDiskAlert)
        assertEquals(2, r1.state.maintenanceState.report?.categories?.size)
        assertFalse(r1.state.maintenanceState.report?.categories?.get(1)?.safeAuto ?: true)
        assertEquals("L2 rotated 1 log, L3 freed 2 orphan files", r1.state.maintenanceState.report?.lastAuditSummary)

        val r2 = SearchAndSchedulesHelper.reduceAuxEnvelope(
            r1.state,
            "maintenance.dry_run.result",
            JSONObject().put("ok", true).put("report", sampleReportJson("dry_run", true, 20_971_520L, 0L))
        )
        assertNotNull(r2?.state?.maintenanceState?.dryRunReport)
        assertEquals(20_971_520L, r2!!.state.maintenanceState.dryRunReport!!.totalReclaimableBytes)

        val r3 = SearchAndSchedulesHelper.reduceAuxEnvelope(
            r2.state,
            "maintenance.run.result",
            JSONObject().put("ok", true).put("report", sampleReportJson("clean", false, 0L, 15_728_640L))
        )
        assertNull(r3!!.state.maintenanceState.dryRunReport)
        assertEquals(15_728_640L, r3.state.maintenanceState.lastRunFreedBytes)
        assertFalse(r3.state.maintenanceState.hasLowDiskAlert)
        assertTrue(r3.state.toastMessage.contains("15.0 MB"))
    }

    @Test
    fun nonOwnerSharedAndIsolatedSilentlyBlocked() {
        val sentCmds = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)

        listOf(TEAM_ACCESS_MODE_SHARED_SCOPE, TEAM_ACCESS_MODE_ISOLATED_TENANT).forEach { mode ->
            val memberState = MuseDeskUiState(
                hosts = listOf(
                    HostSummary(
                        id = "h_guest",
                        name = "Owner Mac",
                        status = "online",
                        accessRole = "member",
                        accessMode = mode
                    )
                ),
                activeHostId = "h_guest",
                wsState = WsConnState.CONNECTED,
                accessRole = "member",
                accessMode = mode
            )
            assertTrue(memberState.isNonOwner)

            val flow = MutableStateFlow(memberState)
            val actions = HostMaintenanceActions(scope, { cmd, _, _, _ -> sentCmds.add(cmd); true }, flow)
            actions.requestStatus()
            actions.runDryRun()
            actions.runClean()
            actions.updateAutoEnabled(false)
            assertTrue("non-owner ($mode) must never emit maintenance WS commands", sentCmds.isEmpty())

            val reduced = HostMaintenanceHelper.reduceMaintenanceEnvelope(
                memberState,
                "maintenance.state",
                JSONObject().put("ok", true).put("report", sampleReportJson("status", true, 1024L, 0L))
            )
            assertNull("non-owner ($mode) must ignore maintenance envelopes", reduced.state.maintenanceState.report)
            assertEquals("idle", reduced.state.maintenanceState.status)
        }
    }

    @Test
    fun offlineErrorTimeoutAndFormatBytesWork() {
        val sentCmds = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val offlineFlow = MutableStateFlow(ownerState(wsState = WsConnState.DISCONNECTED))
        val actions = HostMaintenanceActions(scope, { cmd, _, _, _ -> sentCmds.add(cmd); true }, offlineFlow)
        actions.runClean()
        assertTrue(sentCmds.isEmpty())
        assertEquals("error", offlineFlow.value.maintenanceState.status)
        assertTrue(offlineFlow.value.maintenanceState.error.contains("离线"))

        val pending = ownerState().copy(maintenanceState = ownerState().maintenanceState.copy(status = "cleaning"))
        val timedOut = HostMaintenanceHelper.applyTimeout(pending, "cleaning")
        assertEquals("error", timedOut.maintenanceState.status)
        assertTrue(timedOut.maintenanceState.error.contains("超时"))

        assertEquals("512 B", HostMaintenanceHelper.formatStorageBytes(512L))
        assertEquals("2.0 KB", HostMaintenanceHelper.formatStorageBytes(2048L))
        assertEquals("10.0 MB", HostMaintenanceHelper.formatStorageBytes(10L * 1024L * 1024L))
        assertEquals("1.50 GB", HostMaintenanceHelper.formatStorageBytes((1.5 * 1024 * 1024 * 1024).toLong()))
    }
}
