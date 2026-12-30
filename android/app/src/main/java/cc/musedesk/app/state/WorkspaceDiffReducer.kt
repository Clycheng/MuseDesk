package cc.musedesk.app.state

import cc.musedesk.app.core.WorkspaceDiffState
import cc.musedesk.app.core.parseWorkspaceCommitResult
import cc.musedesk.app.core.parseWorkspaceDiffResult
import org.json.JSONObject

/**
 * Pure protocol builders and reducers for Owner-only `workspace.diff` / `workspace.commit` (`US-03A20`).
 * Enforces Layer-4 `!isNonOwner` guard and `activeThreadId` binding so stale responses never leak across threads.
 */
object WorkspaceDiffReducer {

    const val DEFAULT_COMMIT_MESSAGE = "chore: update via MuseDesk"

    fun buildCommitBody(message: String): JSONObject {
        val clean = message.trim().ifEmpty { DEFAULT_COMMIT_MESSAGE }
        return JSONObject().put("message", clean)
    }

    fun reduceDiffResult(state: MuseDeskUiState, body: JSONObject, envThreadId: String = ""): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.diffState
        if (cur.activeThreadId.isBlank()) return EnvelopeReduction(state)
        if (envThreadId.isNotBlank() && envThreadId != cur.activeThreadId) return EnvelopeReduction(state)
        val parsed = parseWorkspaceDiffResult(body)
        val nextError = when {
            parsed.error.isNotBlank() -> parsed.error
            parsed.summary == null -> "未获取到工作区代码改动，请重试"
            else -> ""
        }
        return EnvelopeReduction(
            state.copy(
                diffState = cur.copy(
                    loading = false,
                    summary = if (nextError.isBlank()) parsed.summary else null,
                    error = nextError
                )
            )
        )
    }

    fun reduceCommitResult(state: MuseDeskUiState, body: JSONObject, envThreadId: String = ""): EnvelopeReduction {
        if (state.isNonOwner) return EnvelopeReduction(state)
        val cur = state.diffState
        if (cur.activeThreadId.isBlank()) return EnvelopeReduction(state)
        if (envThreadId.isNotBlank() && envThreadId != cur.activeThreadId) return EnvelopeReduction(state)
        val parsed = parseWorkspaceCommitResult(body)
        if (!parsed.ok) {
            val msg = parsed.error.ifBlank { "提交失败，请检查工作区状态或 Git 钩子后重试" }
            return EnvelopeReduction(
                state.copy(
                    diffState = cur.copy(committing = false, commitError = msg),
                    toastMessage = msg
                )
            )
        }
        return EnvelopeReduction(
            state.copy(
                diffState = cur.copy(
                    committing = false,
                    commitError = "",
                    commitSuccessNonce = cur.commitSuccessNonce + 1,
                    lastCommitOutput = parsed.output
                ),
                toastMessage = "代码已在主机提交"
            )
        )
    }

    fun applyLoadTimeout(state: MuseDeskUiState, expectedThreadId: String): MuseDeskUiState {
        val cur = state.diffState
        if (!cur.loading || cur.activeThreadId != expectedThreadId) return state
        return state.copy(
            diffState = cur.copy(
                loading = false,
                error = "获取代码改动超时，请检查主机连接后重试"
            )
        )
    }

    fun applyCommitTimeout(state: MuseDeskUiState, expectedThreadId: String): MuseDeskUiState {
        val cur = state.diffState
        if (!cur.committing || cur.activeThreadId != expectedThreadId) return state
        val msg = "代码提交超时，请刷新工作区确认是否已落盘"
        return state.copy(
            diffState = cur.copy(committing = false, commitError = msg),
            toastMessage = msg
        )
    }

    fun clearAll(): WorkspaceDiffState = WorkspaceDiffState()

    fun clearOnDisconnect(state: MuseDeskUiState): WorkspaceDiffState {
        val cur = state.diffState
        if (cur.activeThreadId.isBlank() && !cur.loading && !cur.committing) return cur
        return WorkspaceDiffState()
    }
}
