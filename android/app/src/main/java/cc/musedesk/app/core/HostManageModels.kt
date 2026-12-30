package cc.musedesk.app.core

import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.state.MuseDeskUiState
import org.json.JSONObject

enum class PairPlatform {
    MAC_LINUX,
    WINDOWS
}

data class PairCodeInfo(
    val code: String,
    val expiresAtMs: Long,
    val command: String,
    val windowsCommand: String
)

data class HostManageUiState(
    val pairLoading: Boolean = false,
    val pairError: String = "",
    val pair: PairCodeInfo? = null,
    val countdownText: String = "",
    val expired: Boolean = false,
    val pairedHostName: String = "",
    val unbindingHostId: String = ""
)

object HostManageHelpers {

    fun parsePairCodeResponse(raw: JSONObject?, serverUrl: String): PairCodeInfo? {
        if (raw == null) return null
        val code = raw.optString("code", "").trim()
        if (code.isEmpty()) return null
        val rawExp = raw.optLong("expiresAt", 0L)
        val expiresAtMs = when {
            rawExp <= 0L -> 0L
            rawExp < 10_000_000_000L -> rawExp * 1000L
            else -> rawExp
        }
        val origin = resolveOrigin(serverUrl)
        val unixCmd = raw.optString("command", "").trim()
            .ifEmpty { "curl -fsSL $origin/install.sh | sh -s -- --pair $code" }
        val winCmd = raw.optString("windowsCommand", "").trim()
            .ifEmpty { "& ([scriptblock]::Create((irm $origin/install.ps1))) -Pair $code" }
        return PairCodeInfo(
            code = code,
            expiresAtMs = expiresAtMs,
            command = unixCmd,
            windowsCommand = winCmd
        )
    }

    fun resolveInstallCommand(pair: PairCodeInfo, platform: PairPlatform, serverUrl: String): String {
        val origin = resolveOrigin(serverUrl)
        return when (platform) {
            PairPlatform.MAC_LINUX -> pair.command.trim()
                .ifEmpty { "curl -fsSL $origin/install.sh | sh -s -- --pair ${pair.code}" }
            PairPlatform.WINDOWS -> pair.windowsCommand.trim()
                .ifEmpty { "& ([scriptblock]::Create((irm $origin/install.ps1))) -Pair ${pair.code}" }
        }
    }

    fun formatPairCountdown(expiresAtMs: Long, nowMs: Long): Pair<String, Boolean> {
        if (expiresAtMs <= 0L) return "" to false
        val remainSec = ((expiresAtMs - nowMs) / 1000L).coerceAtLeast(0L)
        if (remainSec <= 0L) return "00:00" to true
        val mins = remainSec / 60L
        val secs = remainSec % 60L
        return String.format("%02d:%02d", mins, secs) to false
    }

    fun findNewlyPairedOwnerHost(beforeIds: Set<String>, latest: List<HostSummary>): HostSummary? =
        latest.firstOrNull { it.id !in beforeIds && !it.isNonOwner }

    fun pickNextHostAfterUnbind(remaining: List<HostSummary>): HostSummary? =
        remaining.firstOrNull { it.isOnline } ?: remaining.firstOrNull()

    fun clearActiveHostUiState(st: MuseDeskUiState, remaining: List<HostSummary>): MuseDeskUiState =
        st.copy(
            hosts = remaining,
            activeHostId = "",
            wsState = WsConnState.IDLE,
            wsNotice = "",
            accessRole = "owner",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE,
            tenantId = "",
            sharedScope = null,
            workspaces = emptyList(),
            selectedWorkspaceId = "all",
            agents = emptyList(),
            threads = emptyList(),
            approvals = emptyList(),
            openThreadId = null,
            loadingThreadIds = emptySet(),
            readWatermarks = emptyMap(),
            readTimestamps = emptyMap()
        )

    private fun resolveOrigin(serverUrl: String): String =
        ServerUrlValidator.toApiBaseUrl(serverUrl) ?: ServerUrlValidator.DEFAULT_SERVER_URL
}
