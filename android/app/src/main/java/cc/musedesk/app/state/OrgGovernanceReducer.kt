package cc.musedesk.app.state

import cc.musedesk.app.core.OrgGovernanceUiState
import cc.musedesk.app.core.parseFactPackResult
import cc.musedesk.app.core.parseWhitelistListResult
import cc.musedesk.app.core.parseWhitelistUpdated
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for Owner-only `factpack.get` & `org.whitelist.list/set` (`US-03A45`).
 * Layer-4 guard: `!state.isNonOwner` (blocks both `shared_scope` and `isolated_tenant`).
 * Enforces `requestId` + `factPack.workspaceId` dual gating and same-workspace non-self-loop relay rules.
 */
object OrgGovernanceReducer {

    private fun normWs(wsId: String): String = WorkspaceTaskReducer.normalizeTaskWorkspaceId(wsId)

    private fun withGov(state: MuseDeskUiState, gov: OrgGovernanceUiState, toast: String? = null): EnvelopeReduction =
        EnvelopeReduction(
            state.copy(
                teamCreateState = state.teamCreateState.copy(orgGov = gov),
                toastMessage = toast ?: state.toastMessage
            )
        )

    fun isOrgGovEnvelope(type: String): Boolean =
        type == "factpack.result" ||
            type == "org.whitelist.list.result" ||
            type == "org.whitelist.updated" ||
            type == "org.whitelist.set.result"

    fun buildFactPackGetBody(workspaceId: String, requestId: String): JSONObject? {
        val cleanReq = requestId.trim()
        if (cleanReq.isEmpty()) return null
        return JSONObject()
            .put("workspaceId", normWs(workspaceId))
            .put("requestId", cleanReq)
    }

    fun buildWhitelistListBody(workspaceId: String): JSONObject =
        JSONObject().put("workspaceId", normWs(workspaceId))

    fun buildWhitelistSetBody(
        workspaceId: String,
        sourceThreadId: String,
        targetThreadId: String,
        allow: Boolean,
        allowedThreadIds: Set<String>? = null
    ): JSONObject? {
        val src = sourceThreadId.trim()
        val dst = targetThreadId.trim()
        if (src.isEmpty() || dst.isEmpty() || src == dst) return null
        if (allowedThreadIds != null && (src !in allowedThreadIds || dst !in allowedThreadIds)) return null
        return JSONObject()
            .put("workspaceId", normWs(workspaceId))
            .put("sourceThreadId", src)
            .put("targetThreadId", dst)
            .put("allow", allow)
    }

    fun reduceOrgGovEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        return when (type) {
            "factpack.result" -> reduceFactPackResult(state, body)
            "org.whitelist.list.result" -> reduceWhitelistListResult(state, body)
            "org.whitelist.updated" -> reduceWhitelistUpdated(state, body)
            "org.whitelist.set.result" -> reduceWhitelistSetResult(state, body)
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceFactPackResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.orgGov
        val parsed = parseFactPackResult(body)
        if (cur.activeFactRequestId.isBlank() || parsed.requestId != cur.activeFactRequestId) {
            return EnvelopeReduction(state)
        }
        if (!parsed.ok || parsed.factPack == null) {
            val err = parsed.error.ifBlank { "拉取组织事实包失败，请重试" }
            return withGov(state, cur.copy(factLoading = false, activeFactRequestId = "", factError = err), err)
        }
        val expectedWs = cur.workspaceId.ifBlank { normWs(state.selectedWorkspaceId) }
        if (normWs(parsed.factPack.workspaceId) != expectedWs) return EnvelopeReduction(state)
        return withGov(
            state,
            cur.copy(
                workspaceId = expectedWs,
                factLoading = false,
                activeFactRequestId = "",
                factPack = parsed.factPack,
                factError = ""
            )
        )
    }

    private fun reduceWhitelistListResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.orgGov
        val parsed = parseWhitelistListResult(body)
        val activeWs = cur.workspaceId.ifBlank { normWs(state.selectedWorkspaceId) }
        if (parsed.workspaceId.isNotBlank() && normWs(parsed.workspaceId) != activeWs) {
            return EnvelopeReduction(state)
        }
        if (!parsed.ok) {
            val err = parsed.error.ifBlank { "拉取跨群白名单失败，请重试" }
            return withGov(state, cur.copy(whitelistLoading = false, whitelistError = err), err)
        }
        val resolvedWs = normWs(parsed.workspaceId.ifBlank { activeWs })
        val scopedRules = parsed.rules.filter { normWs(it.workspaceId) == resolvedWs }
        return withGov(
            state,
            cur.copy(workspaceId = resolvedWs, whitelistLoading = false, rules = scopedRules, whitelistError = "")
        )
    }

    private fun reduceWhitelistUpdated(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.orgGov
        if (!cur.sheetOpen && !cur.whitelistSaving && cur.rules.isEmpty()) return EnvelopeReduction(state)
        val parsed = parseWhitelistUpdated(body)
        if (parsed.workspaceId.isBlank()) return EnvelopeReduction(state)
        val activeWs = cur.workspaceId.ifBlank { normWs(state.selectedWorkspaceId) }
        if (normWs(parsed.workspaceId) != activeWs) return EnvelopeReduction(state)
        val scopedRules = parsed.rules.filter { normWs(it.workspaceId) == activeWs }
        return withGov(state, cur.copy(rules = scopedRules, whitelistError = ""))
    }

    private fun reduceWhitelistSetResult(state: MuseDeskUiState, body: JSONObject): EnvelopeReduction {
        val cur = state.teamCreateState.orgGov
        if (!body.optBoolean("ok", false)) {
            val err = body.optString("error", "").trim().ifBlank { "更新跨群白名单失败，请重试" }
            return withGov(state, cur.copy(whitelistSaving = false, whitelistError = err), err)
        }
        return withGov(state, cur.copy(whitelistSaving = false, whitelistError = ""), "白名单规则已更新")
    }

    fun applyTimeout(state: MuseDeskUiState, kind: String, expectedRequestId: String = ""): MuseDeskUiState {
        val cur = state.teamCreateState.orgGov
        val active = when (kind) {
            "fact" -> cur.factLoading && (expectedRequestId.isEmpty() || cur.activeFactRequestId == expectedRequestId)
            "list" -> cur.whitelistLoading
            "set" -> cur.whitelistSaving
            else -> false
        }
        if (!active) return state
        val msg = when (kind) {
            "fact" -> "加载组织事实包超时，请检查主机连接后重试"
            "set" -> "更新白名单超时，请刷新列表确认状态"
            else -> "加载跨群白名单超时，请检查主机连接后重试"
        }
        return withGov(
            state,
            cur.copy(
                factLoading = if (kind == "fact") false else cur.factLoading,
                activeFactRequestId = if (kind == "fact") "" else cur.activeFactRequestId,
                factError = if (kind == "fact") msg else cur.factError,
                whitelistLoading = if (kind == "list") false else cur.whitelistLoading,
                whitelistSaving = if (kind == "set") false else cur.whitelistSaving,
                whitelistError = if (kind != "fact") msg else cur.whitelistError
            ),
            msg
        ).state
    }

    fun clearOnDisconnect(cur: OrgGovernanceUiState): OrgGovernanceUiState {
        if (!cur.factLoading && !cur.whitelistLoading && !cur.whitelistSaving) return cur
        val msg = "主机连接已断开，请重连后刷新"
        return cur.copy(
            factLoading = false,
            activeFactRequestId = "",
            factError = if (cur.factLoading) msg else cur.factError,
            whitelistLoading = false,
            whitelistSaving = false,
            whitelistError = if (cur.whitelistLoading || cur.whitelistSaving) msg else cur.whitelistError
        )
    }
}
