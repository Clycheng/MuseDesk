package cc.musedesk.app

import cc.musedesk.app.core.AgentGenesisDraft
import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.AgentGenesisUiState
import cc.musedesk.app.core.ArchivedSessionItem
import cc.musedesk.app.core.DiagnosticEngineItem
import cc.musedesk.app.core.DiagnosticErrorItem
import cc.musedesk.app.core.GenesisUploadItem
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.state.AgentGenesisReducer
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.TeamCreateUiState
import cc.musedesk.app.ui.screens.classifyDiagnosticEngineState
import cc.musedesk.app.ui.screens.formatArchiveSessionMeta
import cc.musedesk.app.ui.screens.formatDiagnosticEngineDetail
import cc.musedesk.app.ui.screens.formatDiagnosticErrorHeader
import cc.musedesk.app.ui.screens.resolveArchiveAdoptMode
import cc.musedesk.app.ui.screens.shouldAutoOpenAdoptedThread
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8SGenesisDiagArchiveRegressionTest {

    @Test
    fun genesisLifecycleGuardsDisconnectTimeoutAndNonOwner() {
        val draft = AgentGenesisDraft(name = "成长顾问", role = "增长策略")
        val running = AgentGenesisUiState(
            genesisId = "gen_001",
            phase = AgentGenesisPhase.RUNNING,
            draft = draft,
            uploading = true,
            uploadedFiles = listOf(
                GenesisUploadItem("f1", "done.md", 1024L, 1024L, done = true),
                GenesisUploadItem("f2", "partial.md", 2048L, 512L, done = false)
            )
        )
        val cleared = AgentGenesisReducer.clearOnDisconnect(running)
        assertEquals(AgentGenesisPhase.READY, cleared.phase)
        assertFalse(cleared.uploading)
        assertEquals(1, cleared.uploadedFiles.size)
        assertEquals("f1", cleared.uploadedFiles.first().fileId)

        val confirmingWithDraft = MuseDeskUiState(
            teamCreateState = TeamCreateUiState(genesis = running.copy(phase = AgentGenesisPhase.CONFIRMING))
        )
        val timedOutReady = AgentGenesisReducer.applyTimeout(confirmingWithDraft, "gen_001", AgentGenesisPhase.CONFIRMING)
        assertEquals(AgentGenesisPhase.READY, timedOutReady.teamCreateState.genesis.phase)

        val confirmingNoDraft = MuseDeskUiState(
            teamCreateState = TeamCreateUiState(genesis = running.copy(phase = AgentGenesisPhase.CONFIRMING, draft = null))
        )
        val timedOutErr = AgentGenesisReducer.applyTimeout(confirmingNoDraft, "gen_001", AgentGenesisPhase.CONFIRMING)
        assertEquals(AgentGenesisPhase.ERROR, timedOutErr.teamCreateState.genesis.phase)

        val memberHost = HostSummary(id = "h1", name = "Shared", accessRole = "member")
        val nonOwnerState = MuseDeskUiState(hosts = listOf(memberHost), activeHostId = "h1")
        val res = AgentGenesisReducer.reduceGenesisEnvelope(
            nonOwnerState,
            "agent.genesis.event",
            JSONObject().put("genesisId", "gen_002").put("status", "running")
        )
        assertEquals(AgentGenesisPhase.IDLE, res.state.teamCreateState.genesis.phase)
    }

    @Test
    fun hostDiagnosticsHelpersFormatDetailStateAndErrorHeader() {
        val readyEng = DiagnosticEngineItem(
            id = "claude",
            displayName = "Claude Code",
            kind = "cli",
            installed = true,
            ready = true,
            version = "1.2.3",
            model = "sonnet",
            apiKeyStatus = "ok",
            envKeyCount = 2
        )
        assertEquals("cli · sonnet · 1.2.3 · Key:ok · 环境Key×2", formatDiagnosticEngineDetail(readyEng))
        assertEquals("就绪", classifyDiagnosticEngineState(readyEng))
        assertEquals("已装未就绪", classifyDiagnosticEngineState(readyEng.copy(ready = false, installed = true)))
        assertEquals("未安装", classifyDiagnosticEngineState(readyEng.copy(ready = false, installed = false)))

        assertEquals("ws · E_CONN", formatDiagnosticErrorHeader(DiagnosticErrorItem(component = "ws", code = "E_CONN")))
        assertEquals("relay", formatDiagnosticErrorHeader(DiagnosticErrorItem(component = "relay", code = "")))
    }

    @Test
    fun archiveSessionHelpersGuardModeAutoOpenAndMeta() {
        assertEquals("native", resolveArchiveAdoptMode("claude", "claude"))
        assertEquals("handoff", resolveArchiveAdoptMode("claude", "codex"))
        assertEquals("native", resolveArchiveAdoptMode("", "codex"))

        assertFalse(shouldAutoOpenAdoptedThread(currentNonce = 2, initialNonce = 2, lastAdoptedThreadId = "th_1"))
        assertFalse(shouldAutoOpenAdoptedThread(currentNonce = 3, initialNonce = 2, lastAdoptedThreadId = ""))
        assertTrue(shouldAutoOpenAdoptedThread(currentNonce = 3, initialNonce = 2, lastAdoptedThreadId = "th_1"))

        val item = ArchivedSessionItem(
            id = "s1",
            title = "Refactor",
            messageCount = 14,
            gitBranch = "main",
            workspaceName = "MuseDesk"
        )
        assertEquals("14 条消息 · 分支 main · MuseDesk", formatArchiveSessionMeta(item))
    }
}
