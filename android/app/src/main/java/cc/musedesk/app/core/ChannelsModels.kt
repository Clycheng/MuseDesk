package cc.musedesk.app.core

import org.json.JSONObject
import java.net.URI

enum class WeixinQrPhase {
    IDLE,
    LOADING,
    WAIT,
    SCANED,
    RECOVERABLE_ERROR,
    CONFIRMED,
    EXPIRED,
    ERROR
}

data class WeixinQrState(
    val phase: WeixinQrPhase = WeixinQrPhase.IDLE,
    val qrcode: String = "",
    val authUrl: String = "",
    val baseUrl: String = "",
    val message: String = "",
    val sessionSeq: Int = 0,
    val qrSeq: Int = 0,
    val pollSeq: Int = 0
)

fun isSafeWeixinAuthUrl(raw: String): Boolean {
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() || it.code < 0x20 }) return false
    return try {
        val uri = URI(trimmed)
        uri.scheme.equals("https", ignoreCase = true) &&
            !uri.host.isNullOrBlank() &&
            uri.userInfo.isNullOrEmpty()
    } catch (_: Exception) {
        false
    }
}

data class ChannelStatusItem(
    val kind: String,
    val enabled: Boolean = false,
    val configured: Boolean = false,
    val state: String = "",
    val accountLabel: String = "",
    val detail: String = "",
    val lastError: String = ""
)

data class FeishuConfigView(
    val enabled: Boolean = false,
    val appId: String = "",
    val hasAppSecret: Boolean = false,
    val domain: String = "feishu"
)

data class WeixinConfigView(
    val enabled: Boolean = false,
    val loggedIn: Boolean = false,
    val botId: String = "",
    val userId: String = "",
    val baseUrl: String = ""
)

data class ChannelsControlState(
    val loaded: Boolean = false,
    val loading: Boolean = false,
    val saving: Boolean = false,
    val statusSeq: Int = 0,
    val saveSeq: Int = 0,
    val defaultThreadId: String = "",
    val channels: List<ChannelStatusItem> = emptyList(),
    val feishu: FeishuConfigView = FeishuConfigView(),
    val weixin: WeixinConfigView = WeixinConfigView(),
    val error: String = "",
    val feishuError: String = "",
    val feishuSavedNonce: Int = 0,
    val wxQr: WeixinQrState = WeixinQrState()
) {
    fun statusOf(kind: String): ChannelStatusItem? = channels.firstOrNull { it.kind.equals(kind, ignoreCase = true) }
}

data class ChannelsSnapshotPayload(
    val ok: Boolean,
    val defaultThreadId: String,
    val channels: List<ChannelStatusItem>,
    val feishu: FeishuConfigView,
    val weixin: WeixinConfigView,
    val error: String
)

fun parseChannelsSnapshot(body: JSONObject): ChannelsSnapshotPayload {
    val arr = body.optJSONArray("channels")
    val list = buildList {
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val kind = o.optString("kind", "").trim().lowercase()
                if (kind.isEmpty()) continue
                add(
                    ChannelStatusItem(
                        kind = kind,
                        enabled = o.optBoolean("enabled", false),
                        configured = o.optBoolean("configured", false),
                        state = o.optString("state", "").trim().lowercase(),
                        accountLabel = o.optString("accountLabel", "").trim(),
                        detail = o.optString("detail", "").trim(),
                        lastError = o.optString("lastError", "").trim()
                    )
                )
            }
        }
    }
    val f = body.optJSONObject("feishu")
    val feishu = FeishuConfigView(
        enabled = f?.optBoolean("enabled", false) ?: false,
        appId = f?.optString("appId", "").orEmpty().trim(),
        hasAppSecret = f?.optBoolean("hasAppSecret", false) ?: false,
        domain = f?.optString("domain", "feishu").orEmpty().trim().lowercase().ifEmpty { "feishu" }
    )
    val w = body.optJSONObject("weixin")
    val weixin = WeixinConfigView(
        enabled = w?.optBoolean("enabled", false) ?: false,
        loggedIn = w?.optBoolean("loggedIn", false) ?: false,
        botId = w?.optString("botId", "").orEmpty().trim(),
        userId = w?.optString("userId", "").orEmpty().trim(),
        baseUrl = w?.optString("baseUrl", "").orEmpty().trim()
    )
    return ChannelsSnapshotPayload(
        ok = body.optBoolean("ok", true),
        defaultThreadId = body.optString("defaultThreadId", "").trim(),
        channels = list,
        feishu = feishu,
        weixin = weixin,
        error = body.optString("error", "").trim()
    )
}

fun formatChannelStateLabel(item: ChannelStatusItem?, loggedInOrConfigured: Boolean): String {
    if (item == null) return if (loggedInOrConfigured) "已配置" else "未配置"
    return when (item.state) {
        "connected", "online", "running" -> "已连接"
        "connecting", "starting" -> "连接中"
        "error", "failed" -> "异常"
        "paused", "stopped", "disabled" -> if (loggedInOrConfigured) "已暂停" else "未启用"
        else -> if (!item.enabled) (if (loggedInOrConfigured) "已暂停" else "未启用") else if (loggedInOrConfigured) "已就绪" else "未绑定"
    }
}

fun formatChannelsEntryTrailing(state: ChannelsControlState): String {
    if (!state.loaded) return "配置 ›"
    val online = state.channels.count { it.enabled && (it.state == "connected" || it.state == "online" || it.state == "running") }
    return if (online > 0) "$online 路在线 ›" else "管理 ›"
}
