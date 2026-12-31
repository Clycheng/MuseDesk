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
 * Owner-only coordinator for `accounts.*` (`list`, `probe`, `setActive`, `setAutoRotate`, `add`, `rename`, `delete`)
 * and global `quota.refresh` (`US-03A21` + `US-03A38`).
 */
class AccountPoolActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var probeTimeoutJob: Job? = null
    private val mutations = AccountPoolMutationDelegate(scope, sendWs, uiState)
    val archive: ArchiveSessionsActions = ArchiveSessionsActions(scope, sendWs, uiState)
    val channels: ChannelsControlActions = ChannelsControlActions(scope, sendWs, uiState)
    val skills: SkillsActions = SkillsActions(scope, sendWs, uiState)
    val diagnostics: HostDiagnosticsActions = HostDiagnosticsActions(scope, sendWs, uiState)
    val syncVault: SyncVaultActions = SyncVaultActions(scope, sendWs, uiState)
    val customEngines: CustomEnginesActions = CustomEnginesActions(scope, sendWs, uiState)

    fun cancelAllJobs() {
        probeTimeoutJob?.cancel(); probeTimeoutJob = null
        mutations.cancelAll()
        archive.cancelAllJobs(); channels.cancelAllJobs(); skills.cancelAllJobs()
        diagnostics.cancelAllJobs(); syncVault.cancelAllJobs(); customEngines.cancelAllJobs()
    }

    fun onAccountsStateSettled() {
        probeTimeoutJob?.cancel(); probeTimeoutJob = null
        mutations.onAccountsStateSettled()
    }

    fun onActionResultSettled() = mutations.onActionResultSettled()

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

    fun setActiveAccount(engine: String, accountId: String): Boolean = mutations.setActiveAccount(engine, accountId)

    fun setAutoRotate(enabled: Boolean): Boolean = mutations.setAutoRotate(enabled)

    fun addAccount(engine: String, name: String): Boolean = mutations.addAccount(engine, name)

    fun renameAccount(accountId: String, name: String): Boolean = mutations.renameAccount(accountId, name)

    fun deleteAccount(accountId: String): Boolean = mutations.deleteAccount(accountId)

    fun refreshGlobalQuotas(): Boolean = mutations.refreshGlobalQuotas()

    fun dismissLoginCmd() {
        uiState.update { AccountPoolReducer.dismissLoginCmd(it) }
    }

    fun asSheetActions(onOpenArchive: () -> Unit = {}, onOpenChannels: () -> Unit = {}): AccountPoolSheetActions = AccountPoolSheetActions(
        onRefresh = { loadAccounts() },
        onProbe = { eng, aid -> probeAccounts(eng, aid) },
        onSetActive = { eng, aid -> setActiveAccount(eng, aid) },
        onSetAutoRotate = { en -> setAutoRotate(en) },
        onAddAccount = { eng, name -> addAccount(eng, name) },
        onRenameAccount = { aid, name -> renameAccount(aid, name) },
        onDeleteAccount = { aid -> deleteAccount(aid) },
        onRefreshGlobalQuotas = { refreshGlobalQuotas() },
        onDismissLoginCmd = { dismissLoginCmd() },
        onOpenArchive = onOpenArchive,
        onOpenChannels = onOpenChannels,
        skillsActions = skills.asSheetActions(),
        diagnosticsActions = diagnostics.asSheetActions(),
        syncVaultActions = syncVault.asSheetActions(),
        customEnginesActions = customEngines.asSheetActions()
    )
}
