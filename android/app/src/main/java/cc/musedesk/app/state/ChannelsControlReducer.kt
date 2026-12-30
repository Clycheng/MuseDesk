package cc.musedesk.app.state

import cc.musedesk.app.core.ChannelsControlState
import cc.musedesk.app.core.parseChannelsSnapshot
import org.json.JSONObject

/**
 * Pure Owner-only (`!state.isNonOwner`) payload builders and reducers for
 * `channels.status` / `channels.feishu.save` / `channels.weixin.toggle` / `channels.setDefaultThread` (`US-03A27`).
 */
object ChannelsControlReducer {

    fun buildFeishuSaveBody(enabled: Boolean, appId: String, appSecret: String, domain: String): JSONObject =
        JSONObject()
            .put("enabled", enabled)
            .put("appId", appId.trim())
            .put("appSecret", appSecret.trim())
            .put("domain", if (domain.trim().lowercase() == "lark") "lark" else "feishu")

    fun buildWeixinToggleBody(enabled: Boolean, logout: Boolean): JSONObject =
        JSONObject()
            .put("enabled", if (logout) false else enabled)
            .put("logout", logout)

    fun buildSetDefaultThreadBody(threadId: String): JSONObject =
        JSONObject().put("threadId", threadId.trim())

    fun reduceChannelsEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "channels.status.result", "channels.status.push" -> reduceStatusResult(state, body)
            "channels.feishu.result" -> reduceFeishuResult(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    fun reduceStatusResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val parsed = parseChannelsSnapshot(body)
        val cur = state.channelsState
        if (!parsed.ok) {
            val msg = parsed.error.ifBlank { "获取 IM 通道状态失败" }
            return EnvelopeReduction(state.copy(channelsState = cur.copy(loading = false, saving = false, error = msg), toastMessage = msg))
        }
        return EnvelopeReduction(
            state.copy(
                channelsState = cur.copy(
                    loaded = true,
                    loading = false,
                    saving = false,
                    defaultThreadId = parsed.defaultThreadId,
                    channels = parsed.channels,
                    feishu = parsed.feishu,
                    weixin = parsed.weixin,
                    error = ""
                )
            )
        )
    }

    fun reduceFeishuResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val parsed = parseChannelsSnapshot(body)
        val cur = state.channelsState
        if (!parsed.ok) {
            val msg = parsed.error.ifBlank { "保存飞书通道配置失败" }
            return EnvelopeReduction(state.copy(channelsState = cur.copy(saving = false, feishuError = msg), toastMessage = msg))
        }
        return EnvelopeReduction(
            state.copy(
                channelsState = cur.copy(
                    loaded = true,
                    loading = false,
                    saving = false,
                    defaultThreadId = parsed.defaultThreadId,
                    channels = parsed.channels,
                    feishu = parsed.feishu,
                    weixin = parsed.weixin,
                    error = "",
                    feishuError = "",
                    feishuSavedNonce = cur.feishuSavedNonce + 1
                ),
                toastMessage = "飞书通道配置已保存"
            )
        )
    }

    fun applyStatusTimeout(state: MuseDeskUiState, expectedSeq: Int): MuseDeskUiState {
        val cur = state.channelsState
        if (cur.statusSeq != expectedSeq || !cur.loading) return state
        return state.copy(channelsState = cur.copy(loading = false, error = "获取通道状态超时，请检查主机连接后重试"))
    }

    fun applySaveTimeout(state: MuseDeskUiState, expectedSeq: Int, isFeishu: Boolean = false): MuseDeskUiState {
        val cur = state.channelsState
        if (cur.saveSeq != expectedSeq || !cur.saving) return state
        val msg = if (isFeishu) "保存飞书配置超时，请检查主机连接后重试" else "通道操作超时，请检查主机连接后重试"
        val next = if (isFeishu) cur.copy(saving = false, feishuError = msg) else cur.copy(saving = false, error = msg)
        return state.copy(channelsState = next, toastMessage = msg)
    }

    fun clearOnDisconnect(state: MuseDeskUiState): ChannelsControlState {
        val cur = state.channelsState
        val hadPending = cur.loading || cur.saving
        return cur.copy(
            loading = false,
            saving = false,
            error = if (cur.loading) "主机连接已断开，请重连后重试" else cur.error,
            feishuError = if (cur.saving && hadPending) "主机连接已断开，请重连后重试" else cur.feishuError
        )
    }

    fun clearAll(): ChannelsControlState = ChannelsControlState()
}
