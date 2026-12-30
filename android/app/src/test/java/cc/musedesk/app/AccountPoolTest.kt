package cc.musedesk.app

import cc.musedesk.app.core.AccountPoolUiState
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatAccountPoolEntryTrailing
import cc.musedesk.app.core.parseAccountPoolState
import cc.musedesk.app.state.AccountPoolActions
import cc.musedesk.app.state.AccountPoolReducer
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AccountPoolTest {

    @Test
    fun `parseAccountPoolState prevents false 100 percent when hasQuota is false and computes remaining when true`() {
        val payload = parseAccountPoolState(
            JSONObject()
                .put("autoRotate", true)
                .put(
                    "accounts",
                    JSONArray()
                        .put(
                            JSONObject()
                                .put("id", "default")
                                .put("engine", "codex")
                                .put("name", "默认账号")
                                .put("isDefault", true)
                                .put("active", true)
                                .put("loggedIn", true)
                                .put("usedPercent", 0.0)
                                .put("hasQuota", false)
                        )
                        .put(
                            JSONObject()
                                .put("id", "acc_2")
                                .put("engine", "claude")
                                .put("name", "备用号")
                                .put("loggedIn", true)
                                .put("usedPercent", 82.4)
                                .put("hasQuota", true)
                                .put("resetsAt", "18:00")
                                .put("loginCmd", "CLAUDE_CONFIG_DIR=/tmp/x claude login")
                        )
                )
        )
        assertTrue(payload.autoRotate)
        assertEquals(2, payload.accounts.size)
        assertNull(payload.accounts[0].remainingPercent)
        assertEquals(18, payload.accounts[1].remainingPercent)
        assertEquals("2 槽位 · 自动轮换 ›", formatAccountPoolEntryTrailing(AccountPoolUiState(loaded = true, autoRotate = true, accounts = payload.accounts)))
    }

    @Test
    fun `owner actions enforce switch double-click guard, timeouts, disconnect cleanup, and envelope routing`() {
        val owner = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner")
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val flow = MutableStateFlow(owner)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = AccountPoolActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)
            assertTrue(actions.loadAccounts())
            assertTrue(flow.value.accountPool.loading)
            assertTrue(actions.probeAccounts("codex", ""))
            assertTrue(flow.value.accountPool.probing)
            assertFalse(actions.probeAccounts("codex", ""))

            val stateRed = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "accounts.state",
                JSONObject().put("autoRotate", true).put(
                    "accounts",
                    JSONArray().put(JSONObject().put("id", "acc_1").put("engine", "codex").put("name", "备用号").put("loggedIn", true))
                )
            )!!.state
            assertTrue(stateRed.accountPool.loaded)
            assertFalse(stateRed.accountPool.loading)
            assertFalse(stateRed.accountPool.probing)
            assertTrue(stateRed.accountPool.autoRotate)
            flow.value = stateRed

            assertTrue(actions.setActiveAccount("codex", "acc_1"))
            assertEquals("codex:acc_1", flow.value.accountPool.switchingKey)
            assertFalse(actions.setActiveAccount("codex", "acc_2"))

            val failRed = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value, "accounts.action.result", JSONObject().put("ok", false).put("error", "账号不存在")
            )!!.state
            assertEquals("", failRed.accountPool.switchingKey)
            assertEquals("账号不存在", failRed.accountPool.error)

            val timedOutSwitch = AccountPoolReducer.applySwitchTimeout(
                failRed.copy(accountPool = failRed.accountPool.copy(switchingKey = "codex:acc_1")), "codex:acc_1"
            )
            assertEquals("", timedOutSwitch.accountPool.switchingKey)
            assertTrue(timedOutSwitch.accountPool.error.contains("超时"))

            val timedOutProbe = AccountPoolReducer.applyProbeTimeout(
                owner.copy(accountPool = AccountPoolUiState(loaded = false, loading = true, probing = true))
            )
            assertFalse(timedOutProbe.accountPool.loading)
            assertFalse(timedOutProbe.accountPool.probing)
            assertTrue(timedOutProbe.accountPool.error.contains("超时"))

            assertTrue(actions.setAutoRotate(false))
            assertFalse(flow.value.accountPool.autoRotate)
            assertEquals("accounts.setAutoRotate", sent.last().first)
            assertFalse(sent.last().second.getBoolean("enabled"))

            val disc = AccountPoolReducer.clearOnDisconnect(
                flow.value.copy(accountPool = flow.value.accountPool.copy(probing = true, switchingKey = "codex:acc_1"))
            )
            assertFalse(disc.probing)
            assertEquals("", disc.switchingKey)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `both isolated_tenant and shared_scope non-owners are strictly blocked from accounts actions and state`() {
        val nonOwners = listOf(
            MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT),
            MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        )
        for (st in nonOwners) {
            assertTrue(st.isNonOwner)
            val sent = mutableListOf<String>()
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            try {
                val actions = AccountPoolActions(scope, { t, _, _, _ -> sent.add(t); true }, MutableStateFlow(st))
                assertFalse(actions.loadAccounts())
                assertFalse(actions.probeAccounts("codex"))
                assertFalse(actions.setActiveAccount("codex", "acc_1"))
                assertFalse(actions.setAutoRotate(true))
                assertTrue(sent.isEmpty())
            } finally {
                scope.cancel()
            }
            val stateRed = AccountPoolReducer.reduceAccountsState(
                st,
                JSONObject().put("autoRotate", true).put(
                    "accounts",
                    JSONArray().put(JSONObject().put("id", "a1").put("engine", "claude").put("loginCmd", "CLAUDE_CONFIG_DIR=/Users/host/.secret claude"))
                )
            ).state
            assertTrue(stateRed.accountPool.accounts.isEmpty())
            assertFalse(stateRed.accountPool.loaded)
            val actRed = AccountPoolReducer.reduceAccountActionResult(st, JSONObject().put("ok", true)).state
            assertEquals("", actRed.toastMessage)
        }
    }
}
