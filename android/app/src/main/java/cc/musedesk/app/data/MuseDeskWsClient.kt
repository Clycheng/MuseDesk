package cc.musedesk.app.data

import android.os.Handler
import android.os.Looper
import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.core.OutgoingImageAttachment
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WsConnState
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicLong

/**
 * Direct OkHttp WebSocket relay client speaking MuseDesk `paged_history_v1` protocol.
 * Strictly halts auto-reconnect on close code 4003 (`membership_revoked`).
 */
class MuseDeskWsClient(
    private val okHttpClient: OkHttpClient,
    private val onEnvelope: (JSONObject) -> Unit,
    private val onStateChanged: (WsConnState, String?) -> Unit
) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val connectionGen = AtomicLong(0L)
    private val msgSeq = AtomicLong(0L)

    @Volatile
    private var activeSocket: WebSocket? = null
    @Volatile
    private var currentServerUrl: String = ""
    @Volatile
    private var currentHostId: String = ""
    @Volatile
    private var currentToken: String = ""
    @Volatile
    private var currentMembershipId: String = ""
    @Volatile
    private var hasConnectedOnce: Boolean = false

    private var reconnectRunnable: Runnable? = null

    fun connect(serverUrl: String, hostId: String, token: String, membershipId: String = "") {
        disconnect(emitIdle = false)
        if (hostId.isBlank()) return
        currentServerUrl = serverUrl
        currentHostId = hostId
        currentToken = token
        currentMembershipId = membershipId
        hasConnectedOnce = false
        openSocket(connectionGen.incrementAndGet())
    }

    fun reconnectIfNeeded() {
        val host = currentHostId
        if (host.isBlank()) return
        if (activeSocket != null) return
        openSocket(connectionGen.incrementAndGet())
    }

    fun disconnect(emitIdle: Boolean = true) {
        connectionGen.incrementAndGet()
        cancelReconnect()
        currentHostId = ""
        currentMembershipId = ""
        val sock = activeSocket
        activeSocket = null
        runCatching { sock?.close(1000, "client_disconnect") }
        if (emitIdle) {
            onStateChanged(WsConnState.IDLE, null)
        }
    }

    fun send(type: String, threadId: String = "", agentId: String = "", body: JSONObject = JSONObject()): Boolean {
        val sock = activeSocket ?: return false
        val host = currentHostId
        if (host.isBlank()) return false
        val now = System.currentTimeMillis()
        val env = JSONObject()
            .put("v", 1)
            .put("id", "m_${now}_${msgSeq.incrementAndGet()}")
            .put("type", type)
            .put("hostId", host)
            .put("threadId", threadId)
            .put("agentId", agentId)
            .put("ts", now)
            .put("body", body)
        return sock.send(env.toString())
    }

    fun sendThreadMessage(
        threadId: String,
        text: String,
        clientMsgId: String,
        voiceOrigin: Boolean,
        attachments: List<OutgoingImageAttachment> = emptyList()
    ): Boolean {
        val body = JSONObject()
            .put("threadId", threadId)
            .put("text", text)
            .put("clientMsgId", clientMsgId)
        if (voiceOrigin) {
            body.put("voiceOrigin", true)
        }
        if (attachments.isNotEmpty()) {
            val arr = JSONArray()
            for (att in attachments) {
                arr.put(
                    JSONObject()
                        .put("name", att.name)
                        .put("mimeType", att.mimeType)
                        .put("dataBase64", att.dataBase64)
                )
            }
            body.put("attachments", arr)
        }
        return send("thread.send", threadId, "", body)
    }

    private fun openSocket(gen: Long) {
        cancelReconnect()
        val host = currentHostId
        val wsUrl = ServerUrlValidator.toClientWsUrl(
            serverUrl = currentServerUrl,
            hostId = host,
            token = currentToken,
            membershipId = currentMembershipId
        )
        if (wsUrl == null) {
            onStateChanged(WsConnState.DISCONNECTED, "服务器地址不合法")
            return
        }
        onStateChanged(if (hasConnectedOnce) WsConnState.RECONNECTING else WsConnState.CONNECTING, null)
        val reqBuilder = Request.Builder().url(wsUrl)
        if (currentToken.isNotBlank()) {
            reqBuilder.header("Authorization", "Bearer ${currentToken.trim()}")
        }
        val socket = okHttpClient.newWebSocket(reqBuilder.build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (connectionGen.get() != gen) {
                    webSocket.close(1000, "superseded")
                    return
                }
                activeSocket = webSocket
                hasConnectedOnce = true
                onStateChanged(WsConnState.CONNECTED, null)
                val caps = JSONArray().put("paged_history_v1")
                send("host.sync", "", "", JSONObject().put("capabilities", caps))
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (connectionGen.get() != gen) return
                val env = runCatching { JSONObject(text) }.getOrNull() ?: return
                onEnvelope(env)
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, reason)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (connectionGen.get() != gen) return
                activeSocket = null
                if (ProtocolParser.isMembershipRevokedClose(code, reason)) {
                    currentHostId = ""
                    currentMembershipId = ""
                    cancelReconnect()
                    onStateChanged(WsConnState.REVOKED, "你已被移出该共享主机协作")
                    return
                }
                scheduleReconnect(gen)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (connectionGen.get() != gen) return
                activeSocket = null
                val httpCode = response?.code ?: 0
                if (httpCode == 401 || httpCode == 403) {
                    cancelReconnect()
                    onStateChanged(WsConnState.DISCONNECTED, if (httpCode == 401) "登录已过期，请重新登录" else "暂无该主机访问权限")
                    return
                }
                scheduleReconnect(gen)
            }
        })
        activeSocket = socket
    }

    @Synchronized
    private fun scheduleReconnect(gen: Long) {
        if (currentHostId.isBlank()) return
        cancelReconnect()
        onStateChanged(WsConnState.RECONNECTING, null)
        val task = Runnable {
            if (connectionGen.get() == gen && currentHostId.isNotBlank()) {
                openSocket(gen)
            }
        }
        reconnectRunnable = task
        mainHandler.postDelayed(task, RECONNECT_DELAY_MS)
    }

    @Synchronized
    private fun cancelReconnect() {
        reconnectRunnable?.let { mainHandler.removeCallbacks(it) }
        reconnectRunnable = null
    }

    companion object {
        private const val RECONNECT_DELAY_MS = 3_000L
    }
}
