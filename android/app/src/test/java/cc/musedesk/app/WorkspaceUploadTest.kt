package cc.musedesk.app

import cc.musedesk.app.core.UPLOAD_CHUNK_BYTES
import cc.musedesk.app.core.UPLOAD_OWNER_MAX_BYTES
import cc.musedesk.app.core.UPLOAD_TENANT_MAX_BYTES
import cc.musedesk.app.core.WorkspaceFilesState
import cc.musedesk.app.core.WorkspaceUploadSource
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkspaceFilesReducer
import cc.musedesk.app.state.WorkspaceUploadActions
import cc.musedesk.app.state.WorkspaceUploadReducer
import java.io.ByteArrayInputStream
import java.io.InputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkspaceUploadTest {

    private class MemorySource(
        override val displayName: String,
        private val bytes: ByteArray,
        override val declaredSize: Long = bytes.size.toLong()
    ) : WorkspaceUploadSource {
        override fun openStream(): InputStream = ByteArrayInputStream(bytes)
    }

    @Test
    fun validationEnforcesRoleLimitsSensitiveNamesAndChunkingRule() {
        assertNotNull(WorkspaceUploadReducer.validateUploadCandidate("", 10L, false))
        assertNotNull(WorkspaceUploadReducer.validateUploadCandidate("../evil.txt", 10L, false))
        assertNotNull(WorkspaceUploadReducer.validateUploadCandidate(".env", 10L, false))
        assertNotNull(WorkspaceUploadReducer.validateUploadCandidate(".env.local", 10L, false))
        assertNotNull(WorkspaceUploadReducer.validateUploadCandidate("id_rsa", 10L, true))
        assertNotNull(WorkspaceUploadReducer.validateUploadCandidate("cert.pem", 10L, false))
        assertNotNull(WorkspaceUploadReducer.validateUploadCandidate("empty.txt", 0L, false))
        assertNull(WorkspaceUploadReducer.validateUploadCandidate("report.pdf", UPLOAD_TENANT_MAX_BYTES, true))
        assertNotNull(WorkspaceUploadReducer.validateUploadCandidate("huge.pdf", UPLOAD_TENANT_MAX_BYTES + 1L, true))
        assertNull(WorkspaceUploadReducer.validateUploadCandidate("big.zip", UPLOAD_OWNER_MAX_BYTES, false))
        assertNotNull(WorkspaceUploadReducer.validateUploadCandidate("too-big.zip", UPLOAD_OWNER_MAX_BYTES + 1L, false))

        // Critical Node protocol contract: isolated_tenant NEVER uses chunked upload
        assertFalse(WorkspaceUploadReducer.shouldUseChunkedUpload(6L * 1024L * 1024L, isIsolatedTenant = true))
        assertTrue(WorkspaceUploadReducer.shouldUseChunkedUpload(5L * 1024L * 1024L, isIsolatedTenant = false))
        assertFalse(WorkspaceUploadReducer.shouldUseChunkedUpload(4L * 1024L * 1024L, isIsolatedTenant = false))
    }

    @Test
    fun sharedScopeMemberBlockedAtActionAndReducerLayers() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sent = mutableListOf<String>()
            val flow = MutableStateFlow(
                MuseDeskUiState(
                    wsState = WsConnState.CONNECTED,
                    accessRole = "member",
                    accessMode = "shared_scope",
                    filesState = WorkspaceFilesState(sheetOpen = true, currentPath = "/ws", workspaceRootPath = "/ws")
                )
            )
            assertTrue(flow.value.isSharedMember)
            val actions = WorkspaceUploadActions(scope, { t, _, _, _ -> sent.add(t); true }, flow, {}, Dispatchers.Unconfined)
            assertFalse(actions.uploadFile(MemorySource("note.txt", "hello".toByteArray())))
            assertTrue(sent.isEmpty())

            val r = WorkspaceUploadReducer.reduceUploadEnvelope(
                flow.value,
                "fs.uploadFile.result",
                JSONObject().put("ok", true).put("requestId", "req1").put("savedName", "note.txt")
            )
            assertEquals(0L, r.state.filesState.upload.lastSuccessSeq)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun isolatedTenantUsesSingleFrameUpTo8MiBAndHandlesPathFallbackAndQuotaError() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sent = mutableListOf<Pair<String, JSONObject>>()
            var refreshed = 0
            val flow = MutableStateFlow(
                MuseDeskUiState(
                    wsState = WsConnState.CONNECTED,
                    accessRole = "member",
                    accessMode = "isolated_tenant",
                    filesState = WorkspaceFilesState(sheetOpen = true, currentPath = "/tenant/ws", workspaceRootPath = "/tenant/ws")
                )
            )
            assertFalse(flow.value.isSharedMember)
            assertTrue(flow.value.isNonOwner)

            lateinit var actions: WorkspaceUploadActions
            actions = WorkspaceUploadActions(
                scope = scope,
                sendWs = { type, _, _, body ->
                    sent.add(type to body)
                    if (type == "fs.uploadFile") {
                        val reqId = body.getString("requestId")
                        val resp = JSONObject()
                            .put("ok", true)
                            .put("requestId", reqId)
                            .put("path", "/tenant/ws/deck.pdf")
                            .put("size", body.getLong("size"))
                        val r = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "fs.uploadFile.result", resp)!!
                        flow.value = r.state
                        actions.onEnvelopeSettled("fs.uploadFile.result")
                    }
                    true
                },
                uiState = flow,
                onUploadSucceeded = { refreshed++ },
                ioDispatcher = Dispatchers.Unconfined
            )

            // 5 MiB file for isolated_tenant MUST go single-frame fs.uploadFile (NEVER chunked!)
            val fiveMiB = ByteArray(5 * 1024 * 1024) { 0x41 }
            assertTrue(actions.uploadFile(MemorySource("deck.pdf", fiveMiB)))
            assertEquals(1, sent.size)
            assertEquals("fs.uploadFile", sent[0].first)
            assertEquals(1, refreshed)
            assertEquals("deck.pdf", flow.value.filesState.upload.lastSavedName)
            assertEquals(1L, flow.value.filesState.upload.lastSuccessSeq)
            assertTrue(WorkspaceFilesReducer.isFilesEnvelope("fs.uploadFile.result"))

            // Quota exceeded friendly error mapping
            val quotaState = flow.value.copy(
                filesState = flow.value.filesState.copy(
                    upload = flow.value.filesState.upload.copy(uploading = true, requestId = "q_1")
                )
            )
            val rq = WorkspaceUploadReducer.reduceUploadEnvelope(
                quotaState,
                "fs.uploadFile.result",
                JSONObject().put("ok", false).put("requestId", "q_1").put("code", "tenant_quota_exceeded").put("error", "disk full")
            )
            assertFalse(rq.state.filesState.upload.uploading)
            assertTrue(rq.state.filesState.upload.error.contains("配额已满"))
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun ownerOver4MiBUsesSequential1MiBChunksDrivenByAck() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sent = mutableListOf<Pair<String, JSONObject>>()
            var refreshed = 0
            val flow = MutableStateFlow(
                MuseDeskUiState(
                    wsState = WsConnState.CONNECTED,
                    filesState = WorkspaceFilesState(sheetOpen = true, currentPath = "/work", workspaceRootPath = "/work")
                )
            )
            lateinit var actions: WorkspaceUploadActions
            actions = WorkspaceUploadActions(
                scope = scope,
                sendWs = { type, _, _, body ->
                    sent.add(type to body)
                    if (type == "fs.uploadFile.chunk") {
                        val reqId = body.getString("requestId")
                        val idx = body.getInt("chunkIndex")
                        val totalChunks = body.getInt("totalChunks")
                        val totalSize = body.getLong("totalSize")
                        val received = minOf(totalSize, (idx + 1).toLong() * UPLOAD_CHUNK_BYTES.toLong())
                        val ack = JSONObject().put("ok", true).put("requestId", reqId).put("chunkIndex", idx).put("receivedBytes", received)
                        flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "fs.uploadFile.ack", ack)!!.state
                        actions.onEnvelopeSettled("fs.uploadFile.ack")
                        if (idx == totalChunks - 1) {
                            val res = JSONObject()
                                .put("ok", true)
                                .put("requestId", reqId)
                                .put("savedName", "archive (1).bin")
                                .put("renamed", true)
                                .put("size", totalSize)
                            flow.value = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "fs.uploadFile.result", res)!!.state
                            actions.onEnvelopeSettled("fs.uploadFile.result")
                        }
                    }
                    true
                },
                uiState = flow,
                onUploadSucceeded = { refreshed++ },
                ioDispatcher = Dispatchers.Unconfined
            )

            // 4.5 MiB -> 5 sequential 1 MiB chunks
            val payload = ByteArray(4 * UPLOAD_CHUNK_BYTES + 512 * 1024) { 0x2A }
            assertTrue(actions.uploadFile(MemorySource("archive.bin", payload)))
            withTimeout(5_000L) {
                assertEquals(5, sent.size)
            }
            sent.forEachIndexed { idx, (type, body) ->
                assertEquals("fs.uploadFile.chunk", type)
                assertEquals(idx, body.getInt("chunkIndex"))
                assertEquals(5, body.getInt("totalChunks"))
            }
            assertEquals(1, refreshed)
            assertEquals("archive (1).bin", flow.value.filesState.upload.lastSavedName)
            assertTrue(flow.value.filesState.upload.lastRenamed)
            assertFalse(flow.value.filesState.upload.uploading)

            // Disconnect clears active upload cleanly
            val midUpload = flow.value.copy(
                filesState = flow.value.filesState.copy(upload = flow.value.filesState.upload.copy(uploading = true, requestId = "mid_1"))
            )
            val cleared = WorkspaceFilesReducer.clearOnDisconnect(midUpload)
            assertFalse(cleared.upload.uploading)
            assertTrue(cleared.upload.error.contains("断开"))
        } finally {
            scope.cancel()
        }
    }
}
