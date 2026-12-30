package cc.musedesk.app

import cc.musedesk.app.core.HostDiagnosticsState
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.SkillItem
import cc.musedesk.app.core.SkillsLibraryState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatDiagnosticsBytes
import cc.musedesk.app.core.formatDiagnosticsEntryTrailing
import cc.musedesk.app.core.formatDiagnosticsUptime
import cc.musedesk.app.core.parseHostDiagnosticsReport
import cc.musedesk.app.state.ControllerActionHelpers
import cc.musedesk.app.state.HostDiagnosticsActions
import cc.musedesk.app.state.HostDiagnosticsReducer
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HostDiagnosticsTest {

    private fun sampleReportJson(): JSONObject = JSONObject()
        .put("schemaVersion", 1)
        .put("generatedAt", "2026-12-30T21:15:00Z")
        .put("source", "node_live")
        .put("nodeVersion", "0.6.65")
        .put("os", "darwin")
        .put("arch", "arm64")
        .put("goVersion", "go1.24.0")
        .put("uptimeSec", 90_060L)
        .put("serverHost", "musedesk.cc")
        .put(
            "engines",
            JSONArray()
                .put(
                    JSONObject()
                        .put("id", "claude")
                        .put("displayName", "Claude Code")
                        .put("kind", "cli")
                        .put("installed", true)
                        .put("ready", true)
                        .put("enabled", true)
                        .put("version", "1.0.24")
                        .put("model", "claude-sonnet-4")
                        .put("apiKeyStatus", "configured")
                        .put("envKeyCount", 2)
                )
                .put(
                    JSONObject()
                        .put("id", "codex")
                        .put("kind", "cli")
                        .put("installed", true)
                        .put("ready", false)
                        .put("enabled", true)
                )
        )
        .put(
            "runtime",
            JSONObject()
                .put("agentCount", 6)
                .put("threadCount", 14)
                .put("activeSessionCount", 2)
                .put("evictedIdleSessions", 11L)
                .put("activeWorkflowCount", 3)
                .put("pausedRelayCheckpoints", 1)
                .put("sqliteSizeBytes", 2_621_440L)
                .put("sqliteWritable", true)
        )
        .put(
            "recentErrors",
            JSONArray().put(
                JSONObject()
                    .put("ts", 1735593300000L)
                    .put("component", "relay")
                    .put("code", "WS_TIMEOUT")
                    .put("message", "dial timeout after 5s")
            )
        )

    @Test
    fun parseReportAndFormattersCoverRealDiagnosticsSchema() {
        val report = parseHostDiagnosticsReport(sampleReportJson())
        assertNotNull(report)
        assertEquals("0.6.65", report!!.nodeVersion)
        assertEquals("darwin", report.os)
        assertEquals("arm64", report.arch)
        assertEquals("go1.24.0", report.goVersion)
        assertEquals(90_060L, report.uptimeSec)
        assertEquals("musedesk.cc", report.serverHost)
        assertEquals(2, report.engines.size)
        assertEquals("Claude Code", report.engines[0].title)
        assertEquals("codex", report.engines[1].title)
        assertEquals(2, report.engines[0].envKeyCount)
        assertEquals(6, report.runtime.agentCount)
        assertEquals(14, report.runtime.threadCount)
        assertEquals(2, report.runtime.activeSessionCount)
        assertEquals(11L, report.runtime.evictedIdleSessions)
        assertEquals(3, report.runtime.activeWorkflowCount)
        assertEquals(1, report.runtime.pausedRelayCheckpoints)
        assertEquals(2_621_440L, report.runtime.sqliteSizeBytes)
        assertTrue(report.runtime.sqliteWritable)
        assertEquals(1, report.recentErrors.size)
        assertEquals("relay", report.recentErrors[0].component)
        assertTrue(report.rawReportJson.contains("\"nodeVersion\""))

        assertEquals("1 天 1 小时", formatDiagnosticsUptime(90_060L))
        assertEquals("2 小时 5 分", formatDiagnosticsUptime(7_500L))
        assertEquals("15 分钟", formatDiagnosticsUptime(900L))
        assertEquals("45 秒", formatDiagnosticsUptime(45L))
        assertEquals("2.5 MB", formatDiagnosticsBytes(2_621_440L))
        assertEquals("1/2 就绪 · 1 异常 ›", formatDiagnosticsEntryTrailing(HostDiagnosticsState(loaded = true, report = report)))
    }

    @Test
    fun requestIdCorrelationAndCloseSheetDropStaleResponses() {
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner"))
        val actions = HostDiagnosticsActions(scope, { type, _, _, body -> sent += type to body; true }, flow)

        assertTrue(actions.runDiagnostics())
        assertEquals(1, sent.size)
        assertEquals("host.diagnostics", sent[0].first)
        val reqId = sent[0].second.getString("requestId")
        assertTrue(reqId.startsWith("diag_"))
        assertTrue(flow.value.diagnosticsState.loading)
        assertFalse(actions.runDiagnostics()) // deduplicate while loading

        // Wrong requestId must be dropped
        val wrongBody = JSONObject().put("ok", true).put("requestId", "diag_stale_999").put("report", sampleReportJson())
        val afterWrong = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "host.diagnostics.result", wrongBody)!!.state
        assertTrue(afterWrong.diagnosticsState.loading)
        assertNull(afterWrong.diagnosticsState.report)

        // Matching requestId applies cleanly
        val okBody = JSONObject().put("ok", true).put("requestId", reqId).put("report", sampleReportJson())
        val afterOk = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "host.diagnostics.result", okBody)!!.state
        assertFalse(afterOk.diagnosticsState.loading)
        assertTrue(afterOk.diagnosticsState.loaded)
        assertEquals("", afterOk.diagnosticsState.activeRequestId)
        assertEquals("0.6.65", afterOk.diagnosticsState.report?.nodeVersion)

        // Close sheet clears activeRequestId so late packet is ignored
        flow.value = afterOk
        assertTrue(actions.runDiagnostics())
        val reqId2 = sent[1].second.getString("requestId")
        actions.closeSheet()
        assertFalse(flow.value.diagnosticsState.loading)
        assertEquals("", flow.value.diagnosticsState.activeRequestId)
        val errAfterClose = JSONObject().put("ok", false).put("requestId", reqId2).put("error", "late failure")
        val afterLate = HostDiagnosticsReducer.reduceDiagnosticsResult(flow.value, errAfterClose).state
        assertEquals("", afterLate.diagnosticsState.error)
        scope.cancel()
    }

    @Test
    fun nonOwnerBlockedAtActionsAndReducerLayers() {
        val sent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val memberState = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member")
        val flow = MutableStateFlow(memberState)
        val actions = HostDiagnosticsActions(scope, { type, _, _, _ -> sent += type; true }, flow)

        assertFalse(actions.runDiagnostics())
        assertTrue(sent.isEmpty())

        val forged = memberState.copy(diagnosticsState = HostDiagnosticsState(loading = true, activeRequestId = "diag_1"))
        val res = HostDiagnosticsReducer.reduceDiagnosticsResult(
            forged,
            JSONObject().put("ok", true).put("requestId", "diag_1").put("report", sampleReportJson())
        ).state
        assertNull(res.diagnosticsState.report)
        scope.cancel()
    }

    @Test
    fun timeoutDisconnectAndHostSwitchClearDiagnosticsAndSkillsState() {
        val loadingState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            diagnosticsState = HostDiagnosticsState(loading = true, activeRequestId = "diag_42")
        )
        val timedOut = HostDiagnosticsReducer.applyTimeout(loadingState, "diag_42")
        assertFalse(timedOut.diagnosticsState.loading)
        assertEquals("", timedOut.diagnosticsState.activeRequestId)
        assertTrue(timedOut.diagnosticsState.error.contains("超时"))

        val disconnected = ControllerActionHelpers.applyWsStateChange(loadingState, WsConnState.RECONNECTING, "lost")
        assertFalse(disconnected.diagnosticsState.loading)
        assertEquals("", disconnected.diagnosticsState.activeRequestId)
        assertTrue(disconnected.diagnosticsState.error.contains("断开"))

        // Wave 7K P2-1 regression: switching host clears BOTH skillsState and diagnosticsState immediately
        val populated = MuseDeskUiState(
            activeHostId = "h1",
            skillsState = SkillsLibraryState(
                loaded = true,
                skills = listOf(SkillItem(name = "alpha", source = "private", enabled = true))
            ),
            diagnosticsState = HostDiagnosticsState(
                loaded = true,
                report = parseHostDiagnosticsReport(sampleReportJson())
            )
        )
        val switched = ControllerActionHelpers.applyHostSwitch(
            current = populated,
            host = HostSummary(id = "h2", name = "Mac-B", os = "darwin", status = "online"),
            cachedSnap = null,
            hostReadIds = emptyMap(),
            hostReadTs = emptyMap()
        )
        assertFalse(switched.skillsState.loaded)
        assertTrue(switched.skillsState.skills.isEmpty())
        assertFalse(switched.diagnosticsState.loaded)
        assertNull(switched.diagnosticsState.report)
    }
}
