package cc.musedesk.app

import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.ProtocolEntityParsers
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.SharedHostScope
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.screens.formatDocsScopeLabel
import cc.musedesk.app.ui.screens.formatProfileHostRoleLabel
import cc.musedesk.app.ui.screens.formatThemeModeLabel
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8KProfileParserDocsRegressionTest {

    @Test
    fun profileHostRoleThemeAndDocsScopeLabelsCoverAllStates() {
        assertEquals("点击刷新或切换主机", formatProfileHostRoleLabel(null, WsConnState.IDLE))
        val isoHost = HostSummary(id = "h1", name = "Mac", os = "darwin", status = "online", accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT)
        assertTrue(formatProfileHostRoleLabel(isoHost, WsConnState.CONNECTED).contains("独立零知情隔离区"))
        val sharedHost = HostSummary(id = "h2", name = "Mac", os = "darwin", status = "online", accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE, sharedScope = SharedHostScope("workspace", "ws1", "核心研发"))
        assertEquals("受邀共享 · 核心研发", formatProfileHostRoleLabel(sharedHost, WsConnState.CONNECTED))
        val ownerHost = HostSummary(id = "h3", name = "Mac", os = "darwin", status = "online")
        assertEquals("实时已连接 · darwin", formatProfileHostRoleLabel(ownerHost, WsConnState.CONNECTED))
        assertEquals("未连接 · 点击重连或切换", formatProfileHostRoleLabel(ownerHost, WsConnState.CONNECTING))

        assertEquals("跟随系统", formatThemeModeLabel(ThemeMode.SYSTEM))
        assertEquals("浅色", formatThemeModeLabel(ThemeMode.LIGHT))
        assertEquals("深色", formatThemeModeLabel(ThemeMode.DARK))

        val ws = listOf(WorkspaceSummary(id = "ws-a", name = "增长空间"))
        assertEquals("独立隔离区 · 增长空间", formatDocsScopeLabel(MuseDeskUiState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT, workspaces = ws, selectedWorkspaceId = "ws-a")))
        assertEquals("已授权 · 核心研发", formatDocsScopeLabel(MuseDeskUiState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE, sharedScope = SharedHostScope("workspace", "ws-a", "核心研发"))))
        assertEquals("增长空间", formatDocsScopeLabel(MuseDeskUiState(accessRole = "owner", workspaces = ws, selectedWorkspaceId = "ws-a")))
    }

    @Test
    fun protocolEntityParsersPreserveStableIdStepsSecretaryAndQueuedFilter() {
        val msgArr = JSONArray()
            .put(JSONObject().put("id", 42).put("clientMsgId", "c1").put("from", "ag-1").put("text", "hi").put("steps", JSONArray().put(JSONObject().put("tool", "read"))))
            .put(JSONObject().put("id", 0).put("clientMsgId", "c2").put("from", "user").put("text", "raw").put("steps", "step-text"))
            .put(JSONObject().put("id", 0).put("ts", 999L).put("from", "system").put("text", "null-steps").put("steps", JSONObject.NULL))
        val msgs = ProtocolEntityParsers.parseMessages(msgArr, "t-1")
        assertEquals(3, msgs.size)
        assertEquals("t-1_db_42", msgs[0].id)
        assertTrue(msgs[0].hasSteps)
        assertEquals(1, msgs[0].stepsCount)
        assertEquals("uc_c2", msgs[1].id)
        assertEquals("step-text", msgs[1].stepsRaw)
        assertTrue(msgs[1].hasSteps)
        assertEquals("t-1_m_2_999", msgs[2].id)
        assertFalse(msgs[2].hasSteps)

        val secThread = ProtocolEntityParsers.parseSingleThread(
            JSONObject().put("id", "dm-sec").put("type", "dm").put("agentId", "admin-1").put("name", "平台秘书"),
            adminAgentIds = setOf("admin-1")
        )
        assertNotNull(secThread)
        assertTrue(secThread!!.isPlatformSecretary)
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, secThread.workspaceId)

        val qArr = JSONArray()
            .put(JSONObject().put("id", "  ").put("text", "skip-empty"))
            .put(JSONObject().put("id", "q-1").put("text", "valid").put("attachmentCount", 2))
        val queued = ProtocolEntityParsers.parseQueuedMessages(qArr)
        assertEquals(1, queued.size)
        assertEquals("q-1", queued[0].id)
        assertEquals(2, queued[0].attachmentCount)
    }
}
