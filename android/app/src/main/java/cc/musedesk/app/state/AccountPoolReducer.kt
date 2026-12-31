package cc.musedesk.app.state

import cc.musedesk.app.core.AccountPoolActionKind
import cc.musedesk.app.core.AccountPoolUiState
import cc.musedesk.app.core.parseAccountPoolActionResult
import cc.musedesk.app.core.parseAccountPoolState
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for Owner-only `accounts.*` multi-account pool (`US-03A21` + `US-03A38`).
 * Enforces Layer-4 `!state.isNonOwner` guard so host config paths (`loginCmd`) never enter non-owner state.
 */
object AccountPoolReducer {

    private val ALLOWED_ENGINES = setOf("claude", "codex", "antigravity")
    private const val MAX_NAME_LEN = 64

    fun buildProbeBody(engine: String, accountId: String = ""): JSONObject = JSONObject()
        .put("engine", engine.trim().lowercase())
        .put("accountId", accountId.trim())

    fun buildSetActiveBody(engine: String, accountId: String): JSONObject = JSONObject()
        .put("engine", engine.trim().lowercase())
        .put("accountId", accountId.trim())

    fun buildSetAutoRotateBody(enabled: Boolean): JSONObject = JSONObject()
        .put("enabled", enabled)

    fun buildAddBody(engine: String, name: String): JSONObject? {
        val cleanEng = engine.trim().lowercase()
        val cleanName = name.trim()
        if (cleanEng !in ALLOWED_ENGINES || cleanName.isEmpty() || cleanName.length > MAX_NAME_LEN) return null
        return JSONObject()
            .put("engine", cleanEng)
            .put("name", cleanName)
    }

    fun buildRenameBody(accountId: String, name: String): JSONObject? {
        val cleanId = accountId.trim()
        val cleanName = name.trim()
        if (cleanId.isEmpty() || cleanName.isEmpty() || cleanName.length > MAX_NAME_LEN) return null
        return JSONObject()
            .put("accountId", cleanId)
            .put("name", cleanName)
    }

    fun buildDeleteBody(accountId: String): JSONObject? {
        val cleanId = accountId.trim()
        if (cleanId.isEmpty()) return null
        return JSONObject().put("accountId", cleanId)
    }

    fun reduceAccountsState(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val parsed = parseAccountPoolState(body)
        return EnvelopeReduction(
            state.copy(
                accountPool = state.accountPool.copy(
                    loaded = true,
                    loading = false,
                    probing = false,
                    mutating = false,
                    switchingKey = "",
                    pendingAction = null,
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
        val kind = state.accountPool.pendingAction
            ?: if (parsed.loginCmd.isNotBlank()) AccountPoolActionKind.ADD else AccountPoolActionKind.SWITCH

        if (!parsed.ok) {
            val fallback = when (kind) {
                AccountPoolActionKind.ADD -> "新增账号槽位失败，请稍后重试"
                AccountPoolActionKind.RENAME -> "重命名账号失败，请稍后重试"
                AccountPoolActionKind.DELETE -> "删除账号失败，请稍后重试"
                AccountPoolActionKind.SWITCH -> "账号切换失败，请稍后重试"
            }
            val msg = parsed.error.ifBlank { fallback }
            return EnvelopeReduction(
                state.copy(
                    accountPool = state.accountPool.copy(
                        mutating = false,
                        switchingKey = "",
                        pendingAction = null,
                        error = msg
                    ),
                    toastMessage = msg
                )
            )
        }

        val (toast, nextLoginCmd, nextAddedName) = when (kind) {
            AccountPoolActionKind.ADD -> Triple(
                if (parsed.loginCmd.isNotBlank()) "已新增账号槽位，请复制宿主机登录命令" else "已新增账号槽位",
                parsed.loginCmd,
                parsed.accountName
            )
            AccountPoolActionKind.RENAME -> Triple("账号名称已更新", state.accountPool.latestLoginCmd, state.accountPool.latestAddedName)
            AccountPoolActionKind.DELETE -> Triple("账号槽位已删除", state.accountPool.latestLoginCmd, state.accountPool.latestAddedName)
            AccountPoolActionKind.SWITCH -> Triple("账号已切换，下条消息起自动生效", state.accountPool.latestLoginCmd, state.accountPool.latestAddedName)
        }
        return EnvelopeReduction(
            state.copy(
                accountPool = state.accountPool.copy(
                    mutating = false,
                    switchingKey = "",
                    pendingAction = null,
                    latestLoginCmd = nextLoginCmd,
                    latestAddedName = nextAddedName,
                    error = ""
                ),
                toastMessage = toast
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
            accountPool = cur.copy(switchingKey = "", pendingAction = null, error = msg),
            toastMessage = msg
        )
    }

    fun applyMutationTimeout(state: MuseDeskUiState, expectedKind: AccountPoolActionKind): MuseDeskUiState {
        val cur = state.accountPool
        if (!cur.mutating || cur.pendingAction != expectedKind) return state
        val msg = when (expectedKind) {
            AccountPoolActionKind.ADD -> "新增账号槽位超时，请刷新确认是否已创建"
            AccountPoolActionKind.RENAME -> "重命名账号超时，请刷新确认当前名称"
            AccountPoolActionKind.DELETE -> "删除账号超时，请刷新确认槽位列表"
            AccountPoolActionKind.SWITCH -> "切换账号超时，请刷新确认当前生效状态"
        }
        return state.copy(
            accountPool = cur.copy(mutating = false, pendingAction = null, error = msg),
            toastMessage = msg
        )
    }

    fun dismissLoginCmd(state: MuseDeskUiState): MuseDeskUiState {
        val cur = state.accountPool
        if (cur.latestLoginCmd.isEmpty() && cur.latestAddedName.isEmpty()) return state
        return state.copy(accountPool = cur.copy(latestLoginCmd = "", latestAddedName = ""))
    }

    fun clearAll(): AccountPoolUiState = AccountPoolUiState()

    fun clearOnDisconnect(state: MuseDeskUiState): AccountPoolUiState {
        val cur = state.accountPool
        if (
            !cur.loading &&
            !cur.probing &&
            !cur.mutating &&
            !cur.refreshingQuotas &&
            cur.switchingKey.isEmpty() &&
            cur.pendingAction == null &&
            cur.latestLoginCmd.isEmpty() &&
            cur.latestAddedName.isEmpty()
        ) {
            return cur
        }
        return cur.copy(
            loading = false,
            probing = false,
            mutating = false,
            refreshingQuotas = false,
            switchingKey = "",
            pendingAction = null,
            latestLoginCmd = "",
            latestAddedName = ""
        )
    }
}
