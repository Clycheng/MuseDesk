package cc.musedesk.app

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.ControllerEnvelopeAndThreadCoordinator
import cc.musedesk.app.state.EnvelopeSettledCallbacks
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.ReadSyncTracker
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8HControllerSlimRegressionTest {

    private fun sampleState(accessRole: String = "owner", openThreadId: String? = "t-1"): MuseDeskUiState =
        MuseDeskUiState(
            activeHostId = "host-1",
            accessRole = accessRole,
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE,
            wsState = WsConnState.CONNECTED,
            openThreadId = openThreadId,
            agents = listOf(AgentSummary(id = "ag-1", name = "架构师", role = "Lead")),
            threads = listOf(
                ThreadSummary(
                    id = "t-1",
                    name = "研发群",
                    type = "group",
                    workspaceId = "__general__",
                    lastMessageId = 12L,
                    lastMessageAt = 2000L
                )
            )
        )

    @Test
    fun handleEnvelopeRoutesFilesSettledHostStateCursorsAndBackgroundNotify() {
        val state = MutableStateFlow(sampleState())
        val sentCommands = mutableListOf<String>()
        var cachedHostSaved = ""
        var savedReadCursorsCount = 0
        val filesSettledTypes = mutableListOf<String>()
        var hostStateUpgradeChecks = 0
        var bgNotifyTitle = ""

        val coordinator = ControllerEnvelopeAndThreadCoordinator(
            uiState = state,
            readSyncTracker = ReadSyncTracker(),
            sendWs = { type, _, _, _ -> sentCommands.add(type); true },
            sendThreadMsg = { _, _, _, _, _ -> true },
            saveCachedHostState = { hostId, _ -> cachedHostSaved = hostId },
            saveReadCursors = { _, _, _ -> savedReadCursorsCount++ },
            saveSelectedWorkspaceId = {},
            showToast = { msg -> state.value = state.value.copy(toastMessage = msg) },
            onAutoSpeakSummary = { _, _ -> },
            onBackgroundNotify = { title, _, _ -> bgNotifyTitle = title },
            settled = EnvelopeSettledCallbacks(
                onHostStateUpgradeCheck = { hostStateUpgradeChecks++ },
                onFilesSettled = { envType, _, _ -> filesSettledTypes.add(envType) }
            )
        )

        // 1. WorkspaceFilesReducer.isFilesEnvelope -> onFilesSettled must fire for files & org governance envelopes
        coordinator.handleEnvelope(
            JSONObject().put("type", "org.whitelist.updated").put("body", JSONObject().put("edges", JSONArray())),
            isAppInForeground = true
        )
        assertEquals(listOf("org.whitelist.updated"), filesSettledTypes)

        // 2. host.state -> saves cached host json, fires upgrade check, saves read cursors
        val hostStateBody = JSONObject()
            .put("workspaces", JSONArray())
            .put("agents", JSONArray())
            .put("threads", JSONArray().put(JSONObject().put("id", "t-1").put("name", "研发群").put("type", "group").put("lastMessageId", 15)))
        coordinator.handleEnvelope(JSONObject().put("type", "host.state").put("body", hostStateBody), isAppInForeground = true)
        assertEquals("host-1", cachedHostSaved)
        assertEquals(1, hostStateUpgradeChecks)
        assertTrue(savedReadCursorsCount >= 1)

        // 3. Background notification fires when app is NOT in foreground
        val permEnv = JSONObject().put("type", "agent.event").put("threadId", "t-1").put("agentId", "ag-1").put("ts", 5000L)
            .put("body", JSONObject().put("kind", "permission.requested").put("requestId", "p-1").put("action", "部署"))
        coordinator.handleEnvelope(permEnv, isAppInForeground = false)
        assertTrue(bgNotifyTitle.isNotBlank())
        assertEquals(1, state.value.approvals.size)
    }

    @Test
    fun sharedScopeGuardsAndSendMessageOptimisticVsOfflineWorkEquivalently() {
        val sharedState = MutableStateFlow(sampleState(accessRole = "member"))
        val sent = mutableListOf<String>()
        val toasts = mutableListOf<String>()

        val sharedCoord = ControllerEnvelopeAndThreadCoordinator(
            uiState = sharedState,
            readSyncTracker = ReadSyncTracker(),
            sendWs = { type, _, _, _ -> sent.add(type); true },
            sendThreadMsg = { _, _, _, _, _ -> false },
            saveCachedHostState = { _, _ -> },
            saveReadCursors = { _, _, _ -> },
            saveSelectedWorkspaceId = {},
            showToast = { toasts.add(it) },
            onAutoSpeakSummary = { _, _ -> },
            onBackgroundNotify = { _, _, _ -> },
            settled = EnvelopeSettledCallbacks()
        )

        sharedCoord.openOrStartDmWithAgent("ag-1")
        sharedCoord.answerApproval(
            ApprovalCardItem(id = "a1", threadId = "t-1", threadName = "研发群", kind = ApprovalKind.PERMISSION, title = "Run", summary = "执行命令"),
            approve = true
        )
        sharedCoord.emitMarkReadIfOwner("t-1")
        assertTrue(sent.isEmpty())
        assertEquals(2, toasts.size)

        // Offline sendMessage shows toast and does not append optimistic message
        sharedCoord.sendMessage("t-1", "测试断连", voiceOrigin = false)
        assertTrue(sharedState.value.threads[0].messages.isEmpty())
        assertTrue(toasts.last().contains("未连接"))

        // Online sendMessage appends optimistic user message
        val ownerState = MutableStateFlow(sampleState(accessRole = "owner"))
        val ownerCoord = ControllerEnvelopeAndThreadCoordinator(
            uiState = ownerState,
            readSyncTracker = ReadSyncTracker(),
            sendWs = { _, _, _, _ -> true },
            sendThreadMsg = { _, _, _, _, _ -> true },
            saveCachedHostState = { _, _ -> },
            saveReadCursors = { _, _, _ -> },
            saveSelectedWorkspaceId = {},
            showToast = {},
            onAutoSpeakSummary = { _, _ -> },
            onBackgroundNotify = { _, _, _ -> },
            settled = EnvelopeSettledCallbacks()
        )
        ownerCoord.sendMessage("t-1", "你好团队", voiceOrigin = false)
        assertEquals(1, ownerState.value.threads[0].messages.size)
        assertEquals("你好团队", ownerState.value.threads[0].messages[0].text)
        assertFalse(ownerState.value.threads[0].messages[0].streaming)
    }
}
