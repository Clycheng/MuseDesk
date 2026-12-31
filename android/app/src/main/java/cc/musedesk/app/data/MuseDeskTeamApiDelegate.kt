package cc.musedesk.app.data

import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.core.AcceptInviteResult
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.TeamInviteItem
import cc.musedesk.app.core.TeamManagementHelper
import cc.musedesk.app.core.TeamMemberItem
import cc.musedesk.app.core.UserIdentity
import org.json.JSONObject
import java.net.URLEncoder

internal fun extractApiErrorMessage(json: JSONObject?, statusCode: Int): String =
    json?.optString("message", "")?.ifBlank { json.optString("error", "") }.orEmpty()
        .ifBlank { "请求失败 ($statusCode)" }

internal fun parseAuthResponse(
    rawJson: JSONObject,
    statusCode: Int,
    fallbackEmail: String,
    fallbackDisplayName: String,
    missingTokenError: String
): ApiCallResult<AuthResponse> {
    val cleanEmail = fallbackEmail.trim()
    val token = rawJson.optString("token", "").trim()
    if (token.isEmpty()) return ApiCallResult(false, statusCode, error = missingTokenError)
    val user = ProtocolParser.parseUser(rawJson.optJSONObject("user"))
        ?: UserIdentity("", cleanEmail, fallbackDisplayName.trim().ifEmpty { cleanEmail.substringBefore('@') })
    return ApiCallResult(true, statusCode, AuthResponse(token, user), rawJson)
}

internal fun parseAcceptInviteResult(rawJson: JSONObject): AcceptInviteResult {
    val shared = rawJson.optJSONObject("sharedHost")
    val mem = rawJson.optJSONObject("membership")
    val hostId = shared?.optString("id", "").orEmpty().trim()
        .ifEmpty { rawJson.optString("hostId", "").trim() }
        .ifEmpty { mem?.optString("hostId", "").orEmpty().trim() }
    val hostName = shared?.optString("name", "").orEmpty().trim()
    return AcceptInviteResult(hostId, hostName)
}

internal fun buildCreatedInviteUrl(serverUrl: String, invToken: String, rawInviteUrl: String): String {
    val trimmed = rawInviteUrl.trim()
    if (trimmed.isNotEmpty()) return trimmed
    if (invToken.isEmpty()) return ""
    val base = ServerUrlValidator.toApiBaseUrl(serverUrl) ?: ServerUrlValidator.DEFAULT_SERVER_URL
    return "$base/invite/${URLEncoder.encode(invToken, Charsets.UTF_8.name())}"
}

internal class MuseDeskTeamApiDelegate(
    private val executeJson: suspend (String, String, String, String, JSONObject?) -> ApiCallResult<Unit>
) {
    suspend fun listTeamAccess(
        serverUrl: String,
        token: String,
        hostId: String
    ): ApiCallResult<Triple<List<TeamInviteItem>, List<TeamMemberItem>, Int>> {
        val enc = URLEncoder.encode(hostId, Charsets.UTF_8.name())
        val res = executeJson(serverUrl, "/api/team/access?hostId=$enc", "GET", token, null)
        if (!res.ok || res.rawJson == null) return ApiCallResult(false, res.statusCode, error = res.error)
        return ApiCallResult(true, res.statusCode, ProtocolParser.parseTeamAccess(res.rawJson), res.rawJson)
    }

    suspend fun createTeamInvite(
        serverUrl: String,
        token: String,
        hostId: String,
        scopeType: String,
        scopeId: String,
        scopeName: String,
        expiresInHours: Int = 72,
        maxUses: Int = 1,
        accessMode: String = TEAM_ACCESS_MODE_SHARED_SCOPE
    ): ApiCallResult<CreatedInviteResult> {
        val payload = TeamManagementHelper.buildCreateInvitePayload(
            hostId = hostId, accessMode = accessMode, scopeType = scopeType, scopeId = scopeId,
            scopeName = scopeName, expiresInHours = expiresInHours, maxUses = maxUses
        )
        val res = executeJson(serverUrl, "/api/team/invites", "POST", token, payload)
        if (!res.ok || res.rawJson == null) return ApiCallResult(false, res.statusCode, error = res.error)
        val invToken = res.rawJson.optString("token", "").trim()
        val url = buildCreatedInviteUrl(serverUrl, invToken, res.rawJson.optString("inviteUrl", ""))
        return ApiCallResult(true, res.statusCode, CreatedInviteResult(invToken, url), res.rawJson)
    }

    suspend fun revokeTeamInvite(serverUrl: String, token: String, inviteId: String): ApiCallResult<Boolean> {
        val enc = URLEncoder.encode(inviteId, Charsets.UTF_8.name())
        val res = executeJson(serverUrl, "/api/team/invites/$enc", "DELETE", token, null)
        return ApiCallResult(res.ok, res.statusCode, res.ok, res.rawJson, res.error)
    }

    suspend fun removeTeamMember(
        serverUrl: String,
        token: String,
        memberId: String,
        wipeTenantData: Boolean = false
    ): ApiCallResult<Boolean> {
        val path = TeamManagementHelper.buildRemoveMemberPath(memberId, wipeTenantData)
        val res = executeJson(serverUrl, path, "DELETE", token, null)
        return ApiCallResult(res.ok, res.statusCode, res.ok, res.rawJson, res.error)
    }

    suspend fun updateTeamMemberScope(
        serverUrl: String,
        token: String,
        memberId: String,
        scopeType: String,
        scopeId: String,
        scopeName: String
    ): ApiCallResult<Boolean> {
        val payload = TeamManagementHelper.buildUpdateMemberScopePayload(scopeType, scopeId, scopeName)
            ?: return ApiCallResult(false, 400, false, error = TeamManagementHelper.validateScopeTarget(scopeType, scopeId) ?: "参数不合法")
        val enc = URLEncoder.encode(memberId, Charsets.UTF_8.name())
        val res = executeJson(serverUrl, "/api/team/members/$enc", "PATCH", token, payload)
        val err = if (res.ok) "" else TeamManagementHelper.formatUpdateScopeError(res.statusCode, res.error)
        return ApiCallResult(res.ok, res.statusCode, res.ok, res.rawJson, err)
    }
}
