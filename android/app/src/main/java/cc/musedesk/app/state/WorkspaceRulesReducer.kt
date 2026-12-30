package cc.musedesk.app.state

import cc.musedesk.app.core.WorkspaceRulesState
import cc.musedesk.app.core.effectiveRulesWorkspaceId
import cc.musedesk.app.core.parseWorkspaceRulesResult
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for `workspace.rules.*` (`US-03A22`).
 * Enforces Layer-4 `!state.isSharedMember` guard (allows Owner & `isolated_tenant`, blocks `shared_scope`)
 * and `activeWorkspaceId` matching to prevent cross-workspace response leaks.
 */
object WorkspaceRulesReducer {

    fun isRulesEnvelope(type: String): Boolean = when (type) {
        "workspace.rules.list.result",
        "workspace.rules.upsert.result",
        "workspace.rules.setStatus.result",
        "workspace.rules.delete.result" -> true
        else -> false
    }

    fun buildListBody(workspaceId: String): JSONObject = JSONObject()
        .put("workspaceId", effectiveRulesWorkspaceId(workspaceId))

    fun buildUpsertBody(workspaceId: String, id: String, content: String): JSONObject = JSONObject()
        .put("workspaceId", effectiveRulesWorkspaceId(workspaceId))
        .put("content", content.trim())
        .put("locked", true)
        .apply { if (id.isNotBlank()) put("id", id.trim()) }

    fun buildSetStatusBody(workspaceId: String, id: String, status: String): JSONObject = JSONObject()
        .put("workspaceId", effectiveRulesWorkspaceId(workspaceId))
        .put("id", id.trim())
        .put("status", status.trim().lowercase())

    fun buildDeleteBody(workspaceId: String, id: String): JSONObject = JSONObject()
        .put("workspaceId", effectiveRulesWorkspaceId(workspaceId))
        .put("id", id.trim())

    fun reduceRulesEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isSharedMember) return EnvelopeReduction(state)
        val cur = state.rulesState
        if (cur.activeWorkspaceId.isBlank()) return EnvelopeReduction(state)
        val parsed = parseWorkspaceRulesResult(body)
        if (parsed.workspaceId.isNotBlank() && parsed.workspaceId != cur.activeWorkspaceId) {
            return EnvelopeReduction(state)
        }
        return when (type) {
            "workspace.rules.list.result" -> {
                if (!parsed.ok) {
                    val msg = parsed.error.ifBlank { "读取工作区规矩失败，请稍后重试" }
                    EnvelopeReduction(state.copy(rulesState = cur.copy(loading = false, error = msg)))
                } else {
                    EnvelopeReduction(
                        state.copy(rulesState = cur.copy(loading = false, items = parsed.items, error = ""))
                    )
                }
            }
            "workspace.rules.upsert.result" -> {
                if (!parsed.ok) {
                    val msg = parsed.error.ifBlank { "保存规矩失败，请稍后重试" }
                    EnvelopeReduction(
                        state.copy(
                            rulesState = cur.copy(
                                saving = false,
                                items = if (parsed.items.isNotEmpty()) parsed.items else cur.items,
                                saveError = msg
                            ),
                            toastMessage = msg
                        )
                    )
                } else {
                    EnvelopeReduction(
                        state.copy(
                            rulesState = cur.copy(
                                saving = false,
                                items = parsed.items,
                                error = "",
                                saveError = "",
                                saveSuccessNonce = cur.saveSuccessNonce + 1
                            ),
                            toastMessage = "已保存工作区永久规矩"
                        )
                    )
                }
            }
            "workspace.rules.setStatus.result",
            "workspace.rules.delete.result" -> {
                if (!parsed.ok) {
                    val msg = parsed.error.ifBlank { "操作失败，请稍后重试" }
                    EnvelopeReduction(
                        state.copy(
                            rulesState = cur.copy(
                                pendingRuleIds = emptySet(),
                                items = if (parsed.items.isNotEmpty()) parsed.items else cur.items,
                                error = msg
                            ),
                            toastMessage = msg
                        )
                    )
                } else {
                    val toast = if (type == "workspace.rules.delete.result") "已删除工作区规矩" else "已更新规矩状态"
                    EnvelopeReduction(
                        state.copy(
                            rulesState = cur.copy(pendingRuleIds = emptySet(), items = parsed.items, error = ""),
                            toastMessage = toast
                        )
                    )
                }
            }
            else -> EnvelopeReduction(state)
        }
    }

    fun applyLoadTimeout(state: MuseDeskUiState, expectedWsId: String): MuseDeskUiState {
        val cur = state.rulesState
        if (!cur.loading || cur.activeWorkspaceId != expectedWsId) return state
        return state.copy(rulesState = cur.copy(loading = false, error = "加载工作区规矩超时，请检查主机连接后重试"))
    }

    fun applySaveTimeout(state: MuseDeskUiState, expectedWsId: String): MuseDeskUiState {
        val cur = state.rulesState
        if (!cur.saving || cur.activeWorkspaceId != expectedWsId) return state
        val msg = "保存规矩超时，请检查主机连接后重试"
        return state.copy(rulesState = cur.copy(saving = false, saveError = msg), toastMessage = msg)
    }

    fun clearAll(): WorkspaceRulesState = WorkspaceRulesState()

    fun clearOnDisconnect(state: MuseDeskUiState): WorkspaceRulesState {
        val cur = state.rulesState
        if (cur.activeWorkspaceId.isBlank() && !cur.loading && !cur.saving && cur.pendingRuleIds.isEmpty()) return cur
        return WorkspaceRulesState()
    }
}
