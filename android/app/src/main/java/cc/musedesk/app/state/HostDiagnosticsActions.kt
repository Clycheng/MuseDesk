package cc.musedesk.app.state

import cc.musedesk.app.core.HostDiagnosticsSheetActions
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicLong

/**
 * Owner-only (`!state.isNonOwner`) coordinator for `host.diagnostics` (`US-03A29`)
 * with unique `requestId` correlation and `10s` timeout recovery.
 */
class HostDiagnosticsActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private val seq = AtomicLong(0L)
    private var timeoutJob: Job? = null

    fun cancelAllJobs() {
        timeoutJob?.cancel()
        timeoutJob = null
    }

    fun resetState() {
        timeoutJob?.cancel()
        timeoutJob = null
        uiState.update { it.copy(diagnosticsState = HostDiagnosticsReducer.clearAll()) }
    }

    fun runDiagnostics(): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.diagnosticsState.loading) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update {
                it.copy(
                    diagnosticsState = it.diagnosticsState.copy(
                        loading = false,
                        activeRequestId = "",
                        error = "主机未连接，无法执行宿主机诊断"
                    )
                )
            }
            return false
        }
        val reqId = "diag_${seq.incrementAndGet()}_${System.currentTimeMillis()}"
        if (!sendWs("host.diagnostics", "", "", HostDiagnosticsReducer.buildDiagnosticsRequestBody(reqId))) {
            uiState.update {
                it.copy(
                    diagnosticsState = it.diagnosticsState.copy(
                        loading = false,
                        activeRequestId = "",
                        error = "主机未连接，诊断请求未发出"
                    )
                )
            }
            return false
        }
        timeoutJob?.cancel()
        uiState.update {
            it.copy(
                diagnosticsState = it.diagnosticsState.copy(
                    loading = true,
                    activeRequestId = reqId,
                    error = ""
                )
            )
        }
        timeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { HostDiagnosticsReducer.applyTimeout(it, reqId) }
        }
        return true
    }

    fun closeSheet() {
        cancelAllJobs()
        uiState.update { it.copy(diagnosticsState = HostDiagnosticsReducer.clearPendingOnClose(it.diagnosticsState)) }
    }

    fun asSheetActions(): HostDiagnosticsSheetActions = HostDiagnosticsSheetActions(
        onRunDiagnostics = { runDiagnostics() },
        onCloseSheet = { closeSheet() }
    )
}
