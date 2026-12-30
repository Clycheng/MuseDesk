package cc.musedesk.app

import cc.musedesk.app.core.ApiEngineDraft
import cc.musedesk.app.core.CustomEngineItem
import cc.musedesk.app.core.CustomEnginesUiState
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.isLocalEndpoint
import cc.musedesk.app.core.validateApiEngineDraft
import cc.musedesk.app.state.ControllerActionHelpers
import cc.musedesk.app.state.CustomEnginesActions
import cc.musedesk.app.state.CustomEnginesReducer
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

class CustomEnginesTest {

    private fun sampleListResult(): JSONObject = JSONObject()
        .put("ok", true)
        .put("configPath", "~/.musedesk/engines.json")
        .put(
            "builtinEngines",
            JSONArray()
                .put(JSONObject().put("engine", "claude").put("displayName", "Claude").put("installed", true).put("loggedIn", true).put("version", "1.0.24"))
                .put(JSONObject().put("engine", "codex").put("displayName", "Codex").put("installed", true).put("loggedIn", false))
        )
        .put(
            "customEngines",
            JSONArray()
                .put(
                    JSONObject()
                        .put("id", "deepseek")
                        .put("displayName", "DeepSeek")
                        .put("kind", "api_openai")
                        .put("provider", "deepseek")
                        .put("baseUrl", "https://api.deepseek.com/v1")
                        .put("model", "deepseek-chat")
                        .put("enabled", true)
                        .put("hasApiKey", true)
                        .put("apiKeyPreview", "sk-****1234")
                )
                .put(
                    JSONObject()
                        .put("id", "my-cli")
                        .put("displayName", "My CLI")
                        .put("kind", "plugin_cli")
                        .put("provider", "custom_cli")
                        .put("command", "aider")
                        .put("enabled", true)
                )
        )

    @Test
    fun dualConsumptionPreservesAvailableEnginesAndTenantIsolation() {
        // 1. Owner receives engines.list.result -> BOTH availableEngines AND customEnginesState populated
        val owner = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner")
        val afterOwner = SearchAndSchedulesHelper.reduceAuxEnvelope(owner, "engines.list.result", sampleListResult())!!.state
        assertTrue(afterOwner.availableEngines.any { it.id == "claude" && it.isBuiltin })
        assertTrue(afterOwner.availableEngines.any { it.id == "deepseek" && !it.isBuiltin })
        assertTrue(afterOwner.customEnginesState.loaded)
        assertEquals(2, afterOwner.customEnginesState.builtinEngines.size)
        assertEquals(2, afterOwner.customEnginesState.customEngines.size)
        assertTrue(afterOwner.customEnginesState.customEngines[0].isApiFamily)
        assertFalse(afterOwner.customEnginesState.customEngines[1].isApiFamily)

        // 2. Isolated tenant still gets non-builtin availableEngines via AgentControlHelper,
        //    while customEnginesState stays completely empty (Layer 4 Owner-only guard!)
        val tenant = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT
        )
        val afterTenant = SearchAndSchedulesHelper.reduceAuxEnvelope(tenant, "engines.list.result", sampleListResult())!!.state
        assertFalse(afterTenant.availableEngines.any { it.id == "claude" })
        assertTrue(afterTenant.availableEngines.any { it.id == "deepseek" })
        assertFalse(afterTenant.customEnginesState.loaded)
        assertTrue(afterTenant.customEnginesState.customEngines.isEmpty())
    }

    @Test
    fun validationFourCommandsSyncAvailableEnginesAndSecretClearNonce() {
        // Validation: remote requires key; localhost / ollama allowed without key; plugin_cli rejected in mobile form
        assertTrue(isLocalEndpoint("http://127.0.0.1:11434/v1"))
        assertFalse(isLocalEndpoint("https://api.deepseek.com/v1"))
        assertNotNull(validateApiEngineDraft(ApiEngineDraft(displayName = "DS", baseUrl = "https://api.deepseek.com/v1", model = "deepseek-chat", apiKey = "")))
        assertNull(validateApiEngineDraft(ApiEngineDraft(displayName = "Ollama", provider = "ollama", baseUrl = "http://127.0.0.1:11434/v1", model = "qwen2.5", apiKey = "")))
        assertNotNull(validateApiEngineDraft(ApiEngineDraft(displayName = "CLI", kind = "plugin_cli", baseUrl = "https://x.io", model = "m", apiKey = "k")))

        val sent = mutableListOf<Pair<String, JSONObject>>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner"))
        val actions = CustomEnginesActions(scope, { type, _, _, body -> sent += type to body; true }, flow)

        // List
        assertTrue(actions.refreshList())
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "engines.list.result", sampleListResult())!!.state

        // Upsert API engine -> bumps secretClearNonce & syncs availableEngines
        val beforeNonce = flow.value.customEnginesState.secretClearNonce
        val draft = ApiEngineDraft(displayName = "OpenRouter", slug = "openrouter", kind = "api_openai", provider = "openrouter", baseUrl = "https://openrouter.ai/api/v1", model = "gpt-4o", apiKey = "sk-live-secret")
        assertTrue(actions.upsertApiEngine(draft))
        assertEquals("engines.upsert", sent.last().first)
        val upsertResp = JSONObject()
            .put("ok", true)
            .put("engine", JSONObject().put("id", "openrouter").put("displayName", "OpenRouter"))
            .put("customEngines", JSONArray().put(JSONObject().put("id", "openrouter").put("displayName", "OpenRouter").put("kind", "api_openai").put("enabled", true)))
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "engines.upsert.result", upsertResp)!!.state
        assertEquals(beforeNonce + 1, flow.value.customEnginesState.secretClearNonce)
        assertTrue(flow.value.availableEngines.any { it.id == "openrouter" })
        assertTrue(flow.value.availableEngines.any { it.id == "claude" && it.isBuiltin })

        // Test existing plugin_cli engine (read-only test allowed!)
        val cliItem = CustomEngineItem(id = "my-cli", displayName = "My CLI", kind = "plugin_cli", provider = "custom_cli", command = "aider")
        assertTrue(actions.testExistingEngine(cliItem))
        assertEquals("engines.test", sent.last().first)
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(
            flow.value, "engines.test.result",
            JSONObject().put("ok", true).put("id", "my-cli").put("latencyMs", 142L).put("version", "0.82.0")
        )!!.state
        assertEquals(142L, flow.value.customEnginesState.testResults["my-cli"]?.latencyMs)

        // Builtin delete blocked; custom delete shows affectedAgentIds + fallbackEngine & removes from availableEngines
        assertFalse(actions.deleteEngine("claude"))
        assertTrue(actions.deleteEngine("openrouter"))
        assertEquals("engines.delete", sent.last().first)
        val delResp = JSONObject()
            .put("ok", true)
            .put("deletedId", "openrouter")
            .put("fallbackEngine", "claude")
            .put("affectedAgentIds", JSONArray().put("ag_1").put("ag_2"))
            .put("customEngines", JSONArray())
        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "engines.delete.result", delResp)!!.state
        assertFalse(flow.value.availableEngines.any { it.id == "openrouter" })
        assertTrue(flow.value.customEnginesState.notice.contains("2 位员工"))
        assertTrue(flow.value.customEnginesState.notice.contains("claude"))
        scope.cancel()
    }

    @Test
    fun nonOwnerBlockedAndTimeoutDisconnectHostSwitchClearState() {
        val sent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val member = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member")
        val flow = MutableStateFlow(member)
        val actions = CustomEnginesActions(scope, { t, _, _, _ -> sent += t; true }, flow)

        assertFalse(actions.refreshList())
        assertFalse(actions.upsertApiEngine(ApiEngineDraft(displayName = "X", baseUrl = "https://x.io", model = "m", apiKey = "k")))
        assertFalse(actions.deleteEngine("deepseek"))
        assertFalse(actions.testExistingEngine(CustomEngineItem(id = "deepseek")))
        assertTrue(sent.isEmpty())

        val busy = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            customEnginesState = CustomEnginesUiState(loaded = true, saving = true, customEngines = listOf(CustomEngineItem(id = "ds")))
        )
        val timedOut = CustomEnginesReducer.applyTimeout(busy, "保存引擎配置")
        assertFalse(timedOut.customEnginesState.isBusy)
        assertTrue(timedOut.customEnginesState.error.contains("15s"))

        val disconnected = ControllerActionHelpers.applyWsStateChange(busy, WsConnState.RECONNECTING, "lost")
        assertFalse(disconnected.customEnginesState.isBusy)
        assertEquals(busy.customEnginesState.secretClearNonce + 1, disconnected.customEnginesState.secretClearNonce)

        val switched = ControllerActionHelpers.applyHostSwitch(
            current = busy,
            host = HostSummary(id = "h2", name = "Mac-B", os = "darwin", status = "online"),
            cachedSnap = null,
            hostReadIds = emptyMap(),
            hostReadTs = emptyMap()
        )
        assertFalse(switched.customEnginesState.loaded)
        assertTrue(switched.customEnginesState.customEngines.isEmpty())
        scope.cancel()
    }
}
