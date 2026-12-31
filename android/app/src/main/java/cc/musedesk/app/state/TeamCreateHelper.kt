package cc.musedesk.app.state

import cc.musedesk.app.core.AgentGenesisUiState
import cc.musedesk.app.core.DraftPlanUiState
import cc.musedesk.app.core.EvalCenterUiState
import cc.musedesk.app.core.OrgGovernanceUiState
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WorkspaceTaskUiState
import org.json.JSONArray
import org.json.JSONObject

data class TeamCreateUiState(
    val creatingAgent: Boolean = false,
    val creatingGroup: Boolean = false,
    val error: String = "",
    val lastCreatedThreadId: String = "",
    val lastCreatedSeq: Long = 0L,
    val genesis: AgentGenesisUiState = AgentGenesisUiState(),
    val tasks: WorkspaceTaskUiState = WorkspaceTaskUiState(),
    val drafts: DraftPlanUiState = DraftPlanUiState(),
    val evals: EvalCenterUiState = EvalCenterUiState(),
    val orgGov: OrgGovernanceUiState = OrgGovernanceUiState()
) {
    val isBusy: Boolean get() = creatingAgent || creatingGroup
}

object TeamCreateHelper {

    val ROLE_PRESETS = listOf("全能助手", "产品经理", "前端开发", "后端开发", "市场调研", "内容策划")

    fun resolveTargetWorkspacePath(selectedWorkspaceId: String, workspaces: List<WorkspaceSummary>): String {
        val clean = selectedWorkspaceId.trim()
        if (clean.isEmpty() || clean == "all" || clean == ProtocolParser.GENERAL_WORKSPACE_ID || clean == "ws_shared") {
            return ProtocolParser.GENERAL_WORKSPACE_ID
        }
        val matched = workspaces.firstOrNull { it.id == clean }
        return matched?.rootPath?.trim()?.takeIf { it.isNotEmpty() } ?: ProtocolParser.GENERAL_WORKSPACE_ID
    }

    fun buildCreateAgentBody(
        name: String,
        role: String,
        workspacePath: String,
        engine: String = ""
    ): JSONObject = JSONObject()
        .put("name", name.trim())
        .put("role", role.trim())
        .put("engine", engine.trim())
        .put("workspacePath", workspacePath.trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID })

    fun buildCreateGroupBody(
        name: String,
        memberIds: List<String>,
        leadAgentId: String,
        workspacePath: String
    ): JSONObject {
        val cleanMembers = memberIds.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        val resolvedLead = leadAgentId.trim().takeIf { cleanMembers.contains(it) } ?: cleanMembers.firstOrNull().orEmpty()
        val arr = JSONArray()
        cleanMembers.forEach { arr.put(it) }
        return JSONObject()
            .put("name", name.trim())
            .put("members", arr)
            .put("leadAgentId", resolvedLead)
            .put("workspacePath", workspacePath.trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID })
    }

    fun isTeamCreateEnvelope(type: String): Boolean =
        type == "agent.created" || type == "group.created" || type == "group.create.failed"

    fun reduceTeamCreateEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isSharedScopeMember) return EnvelopeReduction(state)
        val prev = state.teamCreateState
        return when (type) {
            "agent.created" -> reduceAgentCreated(state, prev, body)
            "group.created" -> reduceGroupCreated(state, prev, body)
            "group.create.failed" -> {
                val err = body.optString("error", "").trim().ifBlank { "创建协作群失败，请稍后重试" }
                EnvelopeReduction(
                    state.copy(
                        teamCreateState = prev.copy(creatingGroup = false, error = err),
                        toastMessage = err
                    )
                )
            }
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceAgentCreated(state: MuseDeskUiState, prev: TeamCreateUiState, body: JSONObject): EnvelopeReduction {
        val agent = ProtocolParser.parseSingleAgent(body.optJSONObject("agent"))
        val adminIds = state.agents.filter { it.isPlatformAdmin }.mapTo(mutableSetOf()) { it.id }
        if (agent != null && agent.isPlatformAdmin) adminIds.add(agent.id)
        val thread = ProtocolParser.parseSingleThread(body.optJSONObject("thread"), adminIds)
        val nextAgents = if (agent != null) {
            val filtered = state.agents.filterNot { it.id == agent.id }
            filtered + agent
        } else state.agents
        val nextThreads = if (thread != null) {
            val filtered = state.threads.filterNot { it.id == thread.id }
            listOf(thread) + filtered
        } else state.threads
        val createdTid = thread?.id.orEmpty()
        val shouldBumpSeq = prev.creatingAgent && createdTid.isNotEmpty()
        val nextCreate = prev.copy(
            creatingAgent = false,
            error = "",
            lastCreatedThreadId = if (shouldBumpSeq) createdTid else prev.lastCreatedThreadId,
            lastCreatedSeq = if (shouldBumpSeq) prev.lastCreatedSeq + 1L else prev.lastCreatedSeq
        )
        val toast = if (prev.creatingAgent && agent != null) "已雇佣 AI 员工「${agent.name}」" else state.toastMessage
        return EnvelopeReduction(
            state.copy(
                agents = nextAgents,
                threads = nextThreads,
                teamCreateState = nextCreate,
                toastMessage = toast
            )
        )
    }

    private fun reduceGroupCreated(state: MuseDeskUiState, prev: TeamCreateUiState, body: JSONObject): EnvelopeReduction {
        val adminIds = state.agents.filter { it.isPlatformAdmin }.mapTo(mutableSetOf()) { it.id }
        val thread = ProtocolParser.parseSingleThread(body.optJSONObject("thread"), adminIds)
        val nextThreads = if (thread != null) {
            val filtered = state.threads.filterNot { it.id == thread.id }
            listOf(thread) + filtered
        } else state.threads
        val createdTid = thread?.id.orEmpty()
        val shouldBumpSeq = prev.creatingGroup && createdTid.isNotEmpty()
        val nextCreate = prev.copy(
            creatingGroup = false,
            error = "",
            lastCreatedThreadId = if (shouldBumpSeq) createdTid else prev.lastCreatedThreadId,
            lastCreatedSeq = if (shouldBumpSeq) prev.lastCreatedSeq + 1L else prev.lastCreatedSeq
        )
        val toast = if (prev.creatingGroup && thread != null) "已创建协作群「${thread.name}」" else state.toastMessage
        return EnvelopeReduction(
            state.copy(
                threads = nextThreads,
                teamCreateState = nextCreate,
                toastMessage = toast
            )
        )
    }

    fun buildUpdateAgentBody(agentId: String, name: String, role: String): JSONObject = JSONObject()
        .put("agentId", agentId.trim())
        .put("name", name.trim())
        .put("role", role.trim())

    fun buildDeleteAgentBody(agentId: String): JSONObject = JSONObject()
        .put("agentId", agentId.trim())

    fun buildUpdateGroupBody(action: String, agentIdOrName: String): JSONObject = JSONObject()
        .put("action", action.trim())
        .put("agentId", agentIdOrName.trim())

    fun reduceTeamManageEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isSharedScopeMember) return EnvelopeReduction(state)
        return when (type) {
            "agent.updated" -> {
                val updated = ProtocolParser.parseSingleAgent(body.optJSONObject("agent")) ?: return EnvelopeReduction(state)
                val nextAgents = state.agents.map { if (it.id == updated.id) updated else it }
                    .let { list -> if (list.any { it.id == updated.id }) list else list + updated }
                val resolvedWsId = AgentAdminStyleHelper.resolveWorkspaceIdForPath(updated.workspacePath, state.workspaces)
                val nextThreads = state.threads.map { th ->
                    if (th.type == "dm" && (th.agentId == updated.id || th.id == "dm-${updated.id}")) {
                        th.copy(
                            name = updated.name,
                            workspacePath = updated.workspacePath,
                            workspaceId = resolvedWsId,
                            isPlatformSecretary = updated.isPlatformAdmin
                        )
                    } else th
                }
                EnvelopeReduction(state.copy(agents = nextAgents, threads = nextThreads))
            }
            "agent.deleted" -> {
                val aid = body.optString("agentId", "").trim()
                if (aid.isEmpty()) return EnvelopeReduction(state)
                val nextAgents = state.agents.filterNot { it.id == aid }
                val dmId = "dm-$aid"
                val nextThreads = state.threads
                    .filterNot { it.id == dmId || (it.type == "dm" && it.agentId == aid) }
                    .map { th -> if (th.type == "group") th.copy(members = th.members.filterNot { it == aid }) else th }
                val nextOpen = if (state.openThreadId == dmId || state.openThread?.agentId == aid) null else state.openThreadId
                EnvelopeReduction(state.copy(agents = nextAgents, threads = nextThreads, openThreadId = nextOpen))
            }
            "group.updated" -> EnvelopeReduction(state, needsHostSync = true)
            "group.deleted" -> {
                val tid = body.optString("threadId", "").trim()
                if (tid.isEmpty()) return EnvelopeReduction(state)
                val nextThreads = state.threads.filterNot { it.id == tid }
                val nextOpen = if (state.openThreadId == tid) null else state.openThreadId
                EnvelopeReduction(state.copy(threads = nextThreads, openThreadId = nextOpen))
            }
            else -> EnvelopeReduction(state)
        }
    }

    fun applyTimeout(state: MuseDeskUiState, isAgent: Boolean): MuseDeskUiState {
        val cur = state.teamCreateState
        if (isAgent && !cur.creatingAgent) return state
        if (!isAgent && !cur.creatingGroup) return state
        return state.copy(
            teamCreateState = cur.copy(
                creatingAgent = if (isAgent) false else cur.creatingAgent,
                creatingGroup = if (!isAgent) false else cur.creatingGroup,
                error = if (isAgent) "雇佣员工超时，请检查主机连接或代理 API 引擎后重试" else "创建协作群超时，请检查主机连接后重试"
            )
        )
    }

    fun clearPendingOnDisconnect(state: MuseDeskUiState): TeamCreateUiState {
        val cur = state.teamCreateState
        val clearedGenesis = AgentGenesisReducer.clearOnDisconnect(cur.genesis)
        val clearedTasks = WorkspaceTaskReducer.clearOnDisconnect(cur.tasks)
        val clearedDrafts = DraftPlanReducer.clearOnDisconnect(cur.drafts)
        val clearedEvals = EvalCenterReducer.clearOnDisconnect(cur.evals)
        val clearedGov = OrgGovernanceReducer.clearOnDisconnect(cur.orgGov)
        if (!cur.isBusy && clearedGenesis == cur.genesis && clearedTasks == cur.tasks && clearedDrafts == cur.drafts && clearedEvals == cur.evals && clearedGov == cur.orgGov) return cur
        return cur.copy(
            creatingAgent = false,
            creatingGroup = false,
            error = if (cur.isBusy) "主机连接已断开，请重连后重试" else cur.error,
            genesis = clearedGenesis,
            tasks = clearedTasks,
            drafts = clearedDrafts,
            evals = clearedEvals,
            orgGov = clearedGov
        )
    }
}
