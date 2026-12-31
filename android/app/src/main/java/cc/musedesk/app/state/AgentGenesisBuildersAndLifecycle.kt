package cc.musedesk.app.state

import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.AgentGenesisUiState
import cc.musedesk.app.core.GENESIS_MAX_PROMPT_CHARS
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.isValidGenesisId
import org.json.JSONArray
import org.json.JSONObject

internal object AgentGenesisBuildersAndLifecycle {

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

    fun reduceGenesisUploadAck(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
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
