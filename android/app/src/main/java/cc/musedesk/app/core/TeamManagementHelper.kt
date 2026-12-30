package cc.musedesk.app.core

import org.json.JSONObject
import java.net.URLEncoder

data class TeamScopeOption(
    val id: String,
    val name: String
)

/**
 * Pure Kotlin scope normalization, validation, and REST payload builders
 * for the Android Team Management Center (`US-03A9` / `US-03T3`).
 */
object TeamManagementHelper {

    fun normalizeAccessMode(raw: String?, isIsolatedFlag: Boolean = false): String {
        val cleaned = raw?.trim()?.lowercase().orEmpty()
        if (isIsolatedFlag || cleaned == TEAM_ACCESS_MODE_ISOLATED_TENANT) {
            return TEAM_ACCESS_MODE_ISOLATED_TENANT
        }
        return TEAM_ACCESS_MODE_SHARED_SCOPE
    }

    fun buildCreateInvitePayload(
        hostId: String,
        accessMode: String,
        scopeType: String,
        scopeId: String,
        scopeName: String,
        expiresInHours: Int = 72,
        maxUses: Int = 1
    ): JSONObject {
        val mode = normalizeAccessMode(accessMode)
        val payload = JSONObject()
            .put("hostId", hostId)
            .put("accessMode", mode)
            .put("expiresInHours", expiresInHours)
            .put("maxUses", maxUses)
        if (mode != TEAM_ACCESS_MODE_ISOLATED_TENANT) {
            payload.put("scopeType", scopeType)
                .put("scopeId", scopeId)
                .put("scopeName", scopeName)
        }
        return payload
    }

    fun buildRemoveMemberPath(memberId: String, wipeTenantData: Boolean): String {
        val enc = URLEncoder.encode(memberId, Charsets.UTF_8.name())
        return if (wipeTenantData) "/api/team/members/$enc?wipeTenantData=true" else "/api/team/members/$enc"
    }

    fun formatTenantWsError(code: String, rawMessage: String): String {
        val cleanCode = code.trim().lowercase()
        val cleanMsg = rawMessage.trim()
        return when (cleanCode) {
            "tenant_quota_exceeded" -> "独立隔离区已触达配额上限（并发/日调用/磁盘空间），请稍后再试或联系主机拥有者"
            "forbidden_for_member" -> cleanMsg.ifBlank { "当前隔离区或协作权限无权执行该宿主机操作" }
            else -> cleanMsg.ifBlank { "操作被服务器拒绝" }
        }
    }

    fun buildWorkspaceScopeOptions(workspaces: List<WorkspaceSummary>): List<TeamScopeOption> {
        val seen = LinkedHashSet<String>()
        val out = ArrayList<TeamScopeOption>(workspaces.size + 1)
        seen.add(ProtocolParser.GENERAL_WORKSPACE_ID)
        out.add(TeamScopeOption(ProtocolParser.GENERAL_WORKSPACE_ID, "通用空间"))
        for (ws in workspaces) {
            val id = ws.id.trim()
            if (id.isEmpty() || id.equals("all", ignoreCase = true) || id.equals("ws_shared", ignoreCase = true)) continue
            if (seen.add(id)) {
                out.add(TeamScopeOption(id, ws.name.trim().ifEmpty { id }))
            }
        }
        return out
    }

    fun buildGroupScopeOptions(threads: List<ThreadSummary>): List<TeamScopeOption> {
        val seen = LinkedHashSet<String>()
        val out = ArrayList<TeamScopeOption>()
        for (t in threads) {
            if (t.type != "group") continue
            val id = t.id.trim()
            if (id.isEmpty() || id.startsWith("dm-", ignoreCase = true)) continue
            if (seen.add(id)) {
                out.add(TeamScopeOption(id, t.name.trim().ifEmpty { id }))
            }
        }
        return out
    }

    fun validateScopeTarget(scopeType: String, scopeId: String): String? {
        val type = scopeType.trim().lowercase()
        val id = scopeId.trim()
        if (type != "workspace" && type != "group") return "仅支持按工作区或单群授权"
        if (id.isEmpty()) return "请选择有效的授权目标"
        if (id.equals("all", ignoreCase = true) || id.equals("ws_shared", ignoreCase = true)) {
            return "不可共享全部空间或旧共享空间"
        }
        if (type == "group" && id.startsWith("dm-", ignoreCase = true)) {
            return "不可共享私聊会话，请选择项目群聊"
        }
        return null
    }

    fun buildUpdateMemberScopePayload(scopeType: String, scopeId: String, scopeName: String): JSONObject? {
        if (validateScopeTarget(scopeType, scopeId) != null) return null
        val type = scopeType.trim().lowercase()
        val id = scopeId.trim()
        val cleanName = scopeName.trim().ifEmpty { id }.take(200)
        return JSONObject()
            .put("scopeType", type)
            .put("scopeId", id)
            .put("scopeName", cleanName)
    }

    fun formatUpdateScopeError(statusCode: Int, rawError: String): String {
        val clean = rawError.trim()
        if (clean.contains("isolated_tenant_immutable", ignoreCase = true)) {
            return "独立零知情隔离区成员不支持切换为共享空间/群范围"
        }
        return when (statusCode) {
            403 -> "仅主机所有者可调整成员授权范围"
            404 -> "该成员记录不存在或已被移出"
            409 -> clean.ifBlank { "该成员已拥有此空间或群的协作权限" }
            else -> clean.ifBlank { "调整授权范围失败，请稍后重试" }
        }
    }
}
