package cc.musedesk.app.state

import cc.musedesk.app.core.SkillItem
import cc.musedesk.app.core.SkillsSheetActions
import cc.musedesk.app.core.WsConnState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Owner-only (`!state.isNonOwner`) coordinator for `skill.sync` (`toggle`/`remove`)
 * and `host.sync` refresh fallback (`US-03A28`).
 */
class SkillsActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var refreshTimeoutJob: Job? = null
    private val pendingJobs = LinkedHashMap<String, Job>()

    fun cancelAllJobs() {
        refreshTimeoutJob?.cancel(); refreshTimeoutJob = null
        pendingJobs.values.forEach { it.cancel() }
        pendingJobs.clear()
        uiState.update { it.copy(skillsState = SkillsReducer.clearTransient(it.skillsState)) }
    }

    fun refreshSkills(): Boolean {
        val st = uiState.value
        if (st.isNonOwner || st.skillsState.refreshing) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(skillsState = it.skillsState.copy(refreshing = false, error = "主机未连接，无法刷新技能库")) }
            return false
        }
        if (!sendWs("host.sync", "", "", JSONObject())) {
            uiState.update { it.copy(skillsState = it.skillsState.copy(refreshing = false, error = "主机未连接，刷新请求未发出")) }
            return false
        }
        refreshTimeoutJob?.cancel()
        uiState.update { it.copy(skillsState = it.skillsState.copy(refreshing = true, error = "")) }
        refreshTimeoutJob = scope.launch {
            delay(10_000L)
            uiState.update { SkillsReducer.applyRefreshTimeout(it) }
        }
        return true
    }

    fun toggleSkill(name: String, enabled: Boolean): Boolean {
        val st = uiState.value
        val cleanName = name.trim()
        if (st.isNonOwner || cleanName.isEmpty() || st.skillsState.pendingSkillNames.contains(cleanName)) return false
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法切换技能状态") }
            return false
        }
        if (!sendWs("skill.sync", "", "", SkillsReducer.buildToggleBody(cleanName, enabled))) {
            uiState.update { it.copy(toastMessage = "主机未连接，切换请求未发出") }
            return false
        }
        markPendingWithTimeout(cleanName)
        return true
    }

    fun removeSkill(skill: SkillItem): Boolean {
        val st = uiState.value
        val cleanName = skill.name.trim()
        if (st.isNonOwner || cleanName.isEmpty() || st.skillsState.pendingSkillNames.contains(cleanName)) return false
        if (skill.isReadonly) {
            uiState.update { it.copy(toastMessage = "官方内置只读技能不支持卸载，可关闭开关停用") }
            return false
        }
        if (st.wsState != WsConnState.CONNECTED) {
            uiState.update { it.copy(toastMessage = "主机未连接，无法卸载技能") }
            return false
        }
        if (!sendWs("skill.sync", "", "", SkillsReducer.buildRemoveBody(cleanName))) {
            uiState.update { it.copy(toastMessage = "主机未连接，卸载请求未发出") }
            return false
        }
        markPendingWithTimeout(cleanName)
        return true
    }

    private fun markPendingWithTimeout(cleanName: String) {
        pendingJobs.remove(cleanName)?.cancel()
        uiState.update {
            it.copy(skillsState = it.skillsState.copy(pendingSkillNames = it.skillsState.pendingSkillNames + cleanName, error = ""))
        }
        pendingJobs[cleanName] = scope.launch {
            delay(10_000L)
            uiState.update { SkillsReducer.applyPendingTimeout(it, cleanName) }
        }
    }

    fun closeSheet() {
        cancelAllJobs()
    }

    fun asSheetActions(): SkillsSheetActions = SkillsSheetActions(
        onRefresh = { refreshSkills() },
        onToggle = { n, en -> toggleSkill(n, en) },
        onRemove = { sk -> removeSkill(sk) },
        onCloseSheet = { closeSheet() }
    )
}
