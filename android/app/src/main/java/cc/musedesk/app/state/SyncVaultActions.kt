package cc.musedesk.app.state

import cc.musedesk.app.core.SyncVaultSheetActions
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only (`!state.isNonOwner`) coordinator for E2EE cloud sync vault
 * (`sync.status` / `sync.push` / `sync.pull` / `sync.setAuto` / `sync.deleteCloud`) with 15s timeout.
 */
class SyncVaultActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var timeoutJob: Job? = null

    fun cancelAllJobs() {
        timeoutJob?.cancel()
        timeoutJob = null
    }

    fun resetState() {
        cancelAllJobs()
        uiState.update { it.copy(syncVaultState = SyncVaultReducer.clearAll()) }
    }

    fun refreshStatus(): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.syncVaultState.isBusy) return false
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法查询云同步状态"); return false }
        if (!sendWs("sync.status", "", "", JSONObject())) { setError("主机未连接，状态查询未发出"); return false }
        uiState.update { it.copy(syncVaultState = it.syncVaultState.copy(loading = true, notice = "", error = "")) }
        armTimeout("查询云同步状态")
        return true
    }

    fun pushVault(passphrase: String, savePassphrase: Boolean): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.syncVaultState.isBusy) return false
        val cleanPass = passphrase.trim()
        if (cleanPass.isEmpty() && !st.syncVaultState.hasPassphrase) { setError("请先输入同步口令（用于本机 AES-256-GCM 加密）"); return false }
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法加密备份"); return false }
        if (!sendWs("sync.push", "", "", SyncVaultReducer.buildPushBody(cleanPass, savePassphrase))) { setError("主机未连接，加密备份请求未发出"); return false }
        uiState.update { it.copy(syncVaultState = it.syncVaultState.copy(busyAction = "push", notice = "", error = "")) }
        armTimeout("加密备份")
        return true
    }

    fun pullVault(passphrase: String, savePassphrase: Boolean): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.syncVaultState.isBusy) return false
        val cleanPass = passphrase.trim()
        if (cleanPass.isEmpty() && !st.syncVaultState.hasPassphrase) { setError("请输入同步口令以在宿主机本地解密恢复"); return false }
        if (st.wsState != WsConnState.CONNECTED) { setError("主机未连接，无法拉取恢复"); return false }
        if (!sendWs("sync.pull", "", "", SyncVaultReducer.buildPullBody(cleanPass, savePassphrase))) { setError("主机未连接，拉取恢复请求未发出"); return false }
        uiState.update { it.copy(syncVaultState = it.syncVaultState.copy(busyAction = "pull", notice = "", error = "")) }
        armTimeout("拉取恢复")
        return true
    }

    fun setAutoSync(autoSync: Boolean, passphrase: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.syncVaultState.isBusy) return false
        val cleanPass = passphrase.trim()
        if (autoSync && cleanPass.isEmpty() && !st.syncVaultState.hasPassphrase) {
            setError("开启自动加密同步前，请先输入一次同步口令")
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            setError("主机未连接，无法修改自动同步设置")
            return false
        }
        if (!sendWs("sync.setAuto", "", "", SyncVaultReducer.buildSetAutoBody(autoSync, cleanPass))) {
            setError("主机未连接，自动同步设置未发出")
            return false
        }
        uiState.update { it.copy(syncVaultState = it.syncVaultState.copy(busyAction = "auto", notice = "", error = "")) }
        armTimeout("更新自动同步")
        return true
    }

    fun deleteCloudVault(): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.syncVaultState.isBusy || !st.syncVaultState.cloud.exists) return false
        if (st.wsState != WsConnState.CONNECTED) {
            setError("主机未连接，无法删除云端密文")
            return false
        }
        if (!sendWs("sync.deleteCloud", "", "", JSONObject())) {
            setError("主机未连接，删除请求未发出")
            return false
        }
        uiState.update { it.copy(syncVaultState = it.syncVaultState.copy(busyAction = "delete", notice = "", error = "")) }
        armTimeout("删除云端密文")
        return true
    }

    fun closeSheet() {
        cancelAllJobs()
        uiState.update { it.copy(syncVaultState = SyncVaultReducer.clearPendingOnClose(it.syncVaultState)) }
    }

    private fun setError(msg: String) {
        uiState.update { it.copy(syncVaultState = it.syncVaultState.copy(loading = false, busyAction = "", notice = "", error = msg)) }
    }

    private fun armTimeout(label: String) {
        timeoutJob?.cancel()
        timeoutJob = scope.launch {
            delay(15_000L)
            uiState.update { SyncVaultReducer.applyTimeout(it, label) }
        }
    }

    fun asSheetActions(): SyncVaultSheetActions = SyncVaultSheetActions(
        onRefresh = { refreshStatus() },
        onPush = { p, save -> pushVault(p, save) },
        onPull = { p, save -> pullVault(p, save) },
        onSetAuto = { en, p -> setAutoSync(en, p) },
        onDeleteCloud = { deleteCloudVault() },
        onCloseSheet = { closeSheet() }
    )
}
