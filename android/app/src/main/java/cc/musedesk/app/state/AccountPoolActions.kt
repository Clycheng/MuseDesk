package cc.musedesk.app.state

import cc.musedesk.app.core.AccountPoolSheetActions
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only coordinator for `accounts.list`, `accounts.probe` (12s), `accounts.setActive` (10s), and `accounts.setAutoRotate`.
 */
class AccountPoolActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var probeTimeoutJob: Job? = null
    private var switchTimeoutJob: Job? = null
    val archive: ArchiveSessionsActions = ArchiveSessionsActions(scope, sendWs, uiState)
    val channels: ChannelsControlActions = ChannelsControlActions(scope, sendWs, uiState)
    val skills: SkillsActions = SkillsActions(scope, sendWs, uiState)
    val diagnostics: HostDiagnosticsActions = HostDiagnosticsActions(scope, sendWs, uiState)
    val syncVault: SyncVaultActions = SyncVaultActions(scope, sendWs, uiState)
    val customEngines: CustomEnginesActions = CustomEnginesActions(scope, sendWs, uiState)

    fun cancelAllJobs() {
        probeTimeoutJob?.cancel(); probeTimeoutJob = null
        switchTimeoutJob?.cancel(); switchTimeoutJob = null
        archive.cancelAllJobs(); channels.cancelAllJobs(); skills.cancelAllJobs(); diagnostics.cancelAllJobs(); syncVault.cancelAllJobs(); customEngines.cancelAllJobs()
    }

    fun onAccountsStateSettled() {
        probeTimeoutJob?.cancel(); probeTimeoutJob = null
        switchTimeoutJob?.cancel(); switchTimeoutJob = null
    }

    fun onActionResultSettled() {
        switchTimeoutJob?.cancel(); switchTimeoutJob = null
    }

    fun loadAccounts(): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(accountPool = it.accountPool.copy(loading = false, error = "主机未连接，无法获取账号池")) }
            return false
        }
        val sent = sendWs("accounts.list", "", "", JSONObject())
        if (!sent) {
            uiState.update { it.copy(accountPool = it.accountPool.copy(loading = false, error = "主机未连接，请求未发出")) }
            return false
        }
        probeTimeoutJob?.cancel()
        uiState.update { it.copy(accountPool = it.accountPool.copy(loading = true, error = "")) }
        probeTimeoutJob = scope.launch {
            delay(12_000L)
            uiState.update { AccountPoolReducer.applyProbeTimeout(it) }
        }
        return true
    }

    fun probeAccounts(engine: String = "", accountId: String = ""): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.accountPool.probing) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法探测余量") }
            return false
        }
        val sent = sendWs("accounts.probe", "", "", AccountPoolReducer.buildProbeBody(engine, accountId))
        if (!sent) {
            uiState.update { it.copy(toastMessage = "主机未连接，探测请求未发出") }
            return false
        }
        probeTimeoutJob?.cancel()
        uiState.update { it.copy(accountPool = it.accountPool.copy(probing = true, error = "")) }
        probeTimeoutJob = scope.launch {
            delay(12_000L)
            uiState.update { AccountPoolReducer.applyProbeTimeout(it) }
        }
        return true
    }

    fun setActiveAccount(engine: String, accountId: String): Boolean {
        val cleanEng = engine.trim().lowercase()
        val cleanId = accountId.trim()
        val st = uiState.value
        if (st.isNonOwner || cleanEng.isEmpty() || cleanId.isEmpty() || st.accountPool.switchingKey.isNotEmpty()) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法切换账号") }
            return false
        }
        val sent = sendWs("accounts.setActive", "", "", AccountPoolReducer.buildSetActiveBody(cleanEng, cleanId))
        if (!sent) {
            uiState.update { it.copy(toastMessage = "主机未连接，切换请求未发出") }
            return false
        }
        val key = "$cleanEng:$cleanId"
        switchTimeoutJob?.cancel()
        uiState.update { it.copy(accountPool = it.accountPool.copy(switchingKey = key, error = "")) }
        switchTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { AccountPoolReducer.applySwitchTimeout(it, key) }
        }
        return true
    }

    fun setAutoRotate(enabled: Boolean): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法修改自动轮换设置") }
            return false
        }
        val sent = sendWs("accounts.setAutoRotate", "", "", AccountPoolReducer.buildSetAutoRotateBody(enabled))
        if (!sent) {
            uiState.update { it.copy(toastMessage = "主机未连接，设置未发出") }
            return false
        }
        uiState.update {
            it.copy(
                accountPool = it.accountPool.copy(autoRotate = enabled, error = ""),
                toastMessage = if (enabled) "已开启 0% 自动轮换不断线" else "已关闭自动轮换"
            )
        }
        return true
    }

    fun asSheetActions(onOpenArchive: () -> Unit = {}, onOpenChannels: () -> Unit = {}): AccountPoolSheetActions = AccountPoolSheetActions(
        onRefresh = { loadAccounts() },
        onProbe = { eng, aid -> probeAccounts(eng, aid) },
        onSetActive = { eng, aid -> setActiveAccount(eng, aid) },
        onSetAutoRotate = { en -> setAutoRotate(en) },
        onOpenArchive = onOpenArchive,
        onOpenChannels = onOpenChannels,
        skillsActions = skills.asSheetActions(),
        diagnosticsActions = diagnostics.asSheetActions(),
        syncVaultActions = syncVault.asSheetActions(),
        customEnginesActions = customEngines.asSheetActions()
    )
}
