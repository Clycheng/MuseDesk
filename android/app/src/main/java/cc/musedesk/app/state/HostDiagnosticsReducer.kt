package cc.musedesk.app.state

import cc.musedesk.app.core.HostDiagnosticsState
import cc.musedesk.app.core.parseHostDiagnosticsReport
import org.json.JSONObject

/**
 * Pure Owner-only (`!state.isNonOwner`) payload builders and reducers for
 * `host.diagnostics` / `host.diagnostics.result` (`US-03A29`).
 */
object HostDiagnosticsReducer {

    fun buildDiagnosticsRequestBody(requestId: String): JSONObject =
        JSONObject().put("requestId", requestId.trim())

    fun reduceDiagnosticsResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.diagnosticsState
        val expectedId = cur.activeRequestId.trim()
        val respId = body.optString("requestId", "").trim()
        if (expectedId.isEmpty() || respId != expectedId) {
            return EnvelopeReduction(state)
        }
        val ok = body.optBoolean("ok", false)
        if (!ok) {
            val err = body.optString("error", "").trim().ifBlank { "宿主机诊断失败，请稍后重试" }
            return EnvelopeReduction(
                state.copy(
                    diagnosticsState = cur.copy(
                        loading = false,
                        activeRequestId = "",
                        error = err
                    ),
                    toastMessage = err
                )
            )
        }
        val report = parseHostDiagnosticsReport(body.optJSONObject("report"))
        if (report == null) {
            val err = "宿主机诊断报告格式异常，请稍后重试"
            return EnvelopeReduction(
                state.copy(
                    diagnosticsState = cur.copy(
                        loading = false,
                        activeRequestId = "",
                        error = err
                    )
                )
            )
        }
        return EnvelopeReduction(
            state.copy(
                diagnosticsState = cur.copy(
                    loaded = true,
                    loading = false,
                    activeRequestId = "",
                    report = report,
                    error = ""
                )
            )
        )
    }

    fun applyTimeout(state: MuseDeskUiState, requestId: String): MuseDeskUiState {
        val cur = state.diagnosticsState
        if (!cur.loading || cur.activeRequestId != requestId) return state
        return state.copy(
            diagnosticsState = cur.copy(
                loading = false,
                activeRequestId = "",
                error = "宿主机诊断超时，请检查主机连接后重试"
            )
        )
    }

    fun clearOnDisconnect(state: MuseDeskUiState): HostDiagnosticsState {
        val cur = state.diagnosticsState
        if (state.isNonOwner) return HostDiagnosticsState()
        return if (cur.loading || cur.activeRequestId.isNotEmpty()) {
            cur.copy(loading = false, activeRequestId = "", error = "主机连接已断开，请重连后重试")
        } else {
            cur
        }
    }

    fun clearPendingOnClose(cur: HostDiagnosticsState): HostDiagnosticsState =
        cur.copy(loading = false, activeRequestId = "")

    fun clearAll(): HostDiagnosticsState = HostDiagnosticsState()
}
