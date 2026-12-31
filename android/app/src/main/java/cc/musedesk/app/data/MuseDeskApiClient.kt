package cc.musedesk.app.data

import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.core.AcceptInviteResult
import cc.musedesk.app.core.HostManageHelpers
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.PairCodeInfo
import cc.musedesk.app.core.TeamInvitePreview
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TeamInviteItem
import cc.musedesk.app.core.TeamManagementHelper
import cc.musedesk.app.core.TeamMemberItem
import cc.musedesk.app.core.UserIdentity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class ApiCallResult<T>(
    val ok: Boolean,
    val statusCode: Int = 0,
    val data: T? = null,
    val rawJson: JSONObject? = null,
    val error: String = ""
)

data class AuthResponse(val token: String, val user: UserIdentity)
data class CreatedInviteResult(val token: String, val inviteUrl: String)

/**
 * Direct OkHttp REST client speaking MuseDesk Cloud & self-hosted relay APIs.
 */
class MuseDeskApiClient(
    val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()
) {

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun login(serverUrl: String, email: String, password: String): ApiCallResult<AuthResponse> {
        val payload = JSONObject().put("email", email.trim()).put("password", password)
        val res = executeJson(serverUrl, "/api/auth/login", "POST", "", payload)
        if (!res.ok || res.rawJson == null) return ApiCallResult(false, res.statusCode, error = res.error)
        val token = res.rawJson.optString("token", "").trim()
        val user = ProtocolParser.parseUser(res.rawJson.optJSONObject("user"))
            ?: UserIdentity("", email.trim(), email.trim().substringBefore('@'))
        if (token.isEmpty()) return ApiCallResult(false, res.statusCode, error = "服务器未返回会话令牌")
        return ApiCallResult(true, res.statusCode, AuthResponse(token, user), res.rawJson)
    }

    suspend fun register(
        serverUrl: String,
        email: String,
        password: String,
        displayName: String
    ): ApiCallResult<AuthResponse> {
        val payload = JSONObject()
            .put("email", email.trim())
            .put("password", password)
            .put("displayName", displayName.trim())
        val res = executeJson(serverUrl, "/api/auth/register", "POST", "", payload)
        if (!res.ok || res.rawJson == null) return ApiCallResult(false, res.statusCode, error = res.error)
        val token = res.rawJson.optString("token", "").trim()
        val user = ProtocolParser.parseUser(res.rawJson.optJSONObject("user"))
            ?: UserIdentity("", email.trim(), displayName.trim().ifEmpty { email.substringBefore('@') })
        if (token.isEmpty()) return ApiCallResult(false, res.statusCode, error = "注册成功但未返回令牌")
        return ApiCallResult(true, res.statusCode, AuthResponse(token, user), res.rawJson)
    }

    suspend fun fetchMe(serverUrl: String, token: String): ApiCallResult<UserIdentity> {
        val res = executeJson(serverUrl, "/api/auth/me", "GET", token, null)
        if (!res.ok || res.rawJson == null) return ApiCallResult(false, res.statusCode, error = res.error)
        val userObj = res.rawJson.optJSONObject("user") ?: res.rawJson
        val user = ProtocolParser.parseUser(userObj)
            ?: UserIdentity("self", "", "自托管用户")
        return ApiCallResult(true, res.statusCode, user, userObj)
    }

    suspend fun listHosts(serverUrl: String, token: String): ApiCallResult<List<HostSummary>> {
        val res = executeJson(serverUrl, "/api/hosts", "GET", token, null)
        if (!res.ok || res.rawJson == null) return ApiCallResult(false, res.statusCode, error = res.error)
        return ApiCallResult(true, res.statusCode, ProtocolParser.parseHostsList(res.rawJson), res.rawJson)
    }

    suspend fun createPairCode(serverUrl: String, token: String): ApiCallResult<PairCodeInfo> {
        val res = executeJson(serverUrl, "/api/hosts/pair-code", "POST", token, JSONObject())
        if (!res.ok || res.rawJson == null) return ApiCallResult(false, res.statusCode, error = res.error)
        val info = HostManageHelpers.parsePairCodeResponse(res.rawJson, serverUrl)
            ?: return ApiCallResult(false, res.statusCode, error = "服务器未返回有效配对码")
        return ApiCallResult(true, res.statusCode, info, res.rawJson)
    }

    suspend fun deleteHost(serverUrl: String, token: String, hostId: String): ApiCallResult<Boolean> {
        val enc = URLEncoder.encode(hostId, Charsets.UTF_8.name())
        val res = executeJson(serverUrl, "/api/hosts/$enc", "DELETE", token, null)
        return ApiCallResult(res.ok, res.statusCode, res.ok, res.rawJson, res.error)
    }

    suspend fun previewTeamInvite(serverUrl: String, token: String, inviteToken: String): ApiCallResult<TeamInvitePreview> {
        val enc = URLEncoder.encode(inviteToken.trim(), Charsets.UTF_8.name())
        val res = executeJson(serverUrl, "/api/team/invites/$enc", "GET", token, null)
        if (!res.ok || res.rawJson == null) {
            val code = res.rawJson?.optString("error", "").orEmpty()
            return ApiCallResult(false, res.statusCode, rawJson = res.rawJson, error = HostManageHelpers.formatInviteJoinError(res.statusCode, code, res.error))
        }
        val pv = HostManageHelpers.parseInvitePreview(res.rawJson)
            ?: return ApiCallResult(false, res.statusCode, rawJson = res.rawJson, error = "邀请链接无效或格式不受支持")
        return ApiCallResult(true, res.statusCode, pv, res.rawJson)
    }

    suspend fun acceptTeamInvite(serverUrl: String, token: String, inviteToken: String): ApiCallResult<AcceptInviteResult> {
        val enc = URLEncoder.encode(inviteToken.trim(), Charsets.UTF_8.name())
        val res = executeJson(serverUrl, "/api/team/invites/$enc/accept", "POST", token, JSONObject())
        if (!res.ok || res.rawJson == null) {
            val code = res.rawJson?.optString("error", "").orEmpty()
            return ApiCallResult(false, res.statusCode, rawJson = res.rawJson, error = HostManageHelpers.formatInviteJoinError(res.statusCode, code, res.error))
        }
        val shared = res.rawJson.optJSONObject("sharedHost")
        val mem = res.rawJson.optJSONObject("membership")
        val hostId = shared?.optString("id", "").orEmpty().trim()
            .ifEmpty { res.rawJson.optString("hostId", "").trim() }
            .ifEmpty { mem?.optString("hostId", "").orEmpty().trim() }
        val hostName = shared?.optString("name", "").orEmpty().trim()
        return ApiCallResult(true, res.statusCode, AcceptInviteResult(hostId, hostName), res.rawJson)
    }

    suspend fun fetchLatestVersion(serverUrl: String): ApiCallResult<String> {
        val res = executeJson(serverUrl, "/downloads/manifest.json", "GET", "", null)
        if (!res.ok || res.rawJson == null) return ApiCallResult(false, res.statusCode, error = res.error)
        return ApiCallResult(true, res.statusCode, res.rawJson.optString("version", ""), res.rawJson)
    }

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
        accessMode: String = cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
    ): ApiCallResult<CreatedInviteResult> {
        val payload = TeamManagementHelper.buildCreateInvitePayload(
            hostId = hostId,
            accessMode = accessMode,
            scopeType = scopeType,
            scopeId = scopeId,
            scopeName = scopeName,
            expiresInHours = expiresInHours,
            maxUses = maxUses
        )
        val res = executeJson(serverUrl, "/api/team/invites", "POST", token, payload)
        if (!res.ok || res.rawJson == null) return ApiCallResult(false, res.statusCode, error = res.error)
        val invToken = res.rawJson.optString("token", "").trim()
        val base = ServerUrlValidator.toApiBaseUrl(serverUrl) ?: ServerUrlValidator.DEFAULT_SERVER_URL
        val url = res.rawJson.optString("inviteUrl", "").trim().ifEmpty {
            if (invToken.isNotEmpty()) "$base/invite/${URLEncoder.encode(invToken, Charsets.UTF_8.name())}" else ""
        }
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

    private suspend fun executeJson(
        serverUrl: String,
        path: String,
        method: String,
        token: String,
        body: JSONObject?
    ): ApiCallResult<Unit> = withContext(Dispatchers.IO) {
        val base = ServerUrlValidator.toApiBaseUrl(serverUrl)
            ?: return@withContext ApiCallResult(false, 0, error = "服务器地址不合法")
        val builder = Request.Builder()
            .url(base + path)
            .header("Accept", "application/json")
        if (token.isNotBlank()) {
            builder.header("Authorization", "Bearer ${token.trim()}")
        }
        when (method) {
            "POST" -> builder.post((body?.toString() ?: "{}").toRequestBody(jsonMediaType))
            "PATCH" -> builder.patch((body?.toString() ?: "{}").toRequestBody(jsonMediaType))
            "DELETE" -> builder.delete()
            else -> builder.get()
        }
        try {
            okHttpClient.newCall(builder.build()).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(text) }.getOrNull()
                if (resp.isSuccessful) {
                    ApiCallResult(true, resp.code, Unit, json)
                } else {
                    val msg = json?.optString("message", "")?.ifBlank { json.optString("error", "") }.orEmpty()
                        .ifBlank { "请求失败 (${resp.code})" }
                    ApiCallResult(false, resp.code, rawJson = json, error = msg)
                }
            }
        } catch (e: Exception) {
            ApiCallResult(false, 0, error = e.message ?: "网络连接失败，请稍后重试")
        }
    }
}
