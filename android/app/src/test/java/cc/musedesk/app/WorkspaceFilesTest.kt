package cc.musedesk.app

import cc.musedesk.app.core.FsEntryItem
import cc.musedesk.app.core.MAX_PREVIEW_FILE_BYTES
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WorkspaceFilesState
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.validateFilePreviewCandidate
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkspaceFilesActions
import cc.musedesk.app.state.WorkspaceFilesReducer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkspaceFilesTest {

    @Test
    fun `parses owner local_fs and isolated tenant_fs asymmetric schemas cleanly`() {
        val base = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner", filesState = WorkspaceFilesState(sheetOpen = true, loading = true))
        val ownerListBody = JSONObject()
            .put("ok", true)
            .put("path", "/Users/dev/repo")
            .put("parentPath", "/Users/dev")
            .put("truncated", true)
            .put("shortcuts", JSONArray().put(JSONObject().put("label", "repo").put("path", "/Users/dev/repo").put("isWorkspace", true)))
            .put("entries", JSONArray().put(JSONObject().put("name", "README.md").put("path", "/Users/dev/repo/README.md").put("isDir", false).put("ext", "md").put("size", 512).put("modTimeMs", 1700000L)))
        val ownerList = SearchAndSchedulesHelper.reduceAuxEnvelope(base, "fs.list.result", ownerListBody)!!.state.filesState
        assertEquals("/Users/dev", ownerList.parentPath)
        assertTrue(ownerList.truncated)
        assertEquals(1, ownerList.shortcuts.size)
        assertEquals("md", ownerList.entries.first().ext)
        assertEquals(1700000L, ownerList.entries.first().modTimeMs)

        // Isolated tenant omits parentPath, shortcuts, ext, modTimeMs and returns content + modTime.
        val tenantBase = MuseDeskUiState(
            wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT,
            filesState = WorkspaceFilesState(sheetOpen = true, loading = true, activeReadRequestId = "req-t1", reading = true)
        )
        val tenantList = SearchAndSchedulesHelper.reduceAuxEnvelope(
            tenantBase, "fs.list.result",
            JSONObject().put("ok", true).put("path", "/tenants/t1/src").put("entries", JSONArray().put(JSONObject().put("name", "main.kt").put("path", "/tenants/t1/src/main.kt").put("isDir", false).put("size", 128).put("modTime", 9999L)))
        )!!.state.filesState
        assertEquals("/tenants/t1", tenantList.parentPath)
        assertEquals("kt", tenantList.entries.first().ext)
        assertEquals(9999L, tenantList.entries.first().modTimeMs)

        val tenantRead = SearchAndSchedulesHelper.reduceAuxEnvelope(
            tenantBase, "fs.readFile.result",
            JSONObject().put("ok", true).put("requestId", "req-t1").put("path", "/tenants/t1/src/main.kt").put("name", "main.kt").put("size", 12).put("content", "fun main(){}")
        )!!.state.filesState
        assertFalse(tenantRead.reading)
        assertEquals("fun main(){}", tenantRead.previewContent)
        assertEquals("", tenantRead.readError)
    }

    @Test
    fun `blocks over-2MiB and binary files before sending WS and handles chunked or null-byte fallbacks`() {
        val bigFile = FsEntryItem(name = "dump.log", path = "/tmp/dump.log", isDir = false, ext = "log", size = MAX_PREVIEW_FILE_BYTES + 1)
        val zipFile = FsEntryItem(name = "archive.zip", path = "/tmp/archive.zip", isDir = false, ext = "zip", size = 1024)
        val okFile = FsEntryItem(name = "notes.md", path = "/tmp/notes.md", isDir = false, ext = "md", size = 1024)
        assertNotNull(validateFilePreviewCandidate(bigFile))
        assertNotNull(validateFilePreviewCandidate(zipFile))
        assertNull(validateFilePreviewCandidate(okFile))

        val sent = mutableListOf<String>()
        val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner", filesState = WorkspaceFilesState(sheetOpen = true)))
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = WorkspaceFilesActions(scope, { t, _, _, _ -> sent.add(t); true }, flow)
            assertFalse(actions.readFile(bigFile))
            assertFalse(actions.readFile(zipFile))
            assertTrue(sent.isEmpty())
            assertTrue(flow.value.filesState.readError.contains("二进制"))

            assertTrue(actions.readFile(okFile))
            assertEquals(listOf("fs.readFile"), sent)
            val reqId = flow.value.filesState.activeReadRequestId
            val chunkedRes = WorkspaceFilesReducer.reduceFilesEnvelope(
                flow.value, "fs.readFile.result",
                JSONObject().put("ok", true).put("requestId", reqId).put("chunked", true).put("isText", false)
            ).state.filesState
            assertFalse(chunkedRes.reading)
            assertTrue(chunkedRes.readError.contains("二进制或超大文件"))

            val nullByteRes = WorkspaceFilesReducer.reduceFilesEnvelope(
                flow.value, "fs.readFile.result",
                JSONObject().put("ok", true).put("requestId", reqId).put("content", "abc\u0000def")
            ).state.filesState
            assertTrue(nullByteRes.readError.contains("二进制或超大文件"))
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `drops closed-sheet list and stale requestId read responses and resets on timeout or disconnect`() {
        val closed = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "owner", filesState = WorkspaceFilesState(sheetOpen = false))
        val droppedList = WorkspaceFilesReducer.reduceFilesEnvelope(
            closed, "fs.list.result", JSONObject().put("ok", true).put("path", "/a").put("entries", JSONArray())
        ).state.filesState
        assertEquals("", droppedList.currentPath)

        val open = closed.copy(filesState = WorkspaceFilesState(sheetOpen = true, activeReadRequestId = "req-new", reading = true))
        val staleRead = WorkspaceFilesReducer.reduceFilesEnvelope(
            open, "fs.readFile.result", JSONObject().put("ok", true).put("requestId", "req-old").put("textContent", "stale")
        ).state.filesState
        assertTrue(staleRead.reading)
        assertEquals("", staleRead.previewContent)

        val timedOut = WorkspaceFilesReducer.applyReadTimeout(open, "req-new").filesState
        assertFalse(timedOut.reading)
        assertTrue(timedOut.readError.contains("超时"))

        val disc = WorkspaceFilesReducer.clearOnDisconnect(open)
        assertFalse(disc.sheetOpen)
        assertFalse(disc.reading)
    }

    @Test
    fun `shared_scope is strictly blocked at actions and reducers while isolated_tenant is allowed`() {
        val shared = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        val isolated = MuseDeskUiState(wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT)
        val sharedSent = mutableListOf<String>()
        val isoSent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sharedActions = WorkspaceFilesActions(scope, { t, _, _, _ -> sharedSent.add(t); true }, MutableStateFlow(shared))
            assertFalse(sharedActions.openBrowser("/secret"))
            assertFalse(sharedActions.openDir("/secret"))
            assertFalse(sharedActions.readFile(FsEntryItem("a.txt", "/secret/a.txt", false, size = 10)))
            assertTrue(sharedSent.isEmpty())

            val isoActions = WorkspaceFilesActions(scope, { t, _, _, _ -> isoSent.add(t); true }, MutableStateFlow(isolated))
            assertTrue(isoActions.openBrowser("/tenants/t1"))
            assertEquals(listOf("fs.list", "fs.shortcuts"), isoSent)
        } finally {
            scope.cancel()
        }

        val sharedRed = WorkspaceFilesReducer.reduceFilesEnvelope(
            shared.copy(filesState = WorkspaceFilesState(sheetOpen = true)),
            "fs.list.result",
            JSONObject().put("ok", true).put("path", "/secret").put("entries", JSONArray().put(JSONObject().put("name", "k.txt").put("path", "/secret/k.txt")))
        ).state.filesState
        assertTrue(sharedRed.entries.isEmpty())
    }
}
