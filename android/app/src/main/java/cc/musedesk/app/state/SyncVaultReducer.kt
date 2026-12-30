package cc.musedesk.app.state

import cc.musedesk.app.core.SyncVaultState
import cc.musedesk.app.core.formatSyncBytes
import cc.musedesk.app.core.parseCloudVaultMeta
import cc.musedesk.app.core.parseSyncImportReport
import cc.musedesk.app.core.parseVaultStats
import org.json.JSONObject

/**
 * Pure Owner-only (`!state.isNonOwner`) payload builders and reducers for
 * `sync.status` / `sync.push` / `sync.pull` / `sync.setAuto` / `sync.deleteCloud` (`US-03A30`).
 */
object SyncVaultReducer {

    fun buildPushBody(passphrase: String, savePassphrase: Boolean): JSONObject =
        JSONObject().put("passphrase", passphrase.trim()).put("savePassphrase", savePassphrase)

    fun buildPullBody(passphrase: String, savePassphrase: Boolean): JSONObject =
        JSONObject().put("passphrase", passphrase.trim()).put("savePassphrase", savePassphrase)

    fun buildSetAutoBody(autoSync: Boolean, passphrase: String): JSONObject =
        JSONObject().put("autoSync", autoSync).put("passphrase", passphrase.trim())

    fun reduceSyncEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "sync.status.result" -> reduceStatusResult(state, body)
            "sync.push.result" -> reducePushResult(state, body)
            "sync.pull.result" -> reducePullResult(state, body)
            "sync.setAuto.result" -> reduceSetAutoResult(state, body)
            "sync.deleteCloud.result" -> reduceDeleteCloudResult(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    /**
     * Preserves existing `notice`/`error` because the Node daemon immediately emits a
     * follow-up `sync.status.result` right after every push/pull/setAuto/deleteCloud result.
     */
    fun reduceStatusResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.syncVaultState
        return EnvelopeReduction(
            state.copy(
                syncVaultState = cur.copy(
                    loaded = true,
                    loading = false,
                    hostName = body.optString("hostName", cur.hostName).trim(),
                    hasPassphrase = body.optBoolean("hasPassphrase", false),
                    autoSync = body.optBoolean("autoSync", false),
                    lastPushAt = body.optLong("lastPushAt", 0L).coerceAtLeast(0L),
                    lastPullAt = body.optLong("lastPullAt", 0L).coerceAtLeast(0L),
                    inSync = body.optBoolean("inSync", false),
                    local = parseVaultStats(body.optJSONObject("local")),
                    cloud = parseCloudVaultMeta(body.optJSONObject("cloud"))
                )
            )
        )
    }

    fun reducePushResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.syncVaultState
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "加密备份失败，请检查同步口令或网络" }
            return EnvelopeReduction(state.copy(syncVaultState = cur.copy(busyAction = "", notice = "", error = err), toastMessage = err))
        }
        val sizeBytes = body.optLong("sizeBytes", 0L).coerceAtLeast(0L)
        val msg = "已加密备份到云端（${formatSyncBytes(sizeBytes)} AES-256-GCM 密文）"
        return EnvelopeReduction(state.copy(
            syncVaultState = cur.copy(busyAction = "", notice = msg, error = "", passphraseClearNonce = cur.passphraseClearNonce + 1),
            toastMessage = msg
        ))
    }

    fun reducePullResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.syncVaultState
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "拉取解密失败，请核对同步口令" }
            return EnvelopeReduction(state.copy(syncVaultState = cur.copy(busyAction = "", notice = "", error = err), toastMessage = err))
        }
        val rep = parseSyncImportReport(body.optJSONObject("report"))
        val src = body.optString("sourceHost", "").trim().ifBlank { "云端" }
        val remap = if (rep.workspacesRemapped > 0) "（重映射 ${rep.workspacesRemapped} 路径）" else ""
        val msg = "已从 $src 恢复：${rep.agentsMerged} 员工 · ${rep.threadsMerged} 会话 · +${rep.messagesAdded} 消息 · ${rep.docsMerged} 文档 · ${rep.memoryItemsMerged} 记忆$remap"
        return EnvelopeReduction(state.copy(
            syncVaultState = cur.copy(busyAction = "", notice = msg, error = "", passphraseClearNonce = cur.passphraseClearNonce + 1),
            toastMessage = "云端解密恢复完成"
        ))
    }

    fun reduceSetAutoResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.syncVaultState
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "更新自动同步设置失败" }
            return EnvelopeReduction(state.copy(syncVaultState = cur.copy(busyAction = "", notice = "", error = err), toastMessage = err))
        }
        val enabled = body.optBoolean("autoSync", cur.autoSync)
        val msg = if (enabled) "已开启自动加密云同步" else "已关闭自动加密云同步"
        return EnvelopeReduction(
            state.copy(
                syncVaultState = cur.copy(
                    busyAction = "",
                    autoSync = enabled,
                    notice = msg,
                    error = "",
                    passphraseClearNonce = if (enabled) cur.passphraseClearNonce + 1 else cur.passphraseClearNonce
                ),
                toastMessage = msg
            )
        )
    }

    fun reduceDeleteCloudResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.syncVaultState
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "删除云端密文失败，请稍后重试" }
            return EnvelopeReduction(state.copy(syncVaultState = cur.copy(busyAction = "", notice = "", error = err), toastMessage = err))
        }
        val msg = "云端加密密文已彻底删除（本机数据不受影响）"
        return EnvelopeReduction(state.copy(syncVaultState = cur.copy(busyAction = "", notice = msg, error = ""), toastMessage = msg))
    }

    fun applyTimeout(state: MuseDeskUiState, actionLabel: String): MuseDeskUiState {
        val cur = state.syncVaultState
        if (!cur.isBusy) return state
        val msg = "${actionLabel}超时（15s），请检查主机与网络后重试"
        return state.copy(syncVaultState = cur.copy(loading = false, busyAction = "", notice = "", error = msg))
    }

    fun clearOnDisconnect(state: MuseDeskUiState): SyncVaultState {
        if (state.isNonOwner) return SyncVaultState()
        val cur = state.syncVaultState
        return if (cur.isBusy) {
            cur.copy(loading = false, busyAction = "", error = "主机连接已断开，请重连后重试", passphraseClearNonce = cur.passphraseClearNonce + 1)
        } else {
            cur.copy(passphraseClearNonce = cur.passphraseClearNonce + 1)
        }
    }

    fun clearPendingOnClose(cur: SyncVaultState): SyncVaultState =
        cur.copy(loading = false, busyAction = "", notice = "", error = "", passphraseClearNonce = cur.passphraseClearNonce + 1)

    fun clearAll(): SyncVaultState = SyncVaultState()
}
