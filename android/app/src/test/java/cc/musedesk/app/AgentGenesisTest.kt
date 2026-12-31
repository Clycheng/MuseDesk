package cc.musedesk.app

import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.GENESIS_MAX_PROMPT_CHARS
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatGenesisActLabel
import cc.musedesk.app.core.generateGenesisId
import cc.musedesk.app.core.isValidGenesisId
import cc.musedesk.app.state.AgentGenesisActions
import cc.musedesk.app.state.AgentGenesisReducer
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.TeamCreateHelper
import cc.musedesk.app.state.WorkspaceFilesReducer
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

class AgentGenesisTest {

    @Test
    fun genesisIdAndBuildersEnforceProtocolConstraints() {
        assertTrue(isValidGenesisId("gen_abc123456789"))
        assertFalse(isValidGenesisId("ab"))
        assertFalse(isValidGenesisId("bad/id!"))
        val generated = generateGenesisId("123e4567-e89b-12d3-a456-426614174000")
        assertTrue(generated.startsWith("gen_"))
        assertTrue(isValidGenesisId(generated))

        val hugePrompt = "x".repeat(GENESIS_MAX_PROMPT_CHARS + 500)
        val startBody = AgentGenesisReducer.buildStartBody(generated, "  $hugePrompt  ", "CLAUDE")
        assertNotNull(startBody)
        assertEquals(generated, startBody!!.getString("genesisId"))
        assertEquals("create", startBody.getString("mode"))
        assertEquals("zh-CN", startBody.getString("locale"))
        assertEquals("claude", startBody.getString("engine"))
        assertEquals(GENESIS_MAX_PROMPT_CHARS, startBody.getString("prompt").length)
        assertNull(AgentGenesisReducer.buildStartBody("bad/id", "hello"))
        assertNull(AgentGenesisReducer.buildStartBody(generated, "   "))

        val confirmBody = AgentGenesisReducer.buildConfirmBody(
            genesisId = generated,
            name = "定价专家",
            role = "商业分析",
            greeting = "你好",
            engine = "CODEX",
            workspacePath = "/tmp/ws-alpha",
            includeCustomSkill = false
        )
        assertNotNull(confirmBody)
        assertEquals("codex", confirmBody!!.getString("engine"))
        assertEquals("/tmp/ws-alpha", confirmBody.getString("workspacePath"))
        assertFalse(confirmBody.getBoolean("includeCustomSkill"))
        assertNull(AgentGenesisReducer.buildCancelBody("bad id!"))
        assertEquals("第四幕 · 员工档案已就绪", formatGenesisActLabel("act4_ready"))
    }

    @Test
    fun ownerLifecycleCoversStartProgressReadyConfirmAndCancel() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sent = mutableListOf<Pair<String, JSONObject>>()
            val stateFlow = MutableStateFlow(
                MuseDeskUiState(
                    wsState = WsConnState.CONNECTED,
                    selectedWorkspaceId = "ws_alpha",
                    workspaces = listOf(WorkspaceSummary(id = "ws_alpha", name = "Alpha", rootPath = "/work/alpha"))
                )
            )
            val actions = AgentGenesisActions(scope, { type, _, _, body -> sent.add(type to body); true }, stateFlow)

            assertTrue(actions.openSheet())
            assertTrue(stateFlow.value.teamCreateState.genesis.sheetOpen)
            assertEquals("agent.genesis.status", sent.last().first)

            assertTrue(actions.startGenesis("帮我孵化一位竞品定价分析员", "claude"))
            assertEquals("agent.genesis.start", sent.last().first)
            val gid = stateFlow.value.teamCreateState.genesis.genesisId
            assertTrue(isValidGenesisId(gid))
            assertEquals(AgentGenesisPhase.RUNNING, stateFlow.value.teamCreateState.genesis.phase)
            // Single-flight guard prevents duplicate start while running
            assertFalse(actions.startGenesis("重复提交"))

            // Act 2 progress via SearchAndSchedulesHelper router
            val act2Body = JSONObject()
                .put("genesisId", gid)
                .put("act", "act2_skills")
                .put("status", "started")
                .put("progress", 55)
                .put("message", "正在编写定价拆解技能")
            val r2 = SearchAndSchedulesHelper.reduceAuxEnvelope(stateFlow.value, "agent.genesis.event", act2Body)
            assertNotNull(r2)
            stateFlow.value = r2!!.state
            assertEquals(AgentGenesisPhase.RUNNING, stateFlow.value.teamCreateState.genesis.phase)
            assertEquals(55, stateFlow.value.teamCreateState.genesis.progress)

            // Act 4 ready with draft (Node real ready condition: act4_ready + completed / draft != null)
            val draftJson = JSONObject()
                .put("name", "定价官")
                .put("role", "定价策略顾问")
                .put("engine", "claude")
                .put("summary", "专注 SaaS 竞品定价与商业测算")
                .put("strengths", JSONArray().put("竞品对标"))
                .put("greeting", "你好，随时发我竞品列表。")
                .put("customSkill", JSONObject().put("skillId", "pricing-audit").put("displayName", "定价审计师"))
            val readyBody = JSONObject()
                .put("genesisId", gid)
                .put("act", "act4_ready")
                .put("status", "completed")
                .put("progress", 100)
                .put("draft", draftJson)
            val rReady = AgentGenesisReducer.reduceGenesisEnvelope(stateFlow.value, "agent.genesis.event", readyBody)
            stateFlow.value = rReady.state
            assertEquals(AgentGenesisPhase.READY, stateFlow.value.teamCreateState.genesis.phase)
            assertEquals("定价官", stateFlow.value.teamCreateState.genesis.editedName)
            assertTrue(stateFlow.value.teamCreateState.genesis.includeCustomSkill)

            // User tweaks draft fields and confirms
            actions.updateDraftFields("首席定价官", "定价策略", "发我 URL 即可", false)
            assertTrue(actions.confirmGenesis())
            assertEquals("agent.genesis.confirm", sent.last().first)
            assertEquals("/work/alpha", sent.last().second.getString("workspacePath"))
            assertEquals("首席定价官", sent.last().second.getString("name"))
            assertFalse(sent.last().second.getBoolean("includeCustomSkill"))
            assertEquals(AgentGenesisPhase.CONFIRMING, stateFlow.value.teamCreateState.genesis.phase)

            // Node responds with agent.genesis.confirmed
            val confirmedBody = JSONObject()
                .put("ok", true)
                .put("genesisId", gid)
                .put("agent", JSONObject().put("id", "ag_price_1").put("name", "首席定价官").put("role", "定价策略"))
                .put("thread", JSONObject().put("id", "dm-ag_price_1").put("name", "首席定价官").put("type", "dm").put("agentId", "ag_price_1"))
            val rConf = AgentGenesisReducer.reduceGenesisEnvelope(stateFlow.value, "agent.genesis.confirmed", confirmedBody)
            stateFlow.value = rConf.state
            assertTrue(WorkspaceFilesReducer.isFilesEnvelope("agent.genesis.confirmed"))
            assertEquals(AgentGenesisPhase.IDLE, stateFlow.value.teamCreateState.genesis.phase)
            // Keep sheetOpen=true until AgentGenesisSheet's LaunchedEffect consumes lastConfirmedSeq & invokes onDismiss()
            assertTrue(stateFlow.value.teamCreateState.genesis.sheetOpen)
            assertEquals("dm-ag_price_1", stateFlow.value.teamCreateState.genesis.lastConfirmedThreadId)
            assertEquals(1L, stateFlow.value.teamCreateState.genesis.lastConfirmedSeq)
            assertTrue(stateFlow.value.agents.any { it.id == "ag_price_1" })
            assertTrue(stateFlow.value.threads.any { it.id == "dm-ag_price_1" })
            actions.closeSheet()
            assertFalse(stateFlow.value.teamCreateState.genesis.sheetOpen)

            // Re-open sheet a 2nd time & cancel: lastConfirmedSeq stays strictly monotonic (never reset to 0)
            assertTrue(actions.openSheet())
            assertTrue(actions.startGenesis("第二个员工"))
            assertTrue(actions.cancelGenesis())
            assertEquals("agent.genesis.cancel", sent.last().first)
            val rCancel = AgentGenesisReducer.reduceGenesisEnvelope(stateFlow.value, "agent.genesis.cancelled", JSONObject().put("ok", true))
            stateFlow.value = rCancel.state
            assertEquals(AgentGenesisPhase.IDLE, stateFlow.value.teamCreateState.genesis.phase)
            assertFalse(stateFlow.value.teamCreateState.genesis.cancelling)
            assertEquals(1L, stateFlow.value.teamCreateState.genesis.lastConfirmedSeq)

            // Offline cancel also preserves monotonic lastConfirmedSeq
            stateFlow.value = stateFlow.value.copy(wsState = WsConnState.IDLE)
            assertTrue(actions.cancelGenesis())
            assertEquals(1L, stateFlow.value.teamCreateState.genesis.lastConfirmedSeq)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun ownerOnlyFourLayerGuardBlocksSharedAndIsolatedNonOwners() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            listOf("shared_scope", "isolated_tenant").forEach { mode ->
                val sent = mutableListOf<String>()
                val flow = MutableStateFlow(
                    MuseDeskUiState(
                        wsState = WsConnState.CONNECTED,
                        accessRole = "member",
                        accessMode = mode
                    )
                )
                assertTrue("Mode $mode must be non-owner", flow.value.isNonOwner)
                val actions = AgentGenesisActions(scope, { type, _, _, _ -> sent.add(type); true }, flow)
                assertFalse(actions.openSheet())
                assertFalse(actions.startGenesis("尝试越权孵化"))
                assertFalse(actions.refreshStatus())
                assertFalse(actions.confirmGenesis())
                assertFalse(actions.cancelGenesis())
                assertTrue(sent.isEmpty())

                val readyBody = JSONObject()
                    .put("genesisId", "gen_123456789012")
                    .put("act", "act4_ready")
                    .put("status", "completed")
                    .put("draft", JSONObject().put("name", "越权员工").put("role", "测试"))
                val r = AgentGenesisReducer.reduceGenesisEnvelope(flow.value, "agent.genesis.event", readyBody)
                assertEquals(AgentGenesisPhase.IDLE, r.state.teamCreateState.genesis.phase)
                assertNull(r.state.teamCreateState.genesis.draft)
            }
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun timeoutAndDisconnectCleanTransientGenesisState() {
        val base = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            teamCreateState = TeamCreateHelper.clearPendingOnDisconnect(MuseDeskUiState()).copy(
                genesis = cc.musedesk.app.core.AgentGenesisUiState(
                    sheetOpen = true,
                    genesisId = "gen_timeout00001",
                    phase = AgentGenesisPhase.RUNNING,
                    progress = 40
                )
            )
        )
        val timedOut = AgentGenesisReducer.applyTimeout(base, "gen_timeout00001", AgentGenesisPhase.RUNNING)
        assertEquals(AgentGenesisPhase.ERROR, timedOut.teamCreateState.genesis.phase)
        assertTrue(timedOut.teamCreateState.genesis.error.contains("超时"))

        val cleared = TeamCreateHelper.clearPendingOnDisconnect(base)
        assertEquals(AgentGenesisPhase.IDLE, cleared.genesis.phase)
        assertTrue(cleared.genesis.error.contains("断开"))
    }
}
