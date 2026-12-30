package cc.musedesk.app.state

import cc.musedesk.app.core.WeixinQrPhase
import cc.musedesk.app.core.WeixinQrState
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

data class ChannelsSheetActions(
    val onRefresh: () -> Unit,
    val onSetDefaultThread: (threadId: String) -> Unit,
    val onToggleWeixin: (enabled: Boolean, logout: Boolean) -> Unit,
    val onSaveFeishu: (enabled: Boolean, appId: String, appSecret: String, domain: String) -> Unit,
    val onCloseSheet: () -> Unit,
    val onStartWeixinAuth: () -> Unit = {},
    val onCancelWeixinAuth: () -> Unit = {}
)

/**
 * Owner-only (`!state.isNonOwner`) coordinator for `channels.status` / `channels.feishu.save` /
 * `channels.weixin.toggle` / `channels.setDefaultThread` (`US-03A27`) and single-flight
 * `channels.weixin.qr` / `channels.weixin.poll` (`US-03A34`).
 */
class ChannelsControlActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>,
    private val qrTimeoutMs: Long = 20_000L,
    private val pollTimeoutMs: Long = 45_000L,
    private val nextPollDelayMs: Long = 350L,
    private val errorRetryDelayMs: Long = 3_000L
) {
    private var statusTimeoutJob: Job? = null
    private var saveTimeoutJob: Job? = null
    private var wxQrJob: Job? = null

    fun cancelAllJobs() {
        statusTimeoutJob?.cancel(); statusTimeoutJob = null
        saveTimeoutJob?.cancel(); saveTimeoutJob = null
        wxQrJob?.cancel(); wxQrJob = null
    }

    fun loadStatus(): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(channelsState = it.channelsState.copy(loading = false, error = "主机未连接，无法获取通道状态")) }
            return false
        }
        if (!sendWs("channels.status", "", "", JSONObject())) {
            uiState.update { it.copy(channelsState = it.channelsState.copy(loading = false, error = "主机未连接，请求未发出")) }
            return false
        }
        val nextSeq = st.channelsState.statusSeq + 1
        statusTimeoutJob?.cancel()
        uiState.update { it.copy(channelsState = it.channelsState.copy(loading = true, statusSeq = nextSeq, error = "")) }
        statusTimeoutJob = scope.launch { delay(10_000L); uiState.update { ChannelsControlReducer.applyStatusTimeout(it, nextSeq) } }
        return true
    }

    fun setDefaultThread(threadId: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.channelsState.saving) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法修改默认接收对话") }
            return false
        }
        if (!sendWs("channels.setDefaultThread", "", "", ChannelsControlReducer.buildSetDefaultThreadBody(threadId))) {
            uiState.update { it.copy(toastMessage = "主机未连接，设置未发出") }
            return false
        }
        val nextSeq = st.channelsState.saveSeq + 1
        saveTimeoutJob?.cancel()
        uiState.update { it.copy(channelsState = it.channelsState.copy(saving = true, saveSeq = nextSeq, error = "")) }
        saveTimeoutJob = scope.launch { delay(10_000L); uiState.update { ChannelsControlReducer.applySaveTimeout(it, nextSeq, isFeishu = false) } }
        return true
    }

    fun toggleWeixin(enabled: Boolean, logout: Boolean): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.channelsState.saving) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法操作微信通道") }
            return false
        }
        if (!sendWs("channels.weixin.toggle", "", "", ChannelsControlReducer.buildWeixinToggleBody(enabled, logout))) {
            uiState.update { it.copy(toastMessage = "主机未连接，请求未发出") }
            return false
        }
        val nextSeq = st.channelsState.saveSeq + 1
        saveTimeoutJob?.cancel()
        uiState.update { it.copy(channelsState = it.channelsState.copy(saving = true, saveSeq = nextSeq, error = "")) }
        saveTimeoutJob = scope.launch { delay(10_000L); uiState.update { ChannelsControlReducer.applySaveTimeout(it, nextSeq, isFeishu = false) } }
        return true
    }

    fun saveFeishu(enabled: Boolean, appId: String, appSecret: String, domain: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.channelsState.saving) return false
        val cleanId = appId.trim()
        val cleanSecret = appSecret.trim()
        if (enabled && cleanId.isEmpty()) {
            uiState.update { it.copy(channelsState = it.channelsState.copy(feishuError = "启用飞书前请填写 App ID")) }
            return false
        }
        if (enabled && !st.channelsState.feishu.hasAppSecret && cleanSecret.isEmpty()) {
            uiState.update { it.copy(channelsState = it.channelsState.copy(feishuError = "首次启用飞书请填写 App Secret")) }
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(channelsState = it.channelsState.copy(feishuError = "主机未连接，无法保存飞书配置")) }
            return false
        }
        if (!sendWs("channels.feishu.save", "", "", ChannelsControlReducer.buildFeishuSaveBody(enabled, cleanId, cleanSecret, domain))) {
            uiState.update { it.copy(channelsState = it.channelsState.copy(feishuError = "主机未连接，保存请求未发出")) }
            return false
        }
        val nextSeq = st.channelsState.saveSeq + 1
        saveTimeoutJob?.cancel()
        uiState.update { it.copy(channelsState = it.channelsState.copy(saving = true, saveSeq = nextSeq, feishuError = "")) }
        saveTimeoutJob = scope.launch { delay(10_000L); uiState.update { ChannelsControlReducer.applySaveTimeout(it, nextSeq, isFeishu = true) } }
        return true
    }

    fun startWeixinAuth(baseUrl: String = ""): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val nextSession = st.channelsState.wxQr.sessionSeq + 1
        wxQrJob?.cancel(); wxQrJob = null
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(channelsState = it.channelsState.copy(wxQr = WeixinQrState(phase = WeixinQrPhase.ERROR, message = "主机未连接，无法获取微信授权链接", sessionSeq = nextSession))) }
            return false
        }
        val effectiveBase = baseUrl.trim().ifEmpty { st.channelsState.weixin.baseUrl }
        uiState.update { it.copy(channelsState = it.channelsState.copy(wxQr = WeixinQrState(phase = WeixinQrPhase.LOADING, baseUrl = effectiveBase, message = "获取授权链接中…", sessionSeq = nextSession))) }
        if (!sendWs("channels.weixin.qr", "", "", ChannelsControlReducer.buildWeixinQrBody(effectiveBase))) {
            uiState.update { it.copy(channelsState = it.channelsState.copy(wxQr = WeixinQrState(phase = WeixinQrPhase.ERROR, message = "主机未连接，授权请求未发出", sessionSeq = nextSession))) }
            return false
        }
        wxQrJob = scope.launch { runWeixinAuthLoop(nextSession) }
        return true
    }

    fun cancelWeixinAuth() {
        wxQrJob?.cancel(); wxQrJob = null
        uiState.update { it.copy(channelsState = it.channelsState.copy(wxQr = WeixinQrState(sessionSeq = it.channelsState.wxQr.sessionSeq + 1))) }
    }

    private suspend fun runWeixinAuthLoop(expectedSession: Int) {
        val qrReady = withTimeoutOrNull(qrTimeoutMs) {
            uiState.first { cur ->
                val w = cur.channelsState.wxQr
                cur.isNonOwner || cur.wsState != WsConnState.CONNECTED || w.sessionSeq != expectedSession || w.qrSeq > 0 || w.phase != WeixinQrPhase.LOADING
            }
        }
        if (qrReady == null) {
            uiState.update { cur ->
                val w = cur.channelsState.wxQr
                if (w.sessionSeq == expectedSession && w.phase == WeixinQrPhase.LOADING) {
                    cur.copy(channelsState = cur.channelsState.copy(wxQr = w.copy(phase = WeixinQrPhase.ERROR, message = "获取微信授权链接超时，请重试")))
                } else cur
            }
            return
        }
        while (true) {
            val st = uiState.value
            val qr = st.channelsState.wxQr
            if (st.isNonOwner || st.wsState != WsConnState.CONNECTED || qr.sessionSeq != expectedSession) return
            if (qr.qrcode.isBlank() || (qr.phase != WeixinQrPhase.WAIT && qr.phase != WeixinQrPhase.SCANED && qr.phase != WeixinQrPhase.RECOVERABLE_ERROR)) return
            val beforePollSeq = qr.pollSeq
            if (!sendWs("channels.weixin.poll", "", "", ChannelsControlReducer.buildWeixinPollBody(qr.baseUrl, qr.qrcode))) {
                uiState.update { cur ->
                    val w = cur.channelsState.wxQr
                    if (w.sessionSeq == expectedSession) cur.copy(channelsState = cur.channelsState.copy(wxQr = w.copy(phase = WeixinQrPhase.ERROR, message = "主机连接已断开，请恢复在线后重新获取"))) else cur
                }
                return
            }
            val after = withTimeoutOrNull(pollTimeoutMs) {
                uiState.first { cur ->
                    val w = cur.channelsState.wxQr
                    cur.isNonOwner || cur.wsState != WsConnState.CONNECTED || w.sessionSeq != expectedSession || w.pollSeq > beforePollSeq ||
                        w.phase == WeixinQrPhase.IDLE || w.phase == WeixinQrPhase.CONFIRMED || w.phase == WeixinQrPhase.EXPIRED || w.phase == WeixinQrPhase.ERROR
                }
            }
            if (after == null) {
                uiState.update { cur ->
                    val w = cur.channelsState.wxQr
                    if (w.sessionSeq == expectedSession && w.pollSeq == beforePollSeq) {
                        cur.copy(channelsState = cur.channelsState.copy(wxQr = w.copy(phase = WeixinQrPhase.RECOVERABLE_ERROR, message = "轮询超时，正在自动重试…")))
                    } else cur
                }
                delay(errorRetryDelayMs)
                continue
            }
            val nextQr = after.channelsState.wxQr
            if (after.isNonOwner || after.wsState != WsConnState.CONNECTED || nextQr.sessionSeq != expectedSession) return
            when (nextQr.phase) {
                WeixinQrPhase.WAIT, WeixinQrPhase.SCANED -> delay(nextPollDelayMs)
                WeixinQrPhase.RECOVERABLE_ERROR -> delay(errorRetryDelayMs)
                else -> return
            }
        }
    }

    fun closeSheet() {
        cancelAllJobs()
        uiState.update { it.copy(channelsState = it.channelsState.copy(loading = false, saving = false, error = "", feishuError = "", wxQr = WeixinQrState(sessionSeq = it.channelsState.wxQr.sessionSeq + 1))) }
    }

    fun asSheetActions(): ChannelsSheetActions = ChannelsSheetActions(
        onRefresh = { loadStatus() },
        onSetDefaultThread = { tid -> setDefaultThread(tid) },
        onToggleWeixin = { en, lo -> toggleWeixin(en, lo) },
        onSaveFeishu = { en, id, sec, dom -> saveFeishu(en, id, sec, dom) },
        onCloseSheet = { closeSheet() },
        onStartWeixinAuth = { startWeixinAuth() },
        onCancelWeixinAuth = { cancelWeixinAuth() }
    )
}
