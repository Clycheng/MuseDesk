package cc.musedesk.app.core

import org.json.JSONObject
import kotlin.math.roundToInt

val ACCOUNT_POOL_ENGINES: List<Pair<String, String>> = listOf(
    "claude" to "Claude",
    "codex" to "Codex",
    "antigravity" to "Antigravity"
)

data class AccountPoolItem(
    val id: String,
    val engine: String,
    val name: String,
    val isDefault: Boolean = false,
    val active: Boolean = false,
    val loggedIn: Boolean = false,
    val accountLabel: String = "",
    val planLabel: String = "",
    val usedPercent: Double = 0.0,
    val hasQuota: Boolean = false,
    val resetsAt: String = "",
    val loginCmd: String = "",
    val probedAt: Long = 0L
) {
    /** Returns remaining quota percent ONLY when `hasQuota == true`; null prevents false "100% left" display. */
    val remainingPercent: Int?
        get() = if (!hasQuota) null else (100.0 - usedPercent).roundToInt().coerceIn(0, 100)
}

enum class AccountPoolActionKind {
    SWITCH,
    ADD,
    RENAME,
    DELETE
}

data class AccountPoolUiState(
    val loaded: Boolean = false,
    val loading: Boolean = false,
    val probing: Boolean = false,
    val mutating: Boolean = false,
    val refreshingQuotas: Boolean = false,
    val switchingKey: String = "",
    val pendingAction: AccountPoolActionKind? = null,
    val latestLoginCmd: String = "",
    val latestAddedName: String = "",
    val autoRotate: Boolean = false,
    val accounts: List<AccountPoolItem> = emptyList(),
    val error: String = ""
)

data class AccountPoolSheetActions(
    val onRefresh: () -> Unit,
    val onProbe: (engine: String, accountId: String) -> Unit,
    val onSetActive: (engine: String, accountId: String) -> Unit,
    val onSetAutoRotate: (Boolean) -> Unit,
    val onAddAccount: (engine: String, name: String) -> Unit = { _, _ -> },
    val onRenameAccount: (accountId: String, name: String) -> Unit = { _, _ -> },
    val onDeleteAccount: (accountId: String) -> Unit = {},
    val onRefreshGlobalQuotas: () -> Unit = {},
    val onDismissLoginCmd: () -> Unit = {},
    val onOpenArchive: () -> Unit = {},
    val onOpenChannels: () -> Unit = {},
    val skillsActions: SkillsSheetActions = SkillsSheetActions(),
    val diagnosticsActions: HostDiagnosticsSheetActions = HostDiagnosticsSheetActions(),
    val syncVaultActions: SyncVaultSheetActions = SyncVaultSheetActions(),
    val customEnginesActions: CustomEnginesSheetActions = CustomEnginesSheetActions()
)

data class AccountPoolStatePayload(
    val autoRotate: Boolean,
    val accounts: List<AccountPoolItem>
)

data class AccountPoolActionResult(
    val ok: Boolean,
    val error: String,
    val loginCmd: String = "",
    val accountName: String = ""
)

fun parseAccountPoolState(body: JSONObject): AccountPoolStatePayload {
    val autoRotate = body.optBoolean("autoRotate", false)
    val arr = body.optJSONArray("accounts")
    val list = buildList {
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("id", "").trim()
                val engine = obj.optString("engine", "").trim().lowercase()
                if (id.isEmpty() || engine.isEmpty()) continue
                add(
                    AccountPoolItem(
                        id = id,
                        engine = engine,
                        name = obj.optString("name", id).trim().ifEmpty { id },
                        isDefault = obj.optBoolean("isDefault", false),
                        active = obj.optBoolean("active", false),
                        loggedIn = obj.optBoolean("loggedIn", false),
                        accountLabel = obj.optString("accountLabel", "").trim(),
                        planLabel = obj.optString("planLabel", "").trim(),
                        usedPercent = obj.optDouble("usedPercent", 0.0).takeIf { !it.isNaN() } ?: 0.0,
                        hasQuota = obj.optBoolean("hasQuota", false),
                        resetsAt = obj.optString("resetsAt", "").trim(),
                        loginCmd = obj.optString("loginCmd", "").trim(),
                        probedAt = obj.optLong("probedAt", 0L)
                    )
                )
            }
        }
    }
    return AccountPoolStatePayload(autoRotate = autoRotate, accounts = list)
}

fun parseAccountPoolActionResult(body: JSONObject): AccountPoolActionResult = AccountPoolActionResult(
    ok = body.optBoolean("ok", false),
    error = body.optString("error", "").trim(),
    loginCmd = body.optString("loginCmd", "").trim(),
    accountName = body.optJSONObject("account")?.optString("name", "")?.trim().orEmpty()
)

fun formatAccountPoolEntryTrailing(state: AccountPoolUiState): String {
    if (!state.loaded) return "管理 ›"
    val suffix = if (state.autoRotate) " · 自动轮换" else ""
    return "${state.accounts.size} 槽位$suffix ›"
}
