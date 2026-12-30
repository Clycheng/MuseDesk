package cc.musedesk.app.core

import org.json.JSONObject

data class TeamScopeOption(
    val id: String,
    val name: String
)

/**
 * Pure Kotlin scope normalization, validation, and PATCH payload builders
 * for the Android Team Management Center (`US-03A9`).
 */
object TeamManagementHelper {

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
        return when (statusCode) {
            403 -> "仅主机所有者可调整成员授权范围"
            404 -> "该成员记录不存在或已被移出"
            409 -> clean.ifBlank { "该成员已拥有此空间或群的协作权限" }
            else -> clean.ifBlank { "调整授权范围失败，请稍后重试" }
        }
    }
}
