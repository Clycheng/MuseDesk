package cc.musedesk.app.state

import cc.musedesk.app.core.ChannelsControlState
import cc.musedesk.app.core.WeixinQrPhase
import cc.musedesk.app.core.WeixinQrState
import cc.musedesk.app.core.isSafeWeixinAuthUrl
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

    fun buildWeixinQrBody(baseUrl: String = ""): JSONObject = JSONObject().apply {
        val clean = baseUrl.trim()
        if (clean.isNotEmpty()) put("baseUrl", clean)
    }

    fun buildWeixinPollBody(baseUrl: String, qrcode: String): JSONObject =
        JSONObject().put("baseUrl", baseUrl.trim()).put("qrcode", qrcode.trim())

    fun reduceChannelsEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "channels.status.result", "channels.status.push" -> reduceStatusResult(state, body)
            "channels.feishu.result" -> reduceFeishuResult(state, body)
            "channels.weixin.qr.result" -> reduceWeixinQrResult(state, body)
            "channels.weixin.poll.result" -> reduceWeixinPollResult(state, body)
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

    fun reduceWeixinQrResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.channelsState
        val qr = cur.wxQr
        if (qr.sessionSeq <= 0 || qr.phase != WeixinQrPhase.LOADING) return EnvelopeReduction(state)
        if (!body.optBoolean("ok", true)) {
            val err = body.optString("error", "").trim().ifBlank { "获取微信授权链接失败" }
            val nextQr = qr.copy(phase = WeixinQrPhase.ERROR, message = err, qrSeq = qr.qrSeq + 1)
            return EnvelopeReduction(state.copy(channelsState = cur.copy(wxQr = nextQr), toastMessage = err))
        }
        val qrcode = body.optString("qrcode", "").trim()
        val rawUrl = body.optString("qrcodeImgUrl", "").trim()
        val baseUrl = body.optString("baseUrl", "").trim()
        if (qrcode.isEmpty()) {
            val err = "主机未返回有效微信二维码标识，请重试"
            return EnvelopeReduction(state.copy(channelsState = cur.copy(wxQr = qr.copy(phase = WeixinQrPhase.ERROR, message = err, qrSeq = qr.qrSeq + 1)), toastMessage = err))
        }
        val safeUrl = rawUrl.takeIf { isSafeWeixinAuthUrl(it) }.orEmpty()
        val msg = if (safeUrl.isNotEmpty()) "请点击下方按钮打开微信或复制链接完成确认" else "授权链接校验未通过，请重新获取或改用网页端扫码"
        val nextQr = qr.copy(
            phase = if (safeUrl.isNotEmpty()) WeixinQrPhase.WAIT else WeixinQrPhase.ERROR,
            qrcode = qrcode,
            authUrl = safeUrl,
            baseUrl = baseUrl,
            message = msg,
            qrSeq = qr.qrSeq + 1
        )
        return EnvelopeReduction(state.copy(channelsState = cur.copy(wxQr = nextQr)))
    }

    fun reduceWeixinPollResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.channelsState
        val qr = cur.wxQr
        val active = qr.phase == WeixinQrPhase.WAIT || qr.phase == WeixinQrPhase.SCANED || qr.phase == WeixinQrPhase.RECOVERABLE_ERROR
        if (!active || qr.qrcode.isBlank()) return EnvelopeReduction(state)
        val respQr = body.optString("qrcode", "").trim()
        if (respQr.isNotEmpty() && respQr != qr.qrcode) return EnvelopeReduction(state)
        val nextPollSeq = qr.pollSeq + 1
        val status = body.optString("status", "wait").trim().lowercase()
        if (!body.optBoolean("ok", true)) {
            val err = body.optString("error", "").trim().ifBlank { "轮询微信授权状态失败" }
            val terminal = status == "confirmed" || status == "expired"
            val nextQr = qr.copy(
                phase = if (terminal) WeixinQrPhase.ERROR else WeixinQrPhase.RECOVERABLE_ERROR,
                message = if (terminal) err else "轮询暂遇波动（$err），正在自动重试…",
                pollSeq = nextPollSeq
            )
            return EnvelopeReduction(state.copy(channelsState = cur.copy(wxQr = nextQr)))
        }
        return when (status) {
            "confirmed" -> {
                val parsed = parseChannelsSnapshot(body)
                val doneQr = qr.copy(phase = WeixinQrPhase.CONFIRMED, message = "微信直连绑定成功！现在可直接通过微信指挥本机 AI。", pollSeq = nextPollSeq)
                val nextChannels = if (body.has("channels") || body.has("weixin")) {
                    cur.copy(
                        loaded = true, loading = false, saving = false,
                        defaultThreadId = parsed.defaultThreadId, channels = parsed.channels,
                        feishu = parsed.feishu, weixin = parsed.weixin, error = "", wxQr = doneQr
                    )
                } else {
                    cur.copy(weixin = cur.weixin.copy(loggedIn = true, enabled = true), wxQr = doneQr)
                }
                EnvelopeReduction(state.copy(channelsState = nextChannels, toastMessage = "微信直连绑定成功"))
            }
            "expired" -> EnvelopeReduction(state.copy(channelsState = cur.copy(wxQr = qr.copy(phase = WeixinQrPhase.EXPIRED, message = "授权链接已过期，请点击重新获取。", pollSeq = nextPollSeq))))
            "scaned" -> EnvelopeReduction(state.copy(channelsState = cur.copy(wxQr = qr.copy(phase = WeixinQrPhase.SCANED, message = "已扫码，请在微信点击「确认登录」…", pollSeq = nextPollSeq))))
            else -> EnvelopeReduction(state.copy(channelsState = cur.copy(wxQr = qr.copy(phase = WeixinQrPhase.WAIT, message = "等待微信确认授权…", pollSeq = nextPollSeq))))
        }
    }

    fun clearOnDisconnect(state: MuseDeskUiState): ChannelsControlState {
        val cur = state.channelsState
        val hadPending = cur.loading || cur.saving
        val qrActive = cur.wxQr.phase == WeixinQrPhase.LOADING || cur.wxQr.phase == WeixinQrPhase.WAIT ||
            cur.wxQr.phase == WeixinQrPhase.SCANED || cur.wxQr.phase == WeixinQrPhase.RECOVERABLE_ERROR
        val nextWxQr = if (qrActive) cur.wxQr.copy(phase = WeixinQrPhase.ERROR, message = "主机连接已断开，请恢复在线后重新获取授权链接") else WeixinQrState()
        return cur.copy(
            loading = false,
            saving = false,
            error = if (cur.loading) "主机连接已断开，请重连后重试" else cur.error,
            feishuError = if (cur.saving && hadPending) "主机连接已断开，请重连后重试" else cur.feishuError,
            wxQr = nextWxQr
        )
    }

    fun clearAll(): ChannelsControlState = ChannelsControlState()
}
