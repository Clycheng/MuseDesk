package cc.musedesk.app.core

import org.json.JSONObject

data class WorkspaceDiffSummary(
    val branch: String = "",
    val changedFiles: List<String> = emptyList(),
    val diffText: String = ""
)

data class WorkspaceDiffState(
    val activeThreadId: String = "",
    val loading: Boolean = false,
    val committing: Boolean = false,
    val summary: WorkspaceDiffSummary? = null,
    val error: String = "",
    val commitError: String = "",
    val commitSuccessNonce: Int = 0,
    val lastCommitOutput: String = ""
) {
    val isNonGitRepo: Boolean
        get() = summary != null && summary.branch.equals("none", ignoreCase = true)

    val hasChanges: Boolean
        get() = summary != null && !isNonGitRepo && (summary.changedFiles.isNotEmpty() || summary.diffText.isNotBlank())
}

data class WorkspaceDiffResultPayload(
    val summary: WorkspaceDiffSummary?,
    val error: String
)

data class WorkspaceCommitResultPayload(
    val ok: Boolean,
    val output: String,
    val error: String
)

/**
 * Safely parses `workspace.diff.result` across all 4 Node wire shapes:
 * normal DiffSummary object, cloud-sandbox empty string + error, non-Git repo (`branch="none"`, null files),
 * and untracked-only new files (`changedFiles` non-empty with empty `diffText`).
 */
fun parseWorkspaceDiffResult(body: JSONObject): WorkspaceDiffResultPayload {
    val err = body.optString("error", "").trim()
    val diffObj = body.optJSONObject("diff")
    if (diffObj == null) {
        return WorkspaceDiffResultPayload(summary = null, error = err)
    }
    val branch = diffObj.optString("branch", "").trim()
    val filesArr = diffObj.optJSONArray("changedFiles")
    val files = buildList {
        if (filesArr != null) {
            for (i in 0 until filesArr.length()) {
                val path = filesArr.optString(i, "").trim()
                if (path.isNotEmpty()) add(path)
            }
        }
    }
    val diffText = diffObj.optString("diffText", "")
    return WorkspaceDiffResultPayload(
        summary = WorkspaceDiffSummary(branch = branch, changedFiles = files, diffText = diffText),
        error = err
    )
}

fun parseWorkspaceCommitResult(body: JSONObject): WorkspaceCommitResultPayload = WorkspaceCommitResultPayload(
    ok = body.optBoolean("ok", false),
    output = body.optString("output", "").trim(),
    error = body.optString("error", "").trim()
)

fun countDiffAdditionsAndDeletions(diffText: String): Pair<Int, Int> {
    if (diffText.isBlank()) return 0 to 0
    var added = 0
    var removed = 0
    for (line in diffText.lineSequence()) {
        when {
            line.startsWith("+") && !line.startsWith("+++") -> added += 1
            line.startsWith("-") && !line.startsWith("---") -> removed += 1
        }
    }
    return added to removed
}
