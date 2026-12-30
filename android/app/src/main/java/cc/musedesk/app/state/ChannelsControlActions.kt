package cc.musedesk.app.state

import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

data class ChannelsSheetActions(
    val onRefresh: () -> Unit,
    val onSetDefaultThread: (threadId: String) -> Unit,
    val onToggleWeixin: (enabled: Boolean, logout: Boolean) -> Unit,
    val onSaveFeishu: (enabled: Boolean, appId: String, appSecret: String, domain: String) -> Unit,
    val onCloseSheet: () -> Unit
)

/**
 * Owner-only (`!state.isNonOwner`) coordinator for `channels.status` / `channels.feishu.save` /
 * `channels.weixin.toggle` / `channels.setDefaultThread` (`US-03A27`).
 */
class ChannelsControlActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var statusTimeoutJob: Job? = null
    private var saveTimeoutJob: Job? = null

    fun cancelAllJobs() {
        statusTimeoutJob?.cancel(); statusTimeoutJob = null
        saveTimeoutJob?.cancel(); saveTimeoutJob = null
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

    fun closeSheet() {
        cancelAllJobs()
        uiState.update { it.copy(channelsState = it.channelsState.copy(loading = false, saving = false, error = "", feishuError = "")) }
    }

    fun asSheetActions(): ChannelsSheetActions = ChannelsSheetActions(
        onRefresh = { loadStatus() },
        onSetDefaultThread = { tid -> setDefaultThread(tid) },
        onToggleWeixin = { en, lo -> toggleWeixin(en, lo) },
        onSaveFeishu = { en, id, sec, dom -> saveFeishu(en, id, sec, dom) },
        onCloseSheet = { closeSheet() }
    )
}
