package cc.musedesk.app.state

import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.AgentGenesisUiState
import cc.musedesk.app.core.GENESIS_MAX_PROMPT_CHARS
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.isValidGenesisId
import cc.musedesk.app.core.parseGenesisEventPayload
import org.json.JSONArray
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

    fun buildStartBody(genesisId: String, prompt: String, engine: String = "", fileIds: List<String> = emptyList()): JSONObject? {
        val cleanId = genesisId.trim()
        val cleanPrompt = prompt.trim().take(GENESIS_MAX_PROMPT_CHARS)
        val cleanFiles = fileIds.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        if (!isValidGenesisId(cleanId) || (cleanPrompt.isEmpty() && cleanFiles.isEmpty())) return null
        val obj = JSONObject()
            .put("genesisId", cleanId)
            .put("mode", "create")
            .put("prompt", cleanPrompt)
            .put("engine", engine.trim().lowercase())
            .put("locale", "zh-CN")
        if (cleanFiles.isNotEmpty()) {
            val arr = JSONArray()
            cleanFiles.forEach { arr.put(it) }
            obj.put("fileIds", arr)
        }
        return obj
    }

    fun buildConfirmBody(
        genesisId: String,
        name: String,
        role: String,
        greeting: String,
        engine: String,
        workspacePath: String,
        includeCustomSkill: Boolean
    ): JSONObject? {
        val cleanId = genesisId.trim()
        if (!isValidGenesisId(cleanId)) return null
        return JSONObject()
            .put("genesisId", cleanId)
            .put("name", name.trim())
            .put("role", role.trim())
            .put("greeting", greeting.trim())
            .put("engine", engine.trim().lowercase())
            .put("workspacePath", workspacePath.trim().ifEmpty { ProtocolParser.GENERAL_WORKSPACE_ID })
            .put("includeCustomSkill", includeCustomSkill)
    }

    fun buildCancelBody(genesisId: String): JSONObject? {
        val cleanId = genesisId.trim()
        if (cleanId.isNotEmpty() && !isValidGenesisId(cleanId)) return null
        return JSONObject().put("genesisId", cleanId)
    }

    fun reduceGenesisEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "agent.genesis.event" -> reduceGenesisEvent(state, body)
            "agent.genesis.confirmed" -> reduceGenesisConfirmed(state, body)
            "agent.genesis.cancelled" -> reduceGenesisCancelled(state, body)
            "agent.genesis.uploadAck" -> reduceGenesisUploadAck(state, body)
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
        val ok = body.optBoolean("ok", false)
        if (!ok) {
            val err = body.optString("error", "").trim().ifBlank { "确认入职失败，请重试" }
            val next = cur.copy(
                phase = if (cur.draft != null) AgentGenesisPhase.READY else AgentGenesisPhase.ERROR,
                error = err
            )
            return EnvelopeReduction(
                state.copy(
                    teamCreateState = state.teamCreateState.copy(genesis = next),
                    toastMessage = err
                )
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

    private fun reduceGenesisCancelled(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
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

    private fun reduceGenesisUploadAck(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.genesis
        val ack = GenesisUploadHelper.parseUploadAck(body)
        if (cur.genesisId.isBlank() || ack.genesisId != cur.genesisId || ack.fileId.isBlank()) {
            return EnvelopeReduction(state)
        }
        val nextFiles = if (!ack.ok) {
            cur.uploadedFiles.filterNot { it.fileId == ack.fileId && !it.done }
        } else {
            cur.uploadedFiles.map { item ->
                if (item.fileId != ack.fileId) item
                else item.copy(receivedBytes = maxOf(item.receivedBytes, ack.receivedBytes), done = item.done || ack.done, error = "")
            }
        }
        val err = if (ack.ok) "" else ack.error.ifBlank { "资料分片上传失败，请重试" }
        val next = cur.copy(
            uploadedFiles = nextFiles,
            uploading = if (!ack.ok || ack.done) false else cur.uploading,
            uploadError = err,
            lastAckedFileId = ack.fileId,
            lastAckedChunkIndex = ack.chunkIndex,
            lastAckOk = ack.ok
        )
        return EnvelopeReduction(
            state.copy(
                teamCreateState = state.teamCreateState.copy(genesis = next),
                toastMessage = if (err.isNotBlank()) err else state.toastMessage
            )
        )
    }

    fun applyTimeout(state: MuseDeskUiState, expectedGenesisId: String, expectedPhase: AgentGenesisPhase): MuseDeskUiState {
        val cur = state.teamCreateState.genesis
        if (cur.phase != expectedPhase) return state
        if (expectedGenesisId.isNotBlank() && cur.genesisId != expectedGenesisId) return state
        val msg = when (expectedPhase) {
            AgentGenesisPhase.RUNNING -> "孵化响应超时，请点击重查进度或重试"
            AgentGenesisPhase.CONFIRMING -> "确认入职超时，请检查员工列表后重试"
            else -> "操作超时，请稍后重试"
        }
        val fallbackPhase = if (expectedPhase == AgentGenesisPhase.CONFIRMING && cur.draft != null) AgentGenesisPhase.READY else AgentGenesisPhase.ERROR
        return state.copy(
            teamCreateState = state.teamCreateState.copy(
                genesis = cur.copy(phase = fallbackPhase, cancelling = false, error = msg)
            ),
            toastMessage = msg
        )
    }

    fun clearOnDisconnect(cur: AgentGenesisUiState): AgentGenesisUiState {
        if (cur.phase == AgentGenesisPhase.IDLE && !cur.cancelling && !cur.uploading) return cur
        return cur.copy(
            phase = if (cur.draft != null) AgentGenesisPhase.READY else AgentGenesisPhase.IDLE,
            cancelling = false,
            uploading = false,
            uploadedFiles = cur.uploadedFiles.filter { it.done },
            uploadError = if (cur.uploading) "主机连接已断开，资料上传已中断" else cur.uploadError,
            error = if (cur.phase == AgentGenesisPhase.RUNNING || cur.phase == AgentGenesisPhase.CONFIRMING) {
                "主机连接已断开，重连后可重新打开弹窗恢复进度"
            } else cur.error
        )
    }
}
