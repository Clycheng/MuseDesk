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

data class TeamInvitePreview(
    val valid: Boolean,
    val status: String = "",
    val accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE,
    val hostId: String = "",
    val hostName: String = "",
    val ownerName: String = "",
    val scopeType: String = "workspace",
    val scopeId: String = "",
    val scopeName: String = "",
    val expiresAtMs: Long = 0L,
    val remainingUses: Int = -1
)

data class AcceptInviteResult(
    val hostId: String = "",
    val hostName: String = ""
)

data class HostManageUiState(
    val pairLoading: Boolean = false,
    val pairError: String = "",
    val pair: PairCodeInfo? = null,
    val countdownText: String = "",
    val expired: Boolean = false,
    val pairedHostName: String = "",
    val unbindingHostId: String = "",
    val invitePreviewLoading: Boolean = false,
    val inviteAccepting: Boolean = false,
    val inviteError: String = "",
    val invitePreview: TeamInvitePreview? = null,
    val joinedHostName: String = ""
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

    private val INVITE_URL_REGEX = Regex("/invite/([A-Za-z0-9_-]{1,128})(?:[/?#\\s]|$)")
    private val RAW_TOKEN_REGEX = Regex("^[A-Za-z0-9_-]{1,128}$")

    fun extractInviteToken(raw: String): String? {
        val text = raw.trim()
        if (text.isEmpty()) return null
        INVITE_URL_REGEX.find(text)?.groupValues?.getOrNull(1)?.let { return it }
        if (text.contains("..") || text.contains('/') || text.contains('\\')) return null
        return if (RAW_TOKEN_REGEX.matches(text)) text else null
    }

    fun parseInvitePreview(raw: JSONObject?): TeamInvitePreview? {
        if (raw == null) return null
        val src = raw.optJSONObject("invite") ?: raw
        val accessMode = TeamManagementHelper.normalizeAccessMode(
            src.optString("accessMode", raw.optString("accessMode", "")),
            src.optBoolean("isIsolatedTenant", false)
        )
        val scopeType = if (src.optString("scopeType") == "group") "group" else "workspace"
        val scopeId = src.optString("scopeId", "").trim()
        val scopeName = src.optString("scopeName", "").trim().ifEmpty { scopeId }
        if (accessMode != TEAM_ACCESS_MODE_ISOLATED_TENANT && scopeId.isEmpty() && scopeName.isEmpty()) return null
        val status = src.optString("status", raw.optString("status", "")).trim().lowercase()
        val statusValid = status.isEmpty() || status == "active"
        val valid = raw.optBoolean("valid", true) && src.optBoolean("valid", true) && statusValid
        val owner = listOf(
            src.optString("ownerName", ""), src.optString("ownerDisplayName", ""),
            raw.optString("ownerName", ""), raw.optString("ownerDisplayName", "")
        ).firstOrNull { it.isNotBlank() }?.trim().orEmpty()
        val remain = if (src.has("remainingUses")) src.optInt("remainingUses", -1) else raw.optInt("remainingUses", -1)
        return TeamInvitePreview(
            valid = valid, status = status, accessMode = accessMode,
            hostId = src.optString("hostId", raw.optString("hostId", "")).trim(),
            hostName = src.optString("hostName", raw.optString("hostName", "")).trim(),
            ownerName = owner, scopeType = scopeType, scopeId = scopeId, scopeName = scopeName,
            expiresAtMs = src.optLong("expiresAt", raw.optLong("expiresAt", 0L)), remainingUses = remain
        )
    }

    fun formatInviteInvalidReason(preview: TeamInvitePreview): String = when (preview.status) {
        "revoked" -> "该邀请链接已被主机拥有者撤销"
        "expired" -> "该邀请链接已过期"
        "exhausted" -> "该邀请链接名额已用完"
        else -> "该邀请链接已失效"
    }

    fun formatInviteJoinError(statusCode: Int, rawError: String, rawMessage: String): String {
        val code = rawError.trim().lowercase()
        val msg = rawMessage.trim()
        if (code == "invite_not_found") return msg.ifBlank { "邀请链接无效或不存在" }
        if (code == "not_implemented" || statusCode == 405 || statusCode == 501 || (statusCode == 404 && code.isEmpty())) {
            return "当前服务器暂不支持团队协作邀请，请切换到云端版"
        }
        return when {
            code == "self_invite_forbidden" -> "你已是该主机的拥有者，无需接受自己的邀请"
            code == "member_limit_reached" -> "该主机协作成员已达上限（最多 10 人）"
            code == "duplicate_scope" || code == "scope_conflict" -> "你已拥有该范围的协作权限，无需重复加入"
            code == "isolated_tenant_immutable" -> "独立零知情隔离区成员不支持切换为共享空间/群范围"
            code == "invite_invalid" || statusCode == 410 -> "邀请链接已失效（已过期、被撤销或名额已用完）"
            code == "rate_limited" || statusCode == 429 -> "查询过于频繁，请稍后再试"
            code == "account_disabled" || statusCode == 403 -> msg.ifBlank { "账号已被停用或无权操作" }
            statusCode == 401 -> "登录状态已失效，请重新登录后重试"
            else -> msg.ifBlank { "加入团队失败，请稍后重试" }
        }
    }

    private fun resolveOrigin(serverUrl: String): String =
        ServerUrlValidator.toApiBaseUrl(serverUrl) ?: ServerUrlValidator.DEFAULT_SERVER_URL
}
