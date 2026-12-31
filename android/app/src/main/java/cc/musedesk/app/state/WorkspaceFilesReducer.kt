package cc.musedesk.app.state

import cc.musedesk.app.core.WorkspaceFilesState
import cc.musedesk.app.core.deriveParentPath
import cc.musedesk.app.core.parseFsListResult
import cc.musedesk.app.core.parseFsReadFileResult
import org.json.JSONObject

/**
 * Pure protocol builders and state reducers for `fs.list` / `fs.readFile` (`US-03A23`).
 * Enforces Layer-4 `!state.isSharedMember` guard (allows Owner & `isolated_tenant`, blocks `shared_scope`),
 * `sheetOpen` guard for `fs.list.result`, and `activeReadRequestId` guard for `fs.readFile.result`.
 */
object WorkspaceFilesReducer {

    fun isFilesEnvelope(type: String): Boolean =
        type == "fs.list.result" ||
            type == "fs.readFile.result" ||
            type == "fs.shortcuts.result" ||
            type == "fs.readImage.result" ||
            type == "attachment.read.result" ||
            type == "message.steps.result" ||
            WorkspaceUploadReducer.isUploadEnvelope(type) ||
            AgentGenesisReducer.isGenesisEnvelope(type) ||
            WorkspaceTaskReducer.isTaskEnvelope(type) ||
            DraftPlanReducer.isDraftEnvelope(type) ||
            EvalCenterReducer.isEvalEnvelope(type) ||
            OrgGovernanceReducer.isOrgGovEnvelope(type)

    fun buildListBody(path: String, workspacePath: String, showHidden: Boolean): JSONObject = JSONObject()
        .put("path", path.trim())
        .put("workspacePath", workspacePath.trim())
        .put("showHidden", showHidden)

    fun buildReadFileBody(path: String, requestId: String): JSONObject = JSONObject()
        .put("path", path.trim())
        .put("requestId", requestId.trim())

    fun reduceFilesEnvelope(state: MuseDeskUiState, type: String, body: JSONObject): EnvelopeReduction {
        if (state.isSharedMember) return EnvelopeReduction(state)
        val cur = state.filesState
        if (!cur.sheetOpen) return EnvelopeReduction(state)
        return when (type) {
            "fs.list.result" -> reduceListResult(state, cur, body)
            "fs.readFile.result" -> reduceReadFileResult(state, cur, body)
            "fs.shortcuts.result" -> reduceShortcutsResult(state, cur, body)
            else -> EnvelopeReduction(state)
        }
    }

    private fun reduceShortcutsResult(state: MuseDeskUiState, cur: WorkspaceFilesState, body: JSONObject): EnvelopeReduction {
        val parsed = parseFsListResult(body)
        if (!parsed.ok || parsed.shortcuts.isEmpty()) return EnvelopeReduction(state)
        return EnvelopeReduction(state.copy(filesState = cur.copy(shortcuts = parsed.shortcuts)))
    }

    private fun reduceListResult(
        state: MuseDeskUiState,
        cur: WorkspaceFilesState,
        body: JSONObject
    ): EnvelopeReduction {
        val parsed = parseFsListResult(body)
        if (!parsed.ok) {
            val msg = parsed.error.ifBlank { "读取目录失败，请检查路径或主机连接" }
            return EnvelopeReduction(
                state.copy(
                    filesState = cur.copy(
                        loading = false,
                        shortcuts = if (parsed.shortcuts.isNotEmpty()) parsed.shortcuts else cur.shortcuts,
                        listError = msg
                    )
                )
            )
        }
        val resolvedPath = parsed.path.ifBlank { cur.currentPath }
        val resolvedParent = when {
            parsed.parentPath.isNotBlank() -> parsed.parentPath
            cur.workspaceRootPath.isNotBlank() && resolvedPath.trimEnd('/', '\\') == cur.workspaceRootPath.trimEnd('/', '\\') -> ""
            else -> deriveParentPath(resolvedPath)
        }
        return EnvelopeReduction(
            state.copy(
                filesState = cur.copy(
                    loading = false,
                    currentPath = resolvedPath,
                    parentPath = resolvedParent,
                    truncated = parsed.truncated,
                    shortcuts = if (parsed.shortcuts.isNotEmpty()) parsed.shortcuts else cur.shortcuts,
                    entries = parsed.entries,
                    listError = ""
                )
            )
        )
    }

    private fun reduceReadFileResult(
        state: MuseDeskUiState,
        cur: WorkspaceFilesState,
        body: JSONObject
    ): EnvelopeReduction {
        val parsed = parseFsReadFileResult(body)
        if (cur.activeReadRequestId.isBlank() || parsed.requestId != cur.activeReadRequestId) {
            return EnvelopeReduction(state)
        }
        if (!parsed.ok) {
            val msg = parsed.error.ifBlank { "读取文件失败，请稍后重试" }
            return EnvelopeReduction(
                state.copy(filesState = cur.copy(reading = false, previewContent = "", readError = msg))
            )
        }
        if (parsed.chunked || parsed.isText == false || parsed.textContent.contains('\u0000')) {
            return EnvelopeReduction(
                state.copy(
                    filesState = cur.copy(
                        reading = false,
                        previewContent = "",
                        readError = "该文件为二进制或超大文件，暂不支持手机端文本预览"
                    )
                )
            )
        }
        return EnvelopeReduction(
            state.copy(
                filesState = cur.copy(
                    reading = false,
                    previewName = parsed.name.ifBlank { cur.previewName },
                    previewExt = parsed.ext.ifBlank { cur.previewExt },
                    previewSize = if (parsed.size > 0L) parsed.size else cur.previewSize,
                    previewContent = parsed.textContent,
                    readError = ""
                )
            )
        )
    }

    fun applyListTimeout(state: MuseDeskUiState): MuseDeskUiState {
        val cur = state.filesState
        if (!cur.sheetOpen || !cur.loading) return state
        return state.copy(filesState = cur.copy(loading = false, listError = "读取目录超时，请检查主机连接后重试"))
    }

    fun applyReadTimeout(state: MuseDeskUiState, requestId: String): MuseDeskUiState {
        val cur = state.filesState
        if (!cur.sheetOpen || !cur.reading || cur.activeReadRequestId != requestId) return state
        return state.copy(filesState = cur.copy(reading = false, readError = "读取文件超时，请检查主机连接后重试"))
    }

    fun clearAll(): WorkspaceFilesState = WorkspaceFilesState()

    fun clearOnDisconnect(state: MuseDeskUiState): WorkspaceFilesState {
        val cur = state.filesState
        val clearedSteps = MediaAndStepsReducer.clearInFlightSteps(cur.messageSteps)
        val clearedUpload = WorkspaceUploadReducer.clearOnDisconnect(cur.upload)
        if (!cur.sheetOpen && !cur.loading && !cur.reading && !cur.imagePreview.open && cur.imagePreview.dataUrl.isEmpty() && clearedSteps == cur.messageSteps && clearedUpload == cur.upload) {
            return cur
        }
        return WorkspaceFilesState(messageSteps = clearedSteps, upload = clearedUpload)
    }
}
