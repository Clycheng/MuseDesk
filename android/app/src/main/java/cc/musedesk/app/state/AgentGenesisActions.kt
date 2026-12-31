package cc.musedesk.app.state

import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.AgentGenesisUiState
import cc.musedesk.app.core.GENESIS_MAX_PROMPT_CHARS
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.generateGenesisId
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only coordinator for `agent.genesis.start` / `status` / `confirm` / `cancel` (`US-03A40`).
 */
class AgentGenesisActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var activeTimeoutJob: Job? = null

    fun cancelAllJobs() { activeTimeoutJob?.cancel(); activeTimeoutJob = null }

    fun onSettled(type: String) {
        if (!AgentGenesisReducer.isGenesisEnvelope(type)) return
        val phase = uiState.value.teamCreateState.genesis.phase
        if (phase != AgentGenesisPhase.RUNNING && phase != AgentGenesisPhase.CONFIRMING) cancelAllJobs()
    }

    fun openSheet(): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        uiState.update { it.copy(teamCreateState = it.teamCreateState.copy(genesis = it.teamCreateState.genesis.copy(sheetOpen = true))) }
        if (st.wsState == WsConnState.CONNECTED) sendWs("agent.genesis.status", "", "", JSONObject())
        return true
    }

    fun closeSheet() {
        uiState.update { it.copy(teamCreateState = it.teamCreateState.copy(genesis = it.teamCreateState.genesis.copy(sheetOpen = false))) }
    }

    fun updatePrompt(text: String) {
        if (uiState.value.isNonOwner) return
        val capped = text.take(GENESIS_MAX_PROMPT_CHARS)
        uiState.update { it.copy(teamCreateState = it.teamCreateState.copy(genesis = it.teamCreateState.genesis.copy(prompt = capped))) }
    }

    fun selectEngine(engine: String) {
        if (uiState.value.isNonOwner) return
        uiState.update { it.copy(teamCreateState = it.teamCreateState.copy(genesis = it.teamCreateState.genesis.copy(selectedEngine = engine.trim().lowercase()))) }
    }

    fun updateDraftFields(name: String, role: String, greeting: String, includeCustomSkill: Boolean) {
        if (uiState.value.isNonOwner) return
        uiState.update {
            val g = it.teamCreateState.genesis
            it.copy(teamCreateState = it.teamCreateState.copy(genesis = g.copy(editedName = name.take(40), editedRole = role.take(40), editedGreeting = greeting.take(600), includeCustomSkill = includeCustomSkill)))
        }
    }

    fun startGenesis(prompt: String, engine: String = ""): Boolean {
        val st = uiState.value
        val cur = st.teamCreateState.genesis
        if (st.isNonOwner || cur.phase == AgentGenesisPhase.RUNNING || cur.phase == AgentGenesisPhase.CONFIRMING) return false
        val cleanPrompt = prompt.trim().take(GENESIS_MAX_PROMPT_CHARS)
        if (cleanPrompt.isEmpty()) {
            setGenesisError("请先用一句话描述你想孵化的 AI 员工职责")
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            setGenesisError("主机未连接，无法启动 AI 员工孵化")
            return false
        }
        val gid = generateGenesisId(UUID.randomUUID().toString())
        val body = AgentGenesisReducer.buildStartBody(gid, cleanPrompt, engine) ?: return false
        cancelAllJobs()
        uiState.update {
            it.copy(
                teamCreateState = it.teamCreateState.copy(
                    genesis = cur.copy(
                        sheetOpen = true,
                        genesisId = gid,
                        prompt = cleanPrompt,
                        selectedEngine = engine.trim().lowercase(),
                        phase = AgentGenesisPhase.RUNNING,
                        act = "act1_identity",
                        progress = 8,
                        statusMessage = "已提交至宿主机，正在塑形员工身份…",
                        errorCode = "",
                        error = "",
                        draft = null,
                        cancelling = false
                    )
                )
            )
        }
        if (!sendWs("agent.genesis.start", "", "", body)) {
            setGenesisError("主机未连接，孵化请求未发出")
            return false
        }
        activeTimeoutJob = scope.launch {
            delay(90_000L)
            uiState.update { AgentGenesisReducer.applyTimeout(it, gid, AgentGenesisPhase.RUNNING) }
        }
        return true
    }

    fun refreshStatus(): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.wsState != WsConnState.CONNECTED) return false
        return sendWs("agent.genesis.status", "", "", JSONObject())
    }

    fun confirmGenesis(): Boolean {
        val st = uiState.value
        val cur = st.teamCreateState.genesis
        if (st.isNonOwner || cur.draft == null || cur.phase == AgentGenesisPhase.CONFIRMING) return false
        if (st.wsState != WsConnState.CONNECTED) {
            setGenesisError("主机未连接，无法确认入职")
            return false
        }
        val wsPath = TeamCreateHelper.resolveTargetWorkspacePath(st.selectedWorkspaceId, st.workspaces)
        val body = AgentGenesisReducer.buildConfirmBody(
            genesisId = cur.genesisId,
            name = cur.editedName.ifBlank { cur.draft.name },
            role = cur.editedRole.ifBlank { cur.draft.role },
            greeting = cur.editedGreeting.ifBlank { cur.draft.greeting },
            engine = cur.selectedEngine.ifBlank { cur.draft.engine },
            workspacePath = wsPath,
            includeCustomSkill = cur.includeCustomSkill
        ) ?: return false
        cancelAllJobs()
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(genesis = cur.copy(phase = AgentGenesisPhase.CONFIRMING, error = "")))
        }
        if (!sendWs("agent.genesis.confirm", "", "", body)) {
            setGenesisError("主机未连接，入职确认未发出")
            return false
        }
        val gid = cur.genesisId
        activeTimeoutJob = scope.launch {
            delay(15_000L)
            uiState.update { AgentGenesisReducer.applyTimeout(it, gid, AgentGenesisPhase.CONFIRMING) }
        }
        return true
    }

    fun cancelGenesis(): Boolean {
        val st = uiState.value
        val cur = st.teamCreateState.genesis
        if (st.isNonOwner || cur.cancelling) return false
        if (st.wsState != WsConnState.CONNECTED) {
            cancelAllJobs()
            uiState.update {
                it.copy(teamCreateState = it.teamCreateState.copy(genesis = AgentGenesisUiState(sheetOpen = cur.sheetOpen, prompt = cur.prompt, selectedEngine = cur.selectedEngine, lastConfirmedThreadId = cur.lastConfirmedThreadId, lastConfirmedSeq = cur.lastConfirmedSeq)))
            }
            return true
        }
        val body = AgentGenesisReducer.buildCancelBody(cur.genesisId) ?: return false
        cancelAllJobs()
        uiState.update {
            it.copy(teamCreateState = it.teamCreateState.copy(genesis = cur.copy(cancelling = true)))
        }
        if (!sendWs("agent.genesis.cancel", "", "", body)) {
            uiState.update { it.copy(teamCreateState = it.teamCreateState.copy(genesis = cur.copy(cancelling = false))) }
            return false
        }
        activeTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update {
                val g = it.teamCreateState.genesis
                if (!g.cancelling) it else it.copy(teamCreateState = it.teamCreateState.copy(genesis = AgentGenesisUiState(sheetOpen = g.sheetOpen, prompt = g.prompt, selectedEngine = g.selectedEngine, lastConfirmedThreadId = g.lastConfirmedThreadId, lastConfirmedSeq = g.lastConfirmedSeq)))
            }
        }
        return true
    }

    private fun setGenesisError(msg: String) {
        uiState.update {
            val g = it.teamCreateState.genesis
            val nextPhase = if (g.draft != null) AgentGenesisPhase.READY else AgentGenesisPhase.ERROR
            it.copy(teamCreateState = it.teamCreateState.copy(genesis = g.copy(phase = nextPhase, error = msg)), toastMessage = msg)
        }
    }
}
