package cc.musedesk.app.state

import cc.musedesk.app.core.OrgGovernanceUiState
import cc.musedesk.app.core.WsConnState
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Owner-only coordinator for `factpack.get` & `org.whitelist.list/set` (`US-03A45`). */
class OrgGovernanceActions(
    private val scope: CoroutineScope,
    private val sendWs: (String, String, String, JSONObject) -> Boolean,
    private val uiState: MutableStateFlow<MuseDeskUiState>
) {
    private var factJob: Job? = null
    private var listJob: Job? = null
    private var setJob: Job? = null

    private fun updateGov(toast: String? = null, block: (OrgGovernanceUiState) -> OrgGovernanceUiState) {
        uiState.update { st ->
            st.copy(teamCreateState = st.teamCreateState.copy(orgGov = block(st.teamCreateState.orgGov)), toastMessage = toast ?: st.toastMessage)
        }
    }

    fun cancelAllJobs() {
        factJob?.cancel(); factJob = null
        listJob?.cancel(); listJob = null
        setJob?.cancel(); setJob = null
    }

    fun onSettled(type: String) {
        val cur = uiState.value.teamCreateState.orgGov
        when (type) {
            "factpack.result" -> if (!cur.factLoading) { factJob?.cancel(); factJob = null }
            "org.whitelist.list.result" -> if (!cur.whitelistLoading) { listJob?.cancel(); listJob = null }
            "org.whitelist.set.result" -> { setJob?.cancel(); setJob = null }
        }
    }

    fun openCenter(selectedWorkspaceId: String): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        val wsId = WorkspaceTaskReducer.normalizeTaskWorkspaceId(selectedWorkspaceId)
        val switched = st.teamCreateState.orgGov.workspaceId != wsId
        if (switched) cancelAllJobs()
        updateGov { cur ->
            cur.copy(
                sheetOpen = true, workspaceId = wsId,
                factPack = if (switched) null else cur.factPack,
                activeFactRequestId = if (switched) "" else cur.activeFactRequestId,
                factError = "", rules = if (switched) emptyList() else cur.rules, whitelistError = ""
            )
        }
        return requestFactPack(wsId) or requestWhitelist(wsId)
    }

    fun closeCenter() {
        cancelAllJobs()
        updateGov { it.copy(sheetOpen = false, factLoading = false, activeFactRequestId = "", whitelistLoading = false, whitelistSaving = false) }
    }

    fun selectTab(tab: String) { updateGov { it.copy(activeTab = if (tab == "whitelist") "whitelist" else "factpack") } }

    fun refreshFactPack(): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        return requestFactPack(st.teamCreateState.orgGov.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) })
    }

    fun refreshWhitelist(): Boolean {
        val st = uiState.value
        if (st.isNonOwner) return false
        return requestWhitelist(st.teamCreateState.orgGov.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) })
    }

    fun addWhitelistRule(sourceThreadId: String, targetThreadId: String): Boolean {
        val st = uiState.value
        val cur = st.teamCreateState.orgGov
        if (st.isNonOwner || cur.whitelistSaving) return false
        val src = sourceThreadId.trim()
        val dst = targetThreadId.trim()
        if (src.isEmpty() || dst.isEmpty() || src == dst) { setWhitelistError("请选择两个不同的同空间会话"); return false }
        if (cur.rules.any { it.sourceThreadId == src && it.targetThreadId == dst }) { setWhitelistError("该中继白名单规则已存在"); return false }
        val wsId = cur.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        val allowed = WorkspaceTaskReducer.filterThreadsForWorkspace(st, wsId).map { it.id }.toSet()
        val body = OrgGovernanceReducer.buildWhitelistSetBody(wsId, src, dst, allow = true, allowedThreadIds = allowed)
        if (body == null) { setWhitelistError("仅允许添加当前隔离空间内的不同会话"); return false }
        return sendWhitelistSet(body)
    }

    fun removeWhitelistRule(sourceThreadId: String, targetThreadId: String): Boolean {
        val st = uiState.value
        val cur = st.teamCreateState.orgGov
        if (st.isNonOwner || cur.whitelistSaving) return false
        val wsId = cur.workspaceId.ifBlank { WorkspaceTaskReducer.normalizeTaskWorkspaceId(st.selectedWorkspaceId) }
        val body = OrgGovernanceReducer.buildWhitelistSetBody(wsId, sourceThreadId, targetThreadId, allow = false) ?: return false
        return sendWhitelistSet(body)
    }

    private fun requestFactPack(wsId: String): Boolean {
        val st = uiState.value
        factJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) { setFactError("主机未连接，无法拉取组织事实包"); return false }
        val reqId = "fp_${UUID.randomUUID().toString().take(10)}"
        val body = OrgGovernanceReducer.buildFactPackGetBody(wsId, reqId) ?: return false
        updateGov { it.copy(workspaceId = wsId, factLoading = true, activeFactRequestId = reqId, factError = "") }
        if (!sendWs("factpack.get", "", "", body)) { setFactError("主机未连接，事实包请求未发出"); return false }
        factJob = scope.launch { delay(10_000L); uiState.update { OrgGovernanceReducer.applyTimeout(it, "fact", reqId) } }
        return true
    }

    private fun requestWhitelist(wsId: String): Boolean {
        val st = uiState.value
        listJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) { setWhitelistError("主机未连接，无法拉取跨群白名单"); return false }
        updateGov { it.copy(workspaceId = wsId, whitelistLoading = true, whitelistError = "") }
        if (!sendWs("org.whitelist.list", "", "", OrgGovernanceReducer.buildWhitelistListBody(wsId))) {
            setWhitelistError("主机未连接，白名单请求未发出")
            return false
        }
        listJob = scope.launch { delay(10_000L); uiState.update { OrgGovernanceReducer.applyTimeout(it, "list") } }
        return true
    }

    private fun sendWhitelistSet(body: JSONObject): Boolean {
        val st = uiState.value
        setJob?.cancel()
        if (st.wsState != WsConnState.CONNECTED) { setWhitelistError("主机未连接，无法更新白名单"); return false }
        updateGov { it.copy(whitelistSaving = true, whitelistError = "") }
        if (!sendWs("org.whitelist.set", "", "", body)) { setWhitelistError("主机未连接，更新请求未发出"); return false }
        setJob = scope.launch { delay(10_000L); uiState.update { OrgGovernanceReducer.applyTimeout(it, "set") } }
        return true
    }

    private fun setFactError(msg: String) {
        updateGov(msg) { it.copy(factLoading = false, activeFactRequestId = "", factError = msg) }
    }

    private fun setWhitelistError(msg: String) {
        updateGov(msg) { it.copy(whitelistLoading = false, whitelistSaving = false, whitelistError = msg) }
    }
}
