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
 * Owner-only WebSocket coordinator for `US-03A13` remote `node.upgrade` on Android.
 */
internal class NodeUpgradeActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var responseTimeoutJob: Job? = null
    private var restartTimeoutJob: Job? = null

    fun cancelJobs() {
        responseTimeoutJob?.cancel(); responseTimeoutJob = null
        restartTimeoutJob?.cancel(); restartTimeoutJob = null
    }

    fun cancelResponseTimeoutOnly() {
        responseTimeoutJob?.cancel()
        responseTimeoutJob = null
    }

    fun onProgressReceived(phase: String) {
        cancelResponseTimeoutOnly()
        if (phase == "restarting") {
            restartTimeoutJob?.cancel()
            restartTimeoutJob = scope.launch {
                delay(90_000L)
                uiState.update { NodeUpgradeHelper.applyRestartTimeout(it) }
            }
        } else if (phase == "completed" || phase == "error" || phase == "busy") {
            restartTimeoutJob?.cancel()
            restartTimeoutJob = null
        }
    }

    /** Completes restarting state once host reconnects and delivers fresh `host.state`. */
    fun completeAfterReconnectIfRestarting(): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.nodeUpgradeState.phase != "restarting") return false
        cancelJobs()
        val tgt = st.nodeUpgradeState.targetVersion.ifBlank { st.latestVersion }
        uiState.update {
            it.copy(
                nodeUpgradeState = it.nodeUpgradeState.copy(
                    phase = "completed",
                    percent = 100,
                    currentVersion = tgt.ifBlank { it.activeHost?.nodeVersion.orEmpty() },
                    message = "宿主机已重启重连并升级至最新版本"
                ),
                toastMessage = "宿主机节点已升级完成"
            )
        }
        return true
    }

    fun triggerUpgrade() {
        val st = uiState.value
        val host = st.activeHost
        if (st.isNonOwner || host == null) return
        if (st.nodeUpgradeState.isInProgress) return
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update {
                it.copy(
                    nodeUpgradeState = NodeUpgradeUiState(
                        phase = "error",
                        currentVersion = host.nodeVersion,
                        targetVersion = st.latestVersion,
                        code = "offline",
                        message = "宿主机当前离线，请在本机终端运行 musedesk-node upgrade。"
                    )
                )
            }
            return
        }
        cancelJobs()
        uiState.update {
            it.copy(
                nodeUpgradeState = NodeUpgradeUiState(
                    phase = "checking",
                    percent = 5,
                    currentVersion = host.nodeVersion,
                    targetVersion = st.latestVersion,
                    message = "已向宿主机发送安全热升级指令，等待节点响应…"
                )
            )
        }
        val sent = sendWs("node.upgrade", "", "", JSONObject())
        if (!sent) {
            uiState.update {
                it.copy(
                    nodeUpgradeState = it.nodeUpgradeState.copy(
                        phase = "error",
                        code = "send_failed",
                        message = "主机未连接，升级指令未发出。"
                    )
                )
            }
            return
        }
        responseTimeoutJob = scope.launch {
            delay(15_000L)
            uiState.update { NodeUpgradeHelper.applyNoResponseTimeout(it) }
        }
    }

    fun reset() {
        if (uiState.value.nodeUpgradeState.isInProgress) return
        cancelJobs()
        uiState.update { it.copy(nodeUpgradeState = NodeUpgradeUiState()) }
    }
}
