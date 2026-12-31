package cc.musedesk.app

import cc.musedesk.app.core.AccountPoolActionKind
import cc.musedesk.app.core.AccountPoolItem
import cc.musedesk.app.core.AccountPoolUiState
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.parseAccountPoolActionResult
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AccountPoolCrudTest {

    @Test
    fun `builders validate engine allowlist and trimmed name lengths`() {
        assertNull(AccountPoolReducer.buildAddBody("unknown", "Backup"))
        assertNull(AccountPoolReducer.buildAddBody("claude", "   "))
        assertNull(AccountPoolReducer.buildAddBody("codex", "a".repeat(65)))
        val addBody = AccountPoolReducer.buildAddBody("  Claude ", "  Work Backup  ")
        assertNotNull(addBody)
        assertEquals("claude", addBody!!.getString("engine"))
        assertEquals("Work Backup", addBody.getString("name"))

        assertNull(AccountPoolReducer.buildRenameBody("", "New"))
        assertNull(AccountPoolReducer.buildRenameBody("acc_1", "   "))
        val renBody = AccountPoolReducer.buildRenameBody(" acc_1 ", " Personal ")
        assertNotNull(renBody)
        assertEquals("acc_1", renBody!!.getString("accountId"))
        assertEquals("Personal", renBody.getString("name"))

        assertNull(AccountPoolReducer.buildDeleteBody("   "))
        val delBody = AccountPoolReducer.buildDeleteBody(" acc_2 ")
        assertEquals("acc_2", delBody!!.getString("accountId"))

        val parsed = parseAccountPoolActionResult(
            JSONObject()
                .put("ok", true)
                .put("loginCmd", "CLAUDE_CONFIG_DIR=/tmp/slot2 claude login")
                .put("account", JSONObject().put("id", "acc_2").put("name", "Work Backup"))
        )
        assertTrue(parsed.ok)
        assertEquals("CLAUDE_CONFIG_DIR=/tmp/slot2 claude login", parsed.loginCmd)
        assertEquals("Work Backup", parsed.accountName)
    }

    @Test
    fun `owner add rename delete and global quota refresh handle loginCmd persistence, default guard, and disconnect cleanup`() {
        val defaultSlot = AccountPoolItem(id = "default", engine = "claude", name = "默认号", isDefault = true, active = true, loggedIn = true)
        val extraSlot = AccountPoolItem(id = "acc_2", engine = "claude", name = "备号2", isDefault = false, active = false, loggedIn = false)
        val owner = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            accountPool = AccountPoolUiState(loaded = true, accounts = listOf(defaultSlot, extraSlot))
        )
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val flow = MutableStateFlow(owner)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = AccountPoolActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)

            // 1. Add account -> loginCmd preserved across subsequent accounts.state broadcast
            assertTrue(actions.addAccount("claude", "公司备号"))
            assertTrue(flow.value.accountPool.mutating)
            assertEquals(AccountPoolActionKind.ADD, flow.value.accountPool.pendingAction)
            assertFalse(actions.addAccount("codex", "重复并发提交"))
            assertEquals("accounts.add", sent.last().first)

            val addRes = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "accounts.action.result",
                JSONObject()
                    .put("ok", true)
                    .put("loginCmd", "CLAUDE_CONFIG_DIR=/Users/owner/.musedesk/acc_3 claude login")
                    .put("account", JSONObject().put("id", "acc_3").put("name", "公司备号"))
            )!!.state
            assertFalse(addRes.accountPool.mutating)
            assertEquals("CLAUDE_CONFIG_DIR=/Users/owner/.musedesk/acc_3 claude login", addRes.accountPool.latestLoginCmd)
            assertEquals("公司备号", addRes.accountPool.latestAddedName)
            assertTrue(addRes.toastMessage.contains("复制宿主机登录命令"))

            val afterBroadcast = SearchAndSchedulesHelper.reduceAuxEnvelope(
                addRes,
                "accounts.state",
                JSONObject().put("autoRotate", false).put(
                    "accounts",
                    JSONArray().put(JSONObject().put("id", "acc_3").put("engine", "claude").put("name", "公司备号"))
                )
            )!!.state
            assertEquals("CLAUDE_CONFIG_DIR=/Users/owner/.musedesk/acc_3 claude login", afterBroadcast.accountPool.latestLoginCmd)
            flow.value = afterBroadcast

            // 2. Disconnect clears sensitive loginCmd
            val afterDisconnect = AccountPoolReducer.clearOnDisconnect(flow.value)
            assertEquals("", afterDisconnect.latestLoginCmd)
            assertEquals("", afterDisconnect.latestAddedName)

            // Dismiss helper works cleanly too
            actions.dismissLoginCmd()
            assertEquals("", flow.value.accountPool.latestLoginCmd)

            // 3. Rename account -> distinct toast
            flow.value = owner
            assertTrue(actions.renameAccount("acc_2", "个人副号"))
            assertEquals("accounts.rename", sent.last().first)
            val renRes = AccountPoolReducer.reduceAccountActionResult(flow.value, JSONObject().put("ok", true)).state
            assertEquals("账号名称已更新", renRes.toastMessage)
            flow.value = renRes

            // 4. Default slot delete blocked locally with zero WS traffic; non-default allowed
            val beforeDeleteCount = sent.size
            assertFalse(actions.deleteAccount("default"))
            assertEquals(beforeDeleteCount, sent.size)
            assertTrue(flow.value.toastMessage.contains("不可删除"))

            assertTrue(actions.deleteAccount("acc_2"))
            assertEquals("accounts.delete", sent.last().first)
            val delRes = AccountPoolReducer.reduceAccountActionResult(flow.value, JSONObject().put("ok", true)).state
            assertEquals("账号槽位已删除", delRes.toastMessage)
            flow.value = delRes

            // 5. Global quota refresh with debounce guard
            assertTrue(actions.refreshGlobalQuotas())
            assertEquals("quota.refresh", sent.last().first)
            assertTrue(flow.value.accountPool.refreshingQuotas)
            assertFalse(actions.refreshGlobalQuotas())

            // 6. Mutation timeout recovery
            val timedOut = AccountPoolReducer.applyMutationTimeout(
                owner.copy(accountPool = owner.accountPool.copy(mutating = true, pendingAction = AccountPoolActionKind.RENAME)),
                AccountPoolActionKind.RENAME
            )
            assertFalse(timedOut.accountPool.mutating)
            assertNull(timedOut.accountPool.pendingAction)
            assertTrue(timedOut.accountPool.error.contains("重命名账号超时"))
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `non-owners in both isolated_tenant and shared_scope are strictly blocked from CRUD, quota refresh, and loginCmd state`() {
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
                assertFalse(actions.addAccount("claude", "非法槽位"))
                assertFalse(actions.renameAccount("acc_2", "改名"))
                assertFalse(actions.deleteAccount("acc_2"))
                assertFalse(actions.refreshGlobalQuotas())
                assertTrue(sent.isEmpty())
            } finally {
                scope.cancel()
            }
            val reduced = AccountPoolReducer.reduceAccountActionResult(
                st,
                JSONObject()
                    .put("ok", true)
                    .put("loginCmd", "CLAUDE_CONFIG_DIR=/Users/host/.secret claude login")
                    .put("account", JSONObject().put("name", "Secret"))
            ).state
            assertEquals("", reduced.accountPool.latestLoginCmd)
            assertEquals("", reduced.accountPool.latestAddedName)
            assertEquals("", reduced.toastMessage)
        }
    }
}
