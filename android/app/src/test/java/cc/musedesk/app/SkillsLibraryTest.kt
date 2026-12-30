package cc.musedesk.app

import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.SkillItem
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatSkillsEntryTrailing
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.SkillsActions
import cc.musedesk.app.state.SkillsReducer
import cc.musedesk.app.state.WsEnvelopeReducer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SkillsLibraryTest {

    private fun sampleHostStateJson(accessRole: String = "owner", accessMode: String = "shared_scope"): JSONObject =
        JSONObject()
            .put("type", "host.state")
            .put(
                "body",
                JSONObject()
                    .put("accessRole", accessRole)
                    .put("accessMode", accessMode)
                    .put("agents", JSONArray())
                    .put("threads", JSONArray())
                    .put("workspaces", JSONArray())
                    .put(
                        "skills",
                        JSONArray()
                            .put(
                                JSONObject()
                                    .put("name", "market-research")
                                    .put("displayName", "市场深度调研")
                                    .put("description", "官方合规调研 SOP")
                                    .put("category", "research")
                                    .put("source", "official")
                                    .put("readonly", true)
                                    .put("enabled", true)
                                    .put("mountedEngines", JSONArray().put("claude").put("codex"))
                            )
                            .put(
                                JSONObject()
                                    .put("name", "custom-helper")
                                    .put("displayName", "自定义助手")
                                    .put("source", "private")
                                    .put("readonly", false)
                                    .put("enabled", false)
                                    .put("mountedEngines", JSONArray().put("antigravity"))
                            )
                    )
            )

    @Test
    fun `host state skills parse official readonly block remove allow toggle and skills updated sync`() {
        val initial = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner")
        val reduced = WsEnvelopeReducer.reduce(initial, sampleHostStateJson())
        assertTrue(reduced.state.skillsState.loaded)
        assertEquals(2, reduced.state.skillsState.skills.size)
        assertEquals("1/2 启用 ›", formatSkillsEntryTrailing(reduced.state.skillsState))
        val official = reduced.state.skillsState.skills.first { it.name == "market-research" }
        val custom = reduced.state.skillsState.skills.first { it.name == "custom-helper" }
        assertTrue(official.isReadonly)
        assertFalse(custom.isReadonly)

        val flow = MutableStateFlow(reduced.state)
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = SkillsActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)

            // Official readonly skill: remove is blocked, toggle is allowed
            assertFalse(actions.removeSkill(official))
            assertTrue(sent.isEmpty())
            assertTrue(actions.toggleSkill(official.name, false))
            assertEquals("skill.sync", sent.last().first)
            assertEquals("toggle", sent.last().second.optString("action"))
            assertEquals("market-research", sent.last().second.optString("name"))
            assertFalse(sent.last().second.optBoolean("enabled"))

            val afterToggle = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "skill.sync.result",
                JSONObject().put("ok", true).put("action", "toggle").put("name", "market-research").put("enabled", false)
            )!!.state
            assertFalse(afterToggle.skillsState.skills.first { it.name == "market-research" }.enabled)
            flow.value = afterToggle

            // Custom skill: remove succeeds and updates list via skills.updated
            assertTrue(actions.removeSkill(custom))
            assertEquals("remove", sent.last().second.optString("action"))
            val afterUpdated = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "skills.updated",
                JSONObject().put("skills", JSONArray().put(JSONObject().put("name", "market-research").put("source", "official").put("readonly", true).put("enabled", false)))
            )!!.state
            assertEquals(1, afterUpdated.skillsState.skills.size)
            assertTrue(afterUpdated.skillsState.pendingSkillNames.isEmpty())

            // Timeout clears pending name and reports error
            val timed = SkillsReducer.applyPendingTimeout(
                afterUpdated.copy(skillsState = afterUpdated.skillsState.copy(pendingSkillNames = setOf("market-research"))),
                "market-research"
            )
            assertTrue(timed.skillsState.pendingSkillNames.isEmpty())
            assertTrue(timed.skillsState.error.isNotBlank())
            actions.cancelAllJobs()
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `non-owner isolated_tenant and shared_scope blocked on host state actions and reducers`() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            for (mode in listOf(TEAM_ACCESS_MODE_ISOLATED_TENANT, TEAM_ACCESS_MODE_SHARED_SCOPE)) {
                val base = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = mode)
                val afterHostState = WsEnvelopeReducer.reduce(base, sampleHostStateJson("member", mode)).state
                assertTrue(afterHostState.skillsState.skills.isEmpty())
                assertFalse(afterHostState.skillsState.loaded)

                val flow = MutableStateFlow(afterHostState)
                val sent = mutableListOf<String>()
                val actions = SkillsActions(scope, { t, _, _, _ -> sent.add(t); true }, flow)
                assertFalse(actions.refreshSkills())
                assertFalse(actions.toggleSkill("custom-helper", true))
                assertFalse(actions.removeSkill(SkillItem(name = "custom-helper", source = "private")))
                assertTrue(sent.isEmpty())

                val r1 = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "skills.updated", JSONObject().put("skills", JSONArray().put(JSONObject().put("name", "leak"))))!!.state
                assertTrue(r1.skillsState.skills.isEmpty())
                val r2 = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "skill.sync.result", JSONObject().put("ok", false).put("error", "err"))!!.state
                assertEquals("", r2.skillsState.error)
            }
            val parsedSnap = ProtocolParser.parseHostState(sampleHostStateJson().getJSONObject("body"))
            assertEquals(2, parsedSnap.skills.size)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `same name official and private skills have distinct unique keys and remove preserves official`() {
        val dupArr = JSONArray()
            .put(JSONObject().put("name", "market-research").put("source", "official").put("readonly", true).put("enabled", true))
            .put(JSONObject().put("name", "market-research").put("source", "private").put("readonly", false).put("enabled", true))
        val init = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner")
        val loaded = SearchAndSchedulesHelper.reduceAuxEnvelope(init, "skills.updated", JSONObject().put("skills", dupArr))!!.state
        assertEquals(2, loaded.skillsState.skills.size)
        val keys = loaded.skillsState.skills.map { it.uniqueKey }.toSet()
        assertEquals(2, keys.size)

        val afterRemove = SearchAndSchedulesHelper.reduceAuxEnvelope(
            loaded,
            "skill.sync.result",
            JSONObject().put("ok", true).put("action", "remove").put("name", "market-research")
        )!!.state
        assertEquals(1, afterRemove.skillsState.skills.size)
        assertTrue(afterRemove.skillsState.skills.single().isReadonly)
        assertEquals("official", afterRemove.skillsState.skills.single().source)
    }
}
