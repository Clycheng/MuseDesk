package cc.musedesk.app.state

import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only WebSocket command coordinator for `US-03O6` Host Auto-Maintenance on Android.
 */
internal class HostMaintenanceActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var timeoutJob: Job? = null

    fun cancelJob() {
        timeoutJob?.cancel()
        timeoutJob = null
    }

    fun onSettled() = cancelJob()

    fun requestStatus() {
        sendOwnerCommand("maintenance.status", JSONObject(), "loading", 12_000L)
    }

    fun runDryRun(includeDevCaches: Boolean = false) {
        sendOwnerCommand(
            "maintenance.dry_run",
            JSONObject().put("includeDevCaches", includeDevCaches),
            "dry_running",
            20_000L
        )
    }

    fun runClean() {
        sendOwnerCommand("maintenance.run", JSONObject(), "cleaning", 25_000L)
    }

    fun updateAutoEnabled(autoEnabled: Boolean) {
        sendOwnerCommand(
            "maintenance.config.update",
            JSONObject().put("autoEnabled", autoEnabled),
            "updating",
            12_000L
        )
    }

    private fun sendOwnerCommand(cmd: String, body: JSONObject, pendingStatus: String, timeoutMs: Long) {
        val st = uiState.value
        if (st.isNonOwner || st.activeHost == null) return
        val curStatus = st.maintenanceState.status
        if (curStatus == "dry_running" || curStatus == "cleaning") return
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update {
                it.copy(
                    maintenanceState = it.maintenanceState.copy(
                        status = "error",
                        error = "主机当前离线，请在本机终端运行 musedesk-node maintenance dry-run --json"
                    )
                )
            }
            return
        }
        cancelJob()
        uiState.update {
            it.copy(maintenanceState = it.maintenanceState.copy(status = pendingStatus, error = ""))
        }
        val sent = sendWs(cmd, "", "", body)
        if (!sent) {
            uiState.update {
                it.copy(
                    maintenanceState = it.maintenanceState.copy(
                        status = "error",
                        error = "主机未连接，自维护请求未发出"
                    )
                )
            }
            return
        }
        timeoutJob = scope.launch {
            delay(timeoutMs)
            uiState.update { HostMaintenanceHelper.applyTimeout(it, pendingStatus) }
        }
    }
}
