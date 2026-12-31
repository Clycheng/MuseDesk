package cc.musedesk.app

import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.AgentGenesisUiState
import cc.musedesk.app.core.GENESIS_CHUNK_BYTES
import cc.musedesk.app.core.GENESIS_MAX_FILE_BYTES
import cc.musedesk.app.core.GenesisUploadItem
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.WorkspaceFilesState
import cc.musedesk.app.core.WorkspaceUploadSource
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.AgentGenesisActions
import cc.musedesk.app.state.AgentGenesisReducer
import cc.musedesk.app.state.GenesisUploadCoordinator
import cc.musedesk.app.state.GenesisUploadHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.TeamCreateHelper
import cc.musedesk.app.state.TeamCreateUiState
import cc.musedesk.app.state.WorkspaceFilesActions
import cc.musedesk.app.state.WorkspaceFilesReducer
import java.io.ByteArrayInputStream
import java.io.InputStream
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

class GenesisUploadAndShortcutsTest {

    private class FakeSource(private val name: String, private val bytes: ByteArray) : WorkspaceUploadSource {
        override val displayName: String = name
        override val declaredSize: Long = bytes.size.toLong()
        override fun openStream(): InputStream = ByteArrayInputStream(bytes)
    }

    @Test
    fun fsShortcutsOnlySentForIsolatedTenantAndReducedSafely() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            // 1. Owner opens browser -> sends fs.list ONLY (never fs.shortcuts)
            val ownerSent = mutableListOf<String>()
            val ownerFlow = MutableStateFlow(MuseDeskUiState(accessRole = "owner", wsState = WsConnState.CONNECTED))
            val ownerFiles = WorkspaceFilesActions(scope, { type, _, _, _ -> ownerSent.add(type); true }, ownerFlow)
            assertTrue(ownerFiles.openBrowser("/work"))
            assertEquals(listOf("fs.list"), ownerSent)

            // 2. isolated_tenant opens browser -> sends fs.list + fs.shortcuts
            val tenantSent = mutableListOf<String>()
            val tenantFlow = MutableStateFlow(
                MuseDeskUiState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT, wsState = WsConnState.CONNECTED)
            )
            val tenantFiles = WorkspaceFilesActions(scope, { type, _, _, _ -> tenantSent.add(type); true }, tenantFlow)
            assertTrue(tenantFiles.openBrowser("/tenant"))
            assertEquals(listOf("fs.list", "fs.shortcuts"), tenantSent)

            // 3. fs.shortcuts.result populates shortcuts via SearchAndSchedulesHelper + WorkspaceFilesReducer
            assertTrue(WorkspaceFilesReducer.isFilesEnvelope("fs.shortcuts.result"))
            val shortcutsBody = JSONObject()
                .put("ok", true)
                .put(
                    "shortcuts",
                    JSONArray()
                        .put(JSONObject().put("label", "默认空间").put("path", "/tenant/general"))
                        .put(JSONObject().put("label", "我的空间目录").put("path", "/tenant/ws1"))
                )
            val reduced = SearchAndSchedulesHelper.reduceAuxEnvelope(tenantFlow.value, "fs.shortcuts.result", shortcutsBody)
            assertNotNull(reduced)
            assertEquals(2, reduced!!.state.filesState.shortcuts.size)
            assertEquals("默认空间", reduced.state.filesState.shortcuts[0].label)

            // Empty shortcuts list does not wipe existing shortcuts
            val emptyRes = WorkspaceFilesReducer.reduceFilesEnvelope(
                reduced.state,
                "fs.shortcuts.result",
                JSONObject().put("ok", true).put("shortcuts", JSONArray())
            )
            assertEquals(2, emptyRes.state.filesState.shortcuts.size)

            // 4. shared_scope blocked at Layer 2 & Layer 4
            val sharedSent = mutableListOf<String>()
            val sharedFlow = MutableStateFlow(
                MuseDeskUiState(
                    accessRole = "member",
                    accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE,
                    wsState = WsConnState.CONNECTED,
                    filesState = WorkspaceFilesState(sheetOpen = true)
                )
            )
            val sharedFiles = WorkspaceFilesActions(scope, { type, _, _, _ -> sharedSent.add(type); true }, sharedFlow)
            assertFalse(sharedFiles.openBrowser("/shared"))
            assertTrue(sharedSent.isEmpty())
            val sharedReduced = WorkspaceFilesReducer.reduceFilesEnvelope(sharedFlow.value, "fs.shortcuts.result", shortcutsBody)
            assertTrue(sharedReduced.state.filesState.shortcuts.isEmpty())
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun genesisUploadValidationEnforcesExtensionsQuotaAndChunks() {
        assertNull(GenesisUploadHelper.validateCandidate("guide.md", 1024L, emptyList()))
        assertNull(GenesisUploadHelper.validateCandidate("spec.PDF", 2048L, emptyList()))
        assertNotNull(GenesisUploadHelper.validateCandidate("malware.exe", 1024L, emptyList()))
        assertNotNull(GenesisUploadHelper.validateCandidate("empty.txt", 0L, emptyList()))
        assertNotNull(GenesisUploadHelper.validateCandidate("huge.pdf", GENESIS_MAX_FILE_BYTES + 1L, emptyList()))

        val fiveFiles = (1..5).map { GenesisUploadItem("f$it", "doc$it.md", 100L, 100L, done = true) }
        assertNotNull(GenesisUploadHelper.validateCandidate("sixth.md", 100L, fiveFiles))

        val threeBigFiles = (1..3).map { GenesisUploadItem("f$it", "big$it.pdf", 8L * 1024L * 1024L, 8L * 1024L * 1024L, done = true) }
        assertNotNull(GenesisUploadHelper.validateCandidate("over25.pdf", 2L * 1024L * 1024L, threeBigFiles))

        assertNull(GenesisUploadHelper.buildUploadChunkBody("bad/id", "f1", "a.md", 10L, 0, 1, "AA=="))
        assertNull(GenesisUploadHelper.buildUploadChunkBody("gen_12345678", "f1", "a.md", 10L, 1, 1, "AA=="))
        val validChunk = GenesisUploadHelper.buildUploadChunkBody("gen_12345678", "gf_01", "notes.md", 10L, 0, 1, "aGVsbG8=")
        assertNotNull(validChunk)
        assertEquals("gen_12345678", validChunk!!.getString("genesisId"))
        assertEquals("gf_01", validChunk.getString("fileId"))
    }

    @Test
    fun chunkedUploadReusesGenesisIdAndStartsWithFileIdsWithoutPrompt() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val flow = MutableStateFlow(MuseDeskUiState(accessRole = "owner", wsState = WsConnState.CONNECTED))
            val sentChunks = mutableListOf<JSONObject>()
            lateinit var coordinator: GenesisUploadCoordinator
            coordinator = GenesisUploadCoordinator(
                scope = scope,
                sendWs = { type, _, _, body ->
                    if (type == "agent.genesis.uploadChunk") {
                        sentChunks.add(body)
                        val idx = body.getInt("chunkIndex")
                        val total = body.getInt("totalChunks")
                        val ack = JSONObject()
                            .put("ok", true)
                            .put("genesisId", body.getString("genesisId"))
                            .put("fileId", body.getString("fileId"))
                            .put("chunkIndex", idx)
                            .put("receivedBytes", ((idx + 1) * GENESIS_CHUNK_BYTES).toLong())
                            .put("done", idx == total - 1)
                        val reduced = SearchAndSchedulesHelper.reduceAuxEnvelope(flow.value, "agent.genesis.uploadAck", ack)
                        assertNotNull(reduced)
                        flow.value = reduced!!.state
                        coordinator.onUploadAckSettled()
                    }
                    true
                },
                uiState = flow,
                ioDispatcher = Dispatchers.Unconfined
            )

            // 600 KiB -> 2 chunks (512 KiB + 88 KiB)
            val data = ByteArray(GENESIS_CHUNK_BYTES + 88 * 1024) { (it % 97).toByte() }
            assertTrue(coordinator.uploadFile(FakeSource("playbook.md", data)))
            assertEquals(2, sentChunks.size)
            assertEquals(0, sentChunks[0].getInt("chunkIndex"))
            assertEquals(1, sentChunks[1].getInt("chunkIndex"))
            val uploadedGid = sentChunks[0].getString("genesisId")
            assertEquals(uploadedGid, sentChunks[1].getString("genesisId"))

            val g = flow.value.teamCreateState.genesis
            assertFalse(g.uploading)
            assertEquals(uploadedGid, g.genesisId)
            assertEquals(1, g.uploadedFiles.size)
            assertTrue(g.uploadedFiles[0].done)

            // Start genesis with empty prompt + uploaded fileIds -> MUST reuse exact same genesisId!
            val startSent = mutableListOf<Pair<String, JSONObject>>()
            val actions = AgentGenesisActions(scope, { type, _, _, body -> startSent.add(type to body); true }, flow)
            assertTrue(actions.startGenesis("", "claude"))
            assertEquals("agent.genesis.start", startSent.last().first)
            val startBody = startSent.last().second
            assertEquals(uploadedGid, startBody.getString("genesisId"))
            assertEquals("", startBody.getString("prompt"))
            assertEquals(1, startBody.getJSONArray("fileIds").length())
            assertEquals(g.uploadedFiles[0].fileId, startBody.getJSONArray("fileIds").getString(0))
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun ownerOnlyGuardDisconnectAndFilesEnvelopeRoutingForUploadAck() {
        assertTrue(AgentGenesisReducer.isGenesisEnvelope("agent.genesis.uploadAck"))
        assertTrue(WorkspaceFilesReducer.isFilesEnvelope("agent.genesis.uploadAck"))

        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val ackBody = JSONObject()
                .put("ok", true)
                .put("genesisId", "gen_12345678")
                .put("fileId", "gf_1")
                .put("chunkIndex", 0)
                .put("receivedBytes", 512L)
                .put("done", true)
            for (mode in listOf(TEAM_ACCESS_MODE_SHARED_SCOPE, TEAM_ACCESS_MODE_ISOLATED_TENANT)) {
                val base = MuseDeskUiState(
                    accessRole = "member",
                    accessMode = mode,
                    wsState = WsConnState.CONNECTED,
                    teamCreateState = TeamCreateUiState(
                        genesis = AgentGenesisUiState(
                            genesisId = "gen_12345678",
                            uploadedFiles = listOf(GenesisUploadItem("gf_1", "a.md", 512L))
                        )
                    )
                )
                assertEquals(base, AgentGenesisReducer.reduceGenesisEnvelope(base, "agent.genesis.uploadAck", ackBody).state)
                val flow = MutableStateFlow(base)
                var sent = 0
                val coord = GenesisUploadCoordinator(scope, { _, _, _, _ -> sent++; true }, flow, Dispatchers.Unconfined)
                assertFalse(coord.uploadFile(FakeSource("a.md", ByteArray(64))))
                assertEquals(0, sent)
            }

            // Disconnect clears uploading & drops incomplete file while keeping done files
            val busy = MuseDeskUiState(
                teamCreateState = TeamCreateUiState(
                    genesis = AgentGenesisUiState(
                        genesisId = "gen_12345678",
                        phase = AgentGenesisPhase.IDLE,
                        uploading = true,
                        uploadedFiles = listOf(
                            GenesisUploadItem("gf_done", "done.md", 100L, 100L, done = true),
                            GenesisUploadItem("gf_wip", "wip.md", 200L, 50L, done = false)
                        )
                    )
                )
            )
            val cleared = TeamCreateHelper.clearPendingOnDisconnect(busy).genesis
            assertFalse(cleared.uploading)
            assertEquals(1, cleared.uploadedFiles.size)
            assertEquals("gf_done", cleared.uploadedFiles[0].fileId)
            assertTrue(cleared.uploadError.contains("断开"))
        } finally {
            scope.cancel()
        }
    }
}
