package cc.musedesk.app.state

import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.AgentGenesisUiState
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.parseGenesisEventPayload
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for Owner-only `agent.genesis.*` (`US-03A40`).
 * Strictly enforces Layer-4 `!state.isNonOwner` guard (blocks both `shared_scope` and `isolated_tenant`)
 * and aligns 1:1 with Node outbound events: `agent.genesis.event`, `agent.genesis.confirmed`, `agent.genesis.cancelled`.
 */
object AgentGenesisReducer {

    fun isGenesisEnvelope(type: String): Boolean =
        type == "agent.genesis.event" ||
            type == "agent.genesis.confirmed" ||
            type == "agent.genesis.cancelled" ||
            type == "agent.genesis.uploadAck"

    fun buildStartBody(genesisId: String, prompt: String, engine: String = "", fileIds: List<String> = emptyList()): JSONObject? =
        AgentGenesisBuildersAndLifecycle.buildStartBody(genesisId, prompt, engine, fileIds)

    fun buildConfirmBody(
        genesisId: String,
        name: String,
        role: String,
        greeting: String,
        engine: String,
        workspacePath: String,
        includeCustomSkill: Boolean
    ): JSONObject? = AgentGenesisBuildersAndLifecycle.buildConfirmBody(
        genesisId, name, role, greeting, engine, workspacePath, includeCustomSkill
    )

    fun buildCancelBody(genesisId: String): JSONObject? = AgentGenesisBuildersAndLifecycle.buildCancelBody(genesisId)

    fun reduceGenesisEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "agent.genesis.event" -> reduceGenesisEvent(state, body)
            "agent.genesis.confirmed" -> reduceGenesisConfirmed(state, body)
            "agent.genesis.cancelled" -> reduceGenesisCancelled(state)
            "agent.genesis.uploadAck" -> AgentGenesisBuildersAndLifecycle.reduceGenesisUploadAck(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceGenesisEvent(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.genesis
        val ev = parseGenesisEventPayload(body)
        if (cur.genesisId.isNotBlank() && ev.genesisId.isNotBlank() && ev.genesisId != cur.genesisId && cur.phase == AgentGenesisPhase.RUNNING) {
            return EnvelopeReduction(state)
        }
        val nextId = ev.genesisId.ifBlank { cur.genesisId }
        val nextGenesis = when {
            ev.status == "cancelled" -> cur.copy(
                genesisId = "",
                phase = AgentGenesisPhase.IDLE,
                act = "",
                progress = 0,
                statusMessage = "",
                error = "",
                errorCode = "",
                draft = null,
                cancelling = false
            )
            ev.status == "error" -> cur.copy(
                genesisId = nextId,
                phase = AgentGenesisPhase.ERROR,
                act = ev.act.ifBlank { cur.act },
                progress = ev.progress,
                errorCode = ev.errorCode,
                error = ev.message.ifBlank { "孵化失败，请检查本机引擎登录状态后重试" },
                cancelling = false
            )
            ev.draft != null || (ev.act == "act4_ready" && ev.status == "completed") -> {
                val resolvedDraft = ev.draft ?: cur.draft
                val keepEdits = cur.phase == AgentGenesisPhase.READY && cur.genesisId == nextId && cur.draft != null
                cur.copy(
                    genesisId = nextId,
                    phase = AgentGenesisPhase.READY,
                    act = ev.act.ifBlank { "act4_ready" },
                    progress = 100,
                    statusMessage = ev.message.ifBlank { "员工档案已就绪，请审阅并确认入职" },
                    errorCode = "",
                    error = "",
                    draft = resolvedDraft,
                    editedName = if (keepEdits && cur.editedName.isNotBlank()) cur.editedName else resolvedDraft?.name ?: cur.editedName,
                    editedRole = if (keepEdits && cur.editedRole.isNotBlank()) cur.editedRole else resolvedDraft?.role ?: cur.editedRole,
                    editedGreeting = if (keepEdits && cur.editedGreeting.isNotBlank()) cur.editedGreeting else resolvedDraft?.greeting ?: cur.editedGreeting,
                    includeCustomSkill = if (keepEdits) cur.includeCustomSkill else resolvedDraft?.customSkillName?.isNotBlank() ?: cur.includeCustomSkill,
                    cancelling = false
                )
            }
            else -> cur.copy(
                genesisId = nextId,
                phase = AgentGenesisPhase.RUNNING,
                act = ev.act.ifBlank { cur.act },
                progress = maxOf(cur.progress, ev.progress),
                statusMessage = ev.message.ifBlank { cur.statusMessage },
                errorCode = "",
                error = "",
                cancelling = false
            )
        }
        return EnvelopeReduction(state.copy(teamCreateState = state.teamCreateState.copy(genesis = nextGenesis)))
    }

    private fun reduceGenesisConfirmed(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.genesis
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "确认入职失败，请重试" }
            val next = cur.copy(
                phase = if (cur.draft != null) AgentGenesisPhase.READY else AgentGenesisPhase.ERROR,
                error = err
            )
            return EnvelopeReduction(
                state.copy(teamCreateState = state.teamCreateState.copy(genesis = next), toastMessage = err)
            )
        }
        val agent = ProtocolParser.parseSingleAgent(body.optJSONObject("agent"))
        val adminIds = state.agents.filter { it.isPlatformAdmin }.mapTo(mutableSetOf()) { it.id }
        if (agent != null && agent.isPlatformAdmin) adminIds.add(agent.id)
        val thread = ProtocolParser.parseSingleThread(body.optJSONObject("thread"), adminIds)
        val nextAgents = if (agent != null) state.agents.filterNot { it.id == agent.id } + agent else state.agents
        val nextThreads = if (thread != null) state.threads.filterNot { it.id == thread.id } + thread else state.threads
        val tid = thread?.id ?: agent?.let { "dm-${it.id}" }.orEmpty()
        val msg = agent?.let { "已孵化并入职「${it.name}」" } ?: "定制 AI 员工已入职"
        val reset = AgentGenesisUiState(
            sheetOpen = cur.sheetOpen,
            lastConfirmedThreadId = tid,
            lastConfirmedSeq = cur.lastConfirmedSeq + 1L
        )
        return EnvelopeReduction(
            state.copy(
                agents = nextAgents,
                threads = nextThreads,
                teamCreateState = state.teamCreateState.copy(genesis = reset),
                toastMessage = msg
            ),
            needsHostSync = agent == null || thread == null
        )
    }

    private fun reduceGenesisCancelled(state: MuseDeskUiState): EnvelopeReduction {
        val cur = state.teamCreateState.genesis
        val next = AgentGenesisUiState(
            sheetOpen = cur.sheetOpen,
            prompt = cur.prompt,
            selectedEngine = cur.selectedEngine,
            lastConfirmedThreadId = cur.lastConfirmedThreadId,
            lastConfirmedSeq = cur.lastConfirmedSeq
        )
        return EnvelopeReduction(
            state.copy(
                teamCreateState = state.teamCreateState.copy(genesis = next),
                toastMessage = "已取消本次员工孵化"
            )
        )
    }

    fun applyTimeout(state: MuseDeskUiState, expectedGenesisId: String, expectedPhase: AgentGenesisPhase): MuseDeskUiState =
        AgentGenesisBuildersAndLifecycle.applyTimeout(state, expectedGenesisId, expectedPhase)

    fun clearOnDisconnect(cur: AgentGenesisUiState): AgentGenesisUiState =
        AgentGenesisBuildersAndLifecycle.clearOnDisconnect(cur)
}
