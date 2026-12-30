package cc.musedesk.app.state

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WorkspaceSummary
import org.json.JSONObject

/**
 * Pure protocol builders, path normalizers, and state reducers for Wave 7P (`US-03A33`):
 * `agent.setWorkspace`, `agent.setPlatformAdmin`, and `workspace.copyStyle`.
 */
object AgentAdminStyleHelper {
    const val GENERAL_WORKSPACE_KEY = ProtocolParser.GENERAL_WORKSPACE_ID

    fun normalizePath(path: String): String {
        val trimmed = path.trim()
        if (trimmed.isEmpty() || trimmed == "/") return trimmed
        return trimmed.trimEnd('/')
    }

    fun resolveWorkspaceIdForPath(wsPath: String, workspaces: List<WorkspaceSummary>): String {
        val clean = normalizePath(wsPath)
        if (clean.isEmpty() || clean == GENERAL_WORKSPACE_KEY) return GENERAL_WORKSPACE_KEY
        val matched = workspaces.firstOrNull { ws ->
            ws.id != GENERAL_WORKSPACE_KEY &&
                ws.rootPath.isNotBlank() &&
                normalizePath(ws.rootPath) == clean
        }
        return matched?.id ?: GENERAL_WORKSPACE_KEY
    }

    fun resolveInitialWorkspacePath(agent: AgentSummary, workspaces: List<WorkspaceSummary>): String {
        val clean = normalizePath(agent.workspacePath)
        if (clean.isEmpty() || clean == GENERAL_WORKSPACE_KEY) return GENERAL_WORKSPACE_KEY
        val matched = workspaces.firstOrNull { ws ->
            ws.id != GENERAL_WORKSPACE_KEY &&
                ws.rootPath.isNotBlank() &&
                normalizePath(ws.rootPath) == clean
        }
        return matched?.rootPath ?: GENERAL_WORKSPACE_KEY
    }

    fun workspaceOptions(workspaces: List<WorkspaceSummary>): List<Pair<String, String>> = buildList {
        add(GENERAL_WORKSPACE_KEY to "通用空间")
        workspaces.forEach { ws ->
            if (ws.id != GENERAL_WORKSPACE_KEY && ws.rootPath.isNotBlank()) {
                add(ws.rootPath to ws.name.ifBlank { ws.id })
            }
        }
    }

    fun copyStyleSourceOptions(
        workspaces: List<WorkspaceSummary>,
        targetWorkspaceId: String
    ): List<Pair<String, String>> {
        val target = targetWorkspaceId.trim()
        return buildList {
            if (target != GENERAL_WORKSPACE_KEY) add(GENERAL_WORKSPACE_KEY to "通用空间")
            workspaces.forEach { ws ->
                if (ws.id != GENERAL_WORKSPACE_KEY && ws.id != target) {
                    add(ws.id to ws.name.ifBlank { ws.id })
                }
            }
        }
    }

    fun buildSetWorkspaceBody(agentId: String, workspacePath: String): JSONObject =
        JSONObject().put("agentId", agentId.trim()).put("workspacePath", workspacePath.trim())

    fun buildSetPlatformAdminBody(agentId: String, enabled: Boolean): JSONObject =
        JSONObject().put("agentId", agentId.trim()).put("enabled", enabled)

    fun buildCopyStyleBody(sourceWorkspaceId: String, targetWorkspaceId: String): JSONObject =
        JSONObject()
            .put("sourceWorkspaceId", sourceWorkspaceId.trim())
            .put("targetWorkspaceId", targetWorkspaceId.trim())

    fun applyOptimisticWorkspace(state: MuseDeskUiState, agentId: String, workspacePath: String): MuseDeskUiState {
        val aid = agentId.trim()
        val wsPath = workspacePath.trim()
        val wsId = resolveWorkspaceIdForPath(wsPath, state.workspaces)
        return state.copy(
            agents = state.agents.map { if (it.id == aid) it.copy(workspacePath = wsPath) else it },
            threads = state.threads.map { th ->
                if (th.type == "dm" && (th.agentId == aid || th.id == "dm-$aid")) {
                    th.copy(workspacePath = wsPath, workspaceId = wsId)
                } else th
            }
        )
    }

    fun applyOptimisticPlatformAdmin(state: MuseDeskUiState, agentId: String, enabled: Boolean): MuseDeskUiState {
        val aid = agentId.trim()
        val nextAgents = state.agents.map { ag ->
            when {
                ag.id == aid -> ag.copy(isPlatformAdmin = enabled)
                enabled && ag.isPlatformAdmin -> ag.copy(isPlatformAdmin = false)
                else -> ag
            }
        }
        val adminById = nextAgents.associate { it.id to it.isPlatformAdmin }
        val nextThreads = state.threads.map { th ->
            if (th.type == "dm" && adminById.containsKey(th.agentId)) {
                th.copy(isPlatformSecretary = adminById[th.agentId] == true)
            } else th
        }
        return state.copy(agents = nextAgents, threads = nextThreads)
    }

    fun reduceCopyStyleResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val ok = body.optBoolean("ok", false)
        val toast = if (ok) {
            val copied = body.optInt("copied", 0)
            if (copied > 0) "已从所选空间复制 $copied 条风格记忆（与原空间零联动）"
            else "源空间暂无可复制的风格记忆"
        } else {
            "复制风格记忆失败：${body.optString("error", "").trim().ifBlank { "请稍后重试" }}"
        }
        return EnvelopeReduction(state.copy(toastMessage = toast))
    }
}
