package cc.musedesk.app.state

import cc.musedesk.app.core.AccountPoolUiState
import cc.musedesk.app.core.parseAccountPoolActionResult
import cc.musedesk.app.core.parseAccountPoolState
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for Owner-only `accounts.*` multi-account pool (`US-03A21`).
 * Enforces Layer-4 `!state.isNonOwner` guard so host config paths (`loginCmd`) never enter non-owner state.
 */
object AccountPoolReducer {

    fun buildProbeBody(engine: String, accountId: String = ""): JSONObject = JSONObject()
        .put("engine", engine.trim().lowercase())
        .put("accountId", accountId.trim())

    fun buildSetActiveBody(engine: String, accountId: String): JSONObject = JSONObject()
        .put("engine", engine.trim().lowercase())
        .put("accountId", accountId.trim())

    fun buildSetAutoRotateBody(enabled: Boolean): JSONObject = JSONObject()
        .put("enabled", enabled)

    fun reduceAccountsState(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val parsed = parseAccountPoolState(body)
        return EnvelopeReduction(
            state.copy(
                accountPool = state.accountPool.copy(
                    loaded = true,
                    loading = false,
                    probing = false,
                    switchingKey = "",
                    autoRotate = parsed.autoRotate,
                    accounts = parsed.accounts,
                    error = ""
                )
            )
        )
    }

    fun reduceAccountActionResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val parsed = parseAccountPoolActionResult(body)
        if (!parsed.ok) {
            val msg = parsed.error.ifBlank { "账号切换失败，请稍后重试" }
            return EnvelopeReduction(
                state.copy(
                    accountPool = state.accountPool.copy(switchingKey = "", error = msg),
                    toastMessage = msg
                )
            )
        }
        return EnvelopeReduction(
            state.copy(
                accountPool = state.accountPool.copy(switchingKey = "", error = ""),
                toastMessage = "账号已切换，下条消息起自动生效"
            )
        )
    }

    fun applyProbeTimeout(state: MuseDeskUiState): MuseDeskUiState {
        val cur = state.accountPool
        if (!cur.probing && !cur.loading) return state
        return state.copy(
            accountPool = cur.copy(
                loading = false,
                probing = false,
                error = if (cur.loaded) cur.error else "读取账号池超时，请检查主机连接后重试"
            )
        )
    }

    fun applySwitchTimeout(state: MuseDeskUiState, expectedKey: String): MuseDeskUiState {
        val cur = state.accountPool
        if (cur.switchingKey != expectedKey) return state
        val msg = "切换账号超时，请刷新确认当前生效状态"
        return state.copy(
            accountPool = cur.copy(switchingKey = "", error = msg),
            toastMessage = msg
        )
    }

    fun clearAll(): AccountPoolUiState = AccountPoolUiState()

    fun clearOnDisconnect(state: MuseDeskUiState): AccountPoolUiState {
        val cur = state.accountPool
        if (!cur.loading && !cur.probing && cur.switchingKey.isEmpty()) return cur
        return cur.copy(loading = false, probing = false, switchingKey = "")
    }
}
