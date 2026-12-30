package cc.musedesk.app.state

import cc.musedesk.app.core.HostSummary
import org.json.JSONObject

data class NodeUpgradeUiState(
    val phase: String = "idle",
    val percent: Int = 0,
    val currentVersion: String = "",
    val targetVersion: String = "",
    val activeTurns: Int = 0,
    val code: String = "",
    val message: String = ""
) {
    val isInProgress: Boolean
        get() = phase == "checking" || phase == "downloading" || phase == "verifying" || phase == "restarting"
}

object NodeUpgradeHelper {

    const val OFFLINE_UPGRADE_CMD = "musedesk-node upgrade"

    private fun parseSemverParts(raw: String): Triple<Int, Int, Int>? {
        val clean = raw.trim().removePrefix("v").removePrefix("V").substringBefore("-").substringBefore("+")
        if (clean.isEmpty()) return null
        val parts = clean.split(".")
        if (parts.size < 2 || parts.size > 3) return null
        val major = parts[0].toIntOrNull() ?: return null
        val minor = parts[1].toIntOrNull() ?: return null
        val patch = if (parts.size == 3) (parts[2].toIntOrNull() ?: return null) else 0
        return Triple(major, minor, patch)
    }

    /** Returns < 0 if cur < latest, 0 if equal/unparseable, > 0 if cur > latest. */
    fun compareSemver(cur: String, latest: String): Int {
        val a = parseSemverParts(cur) ?: return 0
        val b = parseSemverParts(latest) ?: return 0
        if (a.first != b.first) return a.first.compareTo(b.first)
        if (a.second != b.second) return a.second.compareTo(b.second)
        return a.third.compareTo(b.third)
    }

    fun formatVersionTag(raw: String): String {
        val clean = raw.trim().removePrefix("v").removePrefix("V")
        return if (clean.isEmpty()) "" else "v$clean"
    }

    fun hasNewerNodeVersion(host: HostSummary?, latestVersion: String): Boolean {
        if (host == null || host.isNonOwner) return false
        val latest = latestVersion.trim()
        if (latest.isEmpty()) return false
        val cur = host.nodeVersion.trim()
        if (cur.isEmpty()) return false
        return compareSemver(cur, latest) < 0
    }

    fun formatEntryTrailing(host: HostSummary?, latestVersion: String, upgradeState: NodeUpgradeUiState): String = when {
        upgradeState.phase == "restarting" -> "重启重连中…"
        upgradeState.isInProgress -> "升级中 ${upgradeState.percent}%…"
        upgradeState.phase == "completed" -> "已升级 ›"
        hasNewerNodeVersion(host, latestVersion) -> "有新版 ${formatVersionTag(latestVersion)} ›"
        !host?.nodeVersion.isNullOrBlank() -> "${formatVersionTag(host?.nodeVersion.orEmpty())} ›"
        else -> "查看 ›"
    }

    fun reduceNodeUpgradeProgress(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val prev = state.nodeUpgradeState
        val stage = body.optString("stage", "").trim().lowercase()
        val pct = body.optInt("percent", prev.percent).coerceIn(0, 100)
        val curVer = body.optString("currentVersion", "").trim().ifBlank { prev.currentVersion.ifBlank { state.activeHost?.nodeVersion.orEmpty() } }
        val tgtVer = body.optString("targetVersion", "").trim().ifBlank { prev.targetVersion.ifBlank { state.latestVersion } }
        val code = body.optString("code", "").trim()
        val activeTurns = body.optInt("activeTurns", 0).coerceAtLeast(0)
        val rawMsg = body.optString("message", "").trim()

        val next = when (stage) {
            "downloading" -> NodeUpgradeUiState(
                phase = "downloading",
                percent = pct,
                currentVersion = curVer,
                targetVersion = tgtVer,
                message = rawMsg.ifBlank { "正在下载宿主机新版程序（$pct%）…" }
            )
            "verifying" -> NodeUpgradeUiState(
                phase = "verifying",
                percent = maxOf(pct, 85),
                currentVersion = curVer,
                targetVersion = tgtVer,
                message = rawMsg.ifBlank { "正在校验 SHA256 签名完整性…" }
            )
            "restarting" -> NodeUpgradeUiState(
                phase = "restarting",
                percent = 95,
                currentVersion = curVer,
                targetVersion = tgtVer,
                message = rawMsg.ifBlank { "新版已就绪，宿主机正在平滑重启并重连…" }
            )
            "completed" -> NodeUpgradeUiState(
                phase = "completed",
                percent = 100,
                currentVersion = tgtVer.ifBlank { curVer },
                targetVersion = tgtVer,
                message = rawMsg.ifBlank { "宿主机节点已安全升级完成" }
            )
            "failed" -> mapFailedEvent(curVer, tgtVer, code, activeTurns, rawMsg)
            else -> prev
        }
        val toast = if (next.phase == "completed") "宿主机节点升级完成" else state.toastMessage
        return EnvelopeReduction(state.copy(nodeUpgradeState = next, toastMessage = toast))
    }

    private fun mapFailedEvent(
        curVer: String,
        tgtVer: String,
        code: String,
        activeTurns: Int,
        rawMsg: String
    ): NodeUpgradeUiState = when (code) {
        "busy_active_turns" -> NodeUpgradeUiState(
            phase = "busy",
            currentVersion = curVer,
            targetVersion = tgtVer,
            activeTurns = activeTurns,
            code = code,
            message = "当前有 ${activeTurns.coerceAtLeast(1)} 个进行中的 AI 对话，为防中断任务已暂停升级，请等待完成后重试。"
        )
        "upgrade_in_progress" -> NodeUpgradeUiState(
            phase = "downloading",
            percent = 15,
            currentVersion = curVer,
            targetVersion = tgtVer,
            code = code,
            message = "宿主机正在执行升级，请稍候…"
        )
        "cloud_sandbox_disabled" -> NodeUpgradeUiState(
            phase = "error",
            currentVersion = curVer,
            targetVersion = tgtVer,
            code = code,
            message = "云端托管沙盒节点由平台统一升级，无需手动操作。"
        )
        else -> NodeUpgradeUiState(
            phase = "error",
            currentVersion = curVer,
            targetVersion = tgtVer,
            code = code,
            message = rawMsg.ifBlank { "远程升级失败，可在宿主机终端运行 musedesk-node upgrade" }
        )
    }

    fun applyNoResponseTimeout(state: MuseDeskUiState): MuseDeskUiState {
        val cur = state.nodeUpgradeState
        if (cur.phase != "checking") return state
        return state.copy(
            nodeUpgradeState = cur.copy(
                phase = "error",
                code = "unsupported",
                message = "宿主机未响应远程升级（可能为旧版节点），请在本机终端运行 musedesk-node upgrade。"
            )
        )
    }

    fun applyRestartTimeout(state: MuseDeskUiState): MuseDeskUiState {
        val cur = state.nodeUpgradeState
        if (cur.phase != "restarting") return state
        return state.copy(
            nodeUpgradeState = cur.copy(
                phase = "error",
                code = "restart_timeout",
                message = "等待宿主机重启重连超时，请检查电脑网络或运行 musedesk-node upgrade。"
            )
        )
    }

    fun handleDisconnectPreservingRestart(state: MuseDeskUiState): NodeUpgradeUiState {
        val cur = state.nodeUpgradeState
        if (cur.phase == "restarting") return cur
        if (!cur.isInProgress) return cur
        return cur.copy(
            phase = "error",
            code = "disconnected",
            message = "升级过程中主机连接断开，请重连后重试或使用终端命令 musedesk-node upgrade。"
        )
    }
}
