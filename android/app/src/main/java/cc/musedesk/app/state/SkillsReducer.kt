package cc.musedesk.app.state

import cc.musedesk.app.core.SkillItem
import cc.musedesk.app.core.SkillsLibraryState
import cc.musedesk.app.core.parseSkillSyncResult
import cc.musedesk.app.core.parseSkillsArray
import org.json.JSONObject

/**
 * Pure Owner-only (`!state.isNonOwner`) payload builders and reducers for
 * `host.state.skills` / `skills.updated` / `skill.sync` (`US-03A28`).
 */
object SkillsReducer {

    fun buildToggleBody(name: String, enabled: Boolean): JSONObject =
        JSONObject().put("action", "toggle").put("name", name.trim()).put("enabled", enabled)

    fun buildRemoveBody(name: String): JSONObject =
        JSONObject().put("action", "remove").put("name", name.trim())

    fun reduceHostStateSkills(current: SkillsLibraryState, incoming: List<SkillItem>, isNonOwner: Boolean): SkillsLibraryState {
        if (isNonOwner) return SkillsLibraryState()
        return current.copy(
            loaded = true,
            refreshing = false,
            skills = incoming,
            pendingSkillNames = emptySet(),
            error = ""
        )
    }

    fun reduceSkillsEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "skills.updated" -> reduceSkillsUpdated(state, body)
            "skill.sync.result" -> reduceSyncResult(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    fun reduceSkillsUpdated(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val parsed = parseSkillsArray(body.optJSONArray("skills"))
        return EnvelopeReduction(
            state.copy(
                skillsState = state.skillsState.copy(
                    loaded = true,
                    refreshing = false,
                    skills = parsed,
                    pendingSkillNames = emptySet(),
                    error = ""
                )
            )
        )
    }

    fun reduceSyncResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val res = parseSkillSyncResult(body)
        val cur = state.skillsState
        val nextPending = if (res.name.isNotEmpty()) cur.pendingSkillNames - res.name else emptySet()
        if (!res.ok) {
            val msg = res.error.ifBlank { "技能操作失败，请稍后重试" }
            return EnvelopeReduction(
                state.copy(
                    skillsState = cur.copy(pendingSkillNames = nextPending, error = msg),
                    toastMessage = msg
                )
            )
        }
        val nextSkills = when (res.action) {
            "toggle" -> if (res.name.isNotEmpty() && res.enabled != null) {
                cur.skills.map { if (it.name == res.name) it.copy(enabled = res.enabled) else it }
            } else cur.skills
            "remove", "delete" -> if (res.name.isNotEmpty()) cur.skills.filterNot { it.name == res.name && !it.isReadonly } else cur.skills
            else -> cur.skills
        }
        val toast = when (res.action) {
            "toggle" -> if (res.enabled == true) "已启用技能 ${res.name}" else "已停用技能 ${res.name}"
            "remove", "delete" -> "已卸载技能 ${res.name}"
            else -> state.toastMessage
        }
        return EnvelopeReduction(
            state.copy(
                skillsState = cur.copy(skills = nextSkills, pendingSkillNames = nextPending, error = ""),
                toastMessage = toast
            )
        )
    }

    fun applyPendingTimeout(state: MuseDeskUiState, name: String): MuseDeskUiState {
        val cur = state.skillsState
        if (!cur.pendingSkillNames.contains(name)) return state
        val msg = "技能操作超时，请检查主机连接后重试"
        return state.copy(
            skillsState = cur.copy(pendingSkillNames = cur.pendingSkillNames - name, error = msg),
            toastMessage = msg
        )
    }

    fun applyRefreshTimeout(state: MuseDeskUiState): MuseDeskUiState {
        val cur = state.skillsState
        if (!cur.refreshing) return state
        return state.copy(skillsState = cur.copy(refreshing = false, error = "刷新技能列表超时，请稍后重试"))
    }

    fun clearTransient(cur: SkillsLibraryState): SkillsLibraryState =
        cur.copy(refreshing = false, pendingSkillNames = emptySet(), error = "")

    fun clearAll(): SkillsLibraryState = SkillsLibraryState()
}
