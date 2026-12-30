package cc.musedesk.app

import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WorkspaceDiffState
import cc.musedesk.app.core.WorkspaceDiffSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.countDiffAdditionsAndDeletions
import cc.musedesk.app.core.parseWorkspaceDiffResult
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkspaceDiffActions
import cc.musedesk.app.state.WorkspaceDiffReducer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkspaceDiffTest {

    @Test
    fun `parseWorkspaceDiffResult handles all 4 wire shapes including sandbox string, non-git, and untracked files`() {
        val normal = parseWorkspaceDiffResult(
            JSONObject().put(
                "diff",
                JSONObject()
                    .put("branch", "main")
                    .put("changedFiles", JSONArray().put("a.kt").put("b.kt"))
                    .put("diffText", "diff --git a/a.kt b/a.kt\n--- a/a.kt\n+++ b/a.kt\n@@ -1 +1,2 @@\n-old\n+new1\n+new2")
            )
        )
        assertEquals("", normal.error)
        assertEquals("main", normal.summary?.branch)
        assertEquals(listOf("a.kt", "b.kt"), normal.summary?.changedFiles)
        assertEquals(2 to 1, countDiffAdditionsAndDeletions(normal.summary!!.diffText))

        val sandbox = parseWorkspaceDiffResult(JSONObject().put("diff", "").put("error", "云端沙箱模式已禁用本机 Git 操作"))
        assertNull(sandbox.summary)
        assertEquals("云端沙箱模式已禁用本机 Git 操作", sandbox.error)

        val nonGit = parseWorkspaceDiffResult(
            JSONObject().put("diff", JSONObject().put("branch", "none").put("changedFiles", JSONObject.NULL).put("diffText", ""))
        )
        val nonGitState = WorkspaceDiffState(activeThreadId = "th-1", summary = nonGit.summary)
        assertTrue(nonGitState.isNonGitRepo)
        assertFalse(nonGitState.hasChanges)

        val untrackedOnly = parseWorkspaceDiffResult(
            JSONObject().put("diff", JSONObject().put("branch", "feat/x").put("changedFiles", JSONArray().put("new.md")).put("diffText", ""))
        )
        val untrackedState = WorkspaceDiffState(activeThreadId = "th-1", summary = untrackedOnly.summary)
        assertFalse(untrackedState.isNonGitRepo)
        assertTrue(untrackedState.hasChanges)
    }

    @Test
    fun `stale diff and commit envelopes are ignored after sheet closes or disconnects`() {
        val closedState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            diffState = WorkspaceDiffState(activeThreadId = "")
        )
        val lateDiff = SearchAndSchedulesHelper.reduceAuxEnvelope(
            closedState,
            "workspace.diff.result",
            JSONObject().put("diff", JSONObject().put("branch", "main").put("changedFiles", JSONArray().put("x.kt")).put("diffText", "+line"))
        )!!.state
        assertNull(lateDiff.diffState.summary)

        val lateCommit = SearchAndSchedulesHelper.reduceAuxEnvelope(
            closedState,
            "workspace.commit.result",
            JSONObject().put("ok", true).put("output", "[main abc] ok")
        )!!.state
        assertEquals(0, lateCommit.diffState.commitSuccessNonce)
        assertEquals("", lateCommit.toastMessage)

        val activeState = closedState.copy(diffState = WorkspaceDiffState(activeThreadId = "th-1", loading = true))
        val wrongThreadDiff = SearchAndSchedulesHelper.reduceAuxEnvelope(
            activeState,
            "workspace.diff.result",
            JSONObject().put("diff", JSONObject().put("branch", "other").put("changedFiles", JSONArray().put("z.kt")).put("diffText", "+z")),
            envThreadId = "th-other"
        )!!.state
        assertNull(wrongThreadDiff.diffState.summary)
        assertTrue(wrongThreadDiff.diffState.loading)

        val wrongThreadCommit = SearchAndSchedulesHelper.reduceAuxEnvelope(
            activeState,
            "workspace.commit.result",
            JSONObject().put("ok", true).put("output", "other"),
            envThreadId = "th-other"
        )!!.state
        assertEquals(0, wrongThreadCommit.diffState.commitSuccessNonce)

        val matchingThreadDiff = SearchAndSchedulesHelper.reduceAuxEnvelope(
            activeState,
            "workspace.diff.result",
            JSONObject().put("diff", JSONObject().put("branch", "main").put("changedFiles", JSONArray().put("a.kt")).put("diffText", "+a")),
            envThreadId = "th-1"
        )!!.state
        assertEquals("main", matchingThreadDiff.diffState.summary?.branch)

        val disconnected = WorkspaceDiffReducer.clearOnDisconnect(activeState)
        assertEquals("", disconnected.activeThreadId)
        assertFalse(disconnected.loading)
    }

    @Test
    fun `commit lifecycle guards double-clicks, preserves draft on failure or timeout, and refreshes on success`() {
        val initial = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "owner",
            diffState = WorkspaceDiffState(
                activeThreadId = "th-1",
                summary = WorkspaceDiffSummary(branch = "main", changedFiles = listOf("a.kt"), diffText = "+hello")
            )
        )
        val sent = mutableListOf<Triple<String, String, JSONObject>>()
        val flow = MutableStateFlow(initial)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = WorkspaceDiffActions(scope, { t, tid, _, b -> sent.add(Triple(t, tid, b)); true }, flow)
            assertTrue(actions.commitDiff("th-1", "  feat: mobile commit  "))
            assertTrue(flow.value.diffState.committing)
            assertFalse(actions.commitDiff("th-1", "duplicate"))
            assertEquals(1, sent.size)
            assertEquals("workspace.commit", sent[0].first)
            assertEquals("th-1", sent[0].second)
            assertEquals("feat: mobile commit", sent[0].third.getString("message"))

            val failed = WorkspaceDiffReducer.reduceCommitResult(
                flow.value, JSONObject().put("ok", false).put("error", "pre-commit hook rejected")
            ).state
            assertFalse(failed.diffState.committing)
            assertEquals("pre-commit hook rejected", failed.diffState.commitError)
            assertEquals(0, failed.diffState.commitSuccessNonce)

            val timedOut = WorkspaceDiffReducer.applyCommitTimeout(
                failed.copy(diffState = failed.diffState.copy(committing = true)), "th-1"
            )
            assertFalse(timedOut.diffState.committing)
            assertTrue(timedOut.diffState.commitError.contains("超时"))

            val succeeded = WorkspaceDiffReducer.reduceCommitResult(
                flow.value, JSONObject().put("ok", true).put("output", "[main 1234567] feat: mobile commit")
            ).state
            assertFalse(succeeded.diffState.committing)
            assertEquals(1, succeeded.diffState.commitSuccessNonce)
            assertEquals("代码已在主机提交", succeeded.toastMessage)
            flow.value = succeeded
            actions.onCommitSettled(ok = true)
            assertEquals("workspace.diff", sent.last().first)

            val defaultBody = WorkspaceDiffReducer.buildCommitBody("   ")
            assertEquals(WorkspaceDiffReducer.DEFAULT_COMMIT_MESSAGE, defaultBody.getString("message"))
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `both isolated_tenant and shared_scope non-owners are strictly blocked at actions and reducers`() {
        val nonOwners = listOf(
            MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT),
            MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        )
        for (st in nonOwners) {
            assertTrue(st.isNonOwner)
            val sent = mutableListOf<String>()
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
            try {
                val actions = WorkspaceDiffActions(scope, { t, _, _, _ -> sent.add(t); true }, MutableStateFlow(st))
                assertFalse(actions.loadDiff("th-1"))
                assertFalse(actions.commitDiff("th-1", "evil"))
                assertTrue(sent.isEmpty())
            } finally {
                scope.cancel()
            }
            val withActive = st.copy(diffState = WorkspaceDiffState(activeThreadId = "th-1"))
            val diffRed = WorkspaceDiffReducer.reduceDiffResult(
                withActive,
                JSONObject().put("diff", JSONObject().put("branch", "main").put("changedFiles", JSONArray().put("secret.kt")).put("diffText", "+secret"))
            ).state
            assertNull(diffRed.diffState.summary)
            val commitRed = WorkspaceDiffReducer.reduceCommitResult(
                withActive, JSONObject().put("ok", true).put("output", "done")
            ).state
            assertEquals(0, commitRed.diffState.commitSuccessNonce)
        }
    }
}
