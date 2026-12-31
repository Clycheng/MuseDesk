package cc.musedesk.app.state

import cc.musedesk.app.core.AccountPoolActionKind
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

internal fun canDeleteAccountSlot(isNonOwner: Boolean, isDefault: Boolean): Boolean =
    !isNonOwner && !isDefault

internal fun isPoolMutationBusy(mutating: Boolean, switchingKey: String): Boolean =
    mutating || switchingKey.isNotEmpty()

internal class AccountPoolMutationDelegate(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var switchTimeoutJob: Job? = null
    private var mutationTimeoutJob: Job? = null
    private var quotaRefreshJob: Job? = null

    fun cancelAll() {
        cancelPendingMutations()
        quotaRefreshJob?.cancel(); quotaRefreshJob = null
    }

    fun onAccountsStateSettled() = cancelPendingMutations()

    fun onActionResultSettled() = cancelPendingMutations()

    private fun cancelPendingMutations() {
        switchTimeoutJob?.cancel(); switchTimeoutJob = null
        mutationTimeoutJob?.cancel(); mutationTimeoutJob = null
    }

    private fun rejectWithToast(message: String): Boolean {
        uiState.update { it.copy(toastMessage = message) }
        return false
    }

    fun setActiveAccount(engine: String, accountId: String): Boolean {
        val cleanEng = engine.trim().lowercase()
        val cleanId = accountId.trim()
        val st = uiState.value
        if (st.isNonOwner || cleanEng.isEmpty() || cleanId.isEmpty() || isPoolMutationBusy(st.accountPool.mutating, st.accountPool.switchingKey)) return false
        if (st.wsState != WsConnState.CONNECTED) return rejectWithToast("主机未连接，无法切换账号")
        if (!sendWs("accounts.setActive", "", "", AccountPoolReducer.buildSetActiveBody(cleanEng, cleanId))) {
            return rejectWithToast("主机未连接，切换请求未发出")
        }
        val key = "$cleanEng:$cleanId"
        switchTimeoutJob?.cancel()
        uiState.update { it.copy(accountPool = it.accountPool.copy(switchingKey = key, pendingAction = AccountPoolActionKind.SWITCH, error = "")) }
        switchTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { AccountPoolReducer.applySwitchTimeout(it, key) }
        }
        return true
    }

    fun setAutoRotate(enabled: Boolean): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        if (st.wsState != WsConnState.CONNECTED) return rejectWithToast("主机未连接，无法修改自动轮换设置")
        if (!sendWs("accounts.setAutoRotate", "", "", AccountPoolReducer.buildSetAutoRotateBody(enabled))) {
            return rejectWithToast("主机未连接，设置未发出")
        }
        uiState.update {
            it.copy(
                accountPool = it.accountPool.copy(autoRotate = enabled, error = ""),
                toastMessage = if (enabled) "已开启 0% 自动轮换不断线" else "已关闭自动轮换"
            )
        }
        return true
    }

    fun addAccount(engine: String, name: String): Boolean {
        val body = AccountPoolReducer.buildAddBody(engine, name) ?: return false
        return sendMutation("accounts.add", body, AccountPoolActionKind.ADD, "新增账号槽位")
    }

    fun renameAccount(accountId: String, name: String): Boolean {
        val body = AccountPoolReducer.buildRenameBody(accountId, name) ?: return false
        return sendMutation("accounts.rename", body, AccountPoolActionKind.RENAME, "重命名账号")
    }

    fun deleteAccount(accountId: String): Boolean {
        val st = uiState.value
        val cleanId = accountId.trim()
        val isDefault = st.accountPool.accounts.firstOrNull { it.id == cleanId }?.isDefault == true
        if (!canDeleteAccountSlot(st.isNonOwner, isDefault)) {
            return if (!st.isNonOwner && isDefault) rejectWithToast("默认账号槽位不可删除") else false
        }
        val body = AccountPoolReducer.buildDeleteBody(cleanId) ?: return false
        return sendMutation("accounts.delete", body, AccountPoolActionKind.DELETE, "删除账号")
    }

    fun refreshGlobalQuotas(): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.accountPool.refreshingQuotas) return false
        if (st.wsState != WsConnState.CONNECTED) return rejectWithToast("主机未连接，无法刷新全局额度")
        if (!sendWs("quota.refresh", "", "", JSONObject())) return rejectWithToast("主机未连接，全局刷新请求未发出")
        quotaRefreshJob?.cancel()
        uiState.update { it.copy(accountPool = it.accountPool.copy(refreshingQuotas = true, error = ""), toastMessage = "已触发全引擎额度刷新") }
        quotaRefreshJob = scope.launch {
            delay(3_000L)
            uiState.update { it.copy(accountPool = it.accountPool.copy(refreshingQuotas = false)) }
        }
        return true
    }

    private fun sendMutation(type: String, body: JSONObject, kind: AccountPoolActionKind, label: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner || isPoolMutationBusy(st.accountPool.mutating, st.accountPool.switchingKey)) return false
        if (st.wsState != WsConnState.CONNECTED) return rejectWithToast("主机未连接，无法$label")
        if (!sendWs(type, "", "", body)) return rejectWithToast("主机未连接，${label}请求未发出")
        mutationTimeoutJob?.cancel()
        uiState.update { it.copy(accountPool = it.accountPool.copy(mutating = true, pendingAction = kind, error = "")) }
        mutationTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { AccountPoolReducer.applyMutationTimeout(it, kind) }
        }
        return true
    }
}
