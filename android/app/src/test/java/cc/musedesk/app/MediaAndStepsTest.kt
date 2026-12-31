package cc.musedesk.app

import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.MessageAttachmentItem
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.isSafeAttachmentId
import cc.musedesk.app.core.messageStepsKey
import cc.musedesk.app.core.parseStepsLogEntries
import cc.musedesk.app.state.MediaAndStepsActions
import cc.musedesk.app.state.MediaAndStepsReducer
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkspaceFilesReducer
import cc.musedesk.app.ui.screens.computeSampleSize
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaAndStepsTest {

    @Test
    fun `parseStepsLogEntries handles JSON array, malformed JSON fallback, and ProtocolParser steps fields`() {
        val jsonEntries = parseStepsLogEntries("""[{"id":"s1","name":"read_file","summary":"Read main.go","status":"done"}]""")
        assertEquals(1, jsonEntries.size)
        assertEquals("read_file", jsonEntries[0].name)
        assertEquals("Read main.go", jsonEntries[0].summary)

        val textEntries = parseStepsLogEntries("Step 1: checked schema\nStep 2: ran tests")
        assertEquals(2, textEntries.size)
        assertEquals("Step 1: checked schema", textEntries[0].summary)

        val malformedEntries = parseStepsLogEntries("[broken json")
        assertEquals(1, malformedEntries.size)
        assertEquals("[broken json", malformedEntries[0].summary)

        val parsedMsgs = ProtocolParser.parseMessages(
            JSONArray().put(
                JSONObject()
                    .put("id", 42L)
                    .put("from", "a1")
                    .put("text", "Done")
                    .put("hasSteps", true)
                    .put("stepsCount", 3)
            ),
            "t1"
        )
        assertEquals(1, parsedMsgs.size)
        assertTrue(parsedMsgs[0].hasSteps)
        assertEquals(3, parsedMsgs[0].stepsCount)
        assertEquals(1, computeSampleSize(1200, 800, 1600))
        assertEquals(2, computeSampleSize(4000, 3000, 1600))
        assertEquals(4, computeSampleSize(8000, 6000, 1600))
    }

    @Test
    fun `message steps fetch deduplicates by requestId, caches toggle, and recovers on timeout`() {
        val msg = ChatMessageItem(id = "t1_db_42", dbId = 42L, from = "a1", text = "Result", hasSteps = true, stepsCount = 2)
        val initial = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            threads = listOf(ThreadSummary(id = "t1", type = "dm", name = "Dev", messages = listOf(msg)))
        )
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val flow = MutableStateFlow(initial)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = MediaAndStepsActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)
            assertTrue(actions.toggleOrFetchSteps("t1", msg))
            assertEquals("message.steps.fetch", sent.last().first)
            val reqId = sent.last().second.getString("requestId")
            val key = messageStepsKey("t1", 42L)
            assertTrue(key in flow.value.filesState.messageSteps.loadingKeys)
            assertFalse(actions.fetchMessageSteps("t1", 42L))

            // Stale requestId ignored
            val ignored = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "message.steps.result",
                JSONObject().put("requestId", "wrong_req").put("threadId", "t1").put("messageId", 42L).put("ok", true).put("steps", "stale")
            )!!.state
            assertTrue(key in ignored.filesState.messageSteps.loadingKeys)

            // Matching requestId populates & expands
            val settled = SearchAndSchedulesHelper.reduceAuxEnvelope(
                flow.value,
                "message.steps.result",
                JSONObject().put("requestId", reqId).put("threadId", "t1").put("messageId", 42L).put("ok", true)
                    .put("steps", """[{"name":"run_test","summary":"All green"}]""")
            )!!.state
            assertFalse(key in settled.filesState.messageSteps.loadingKeys)
            assertTrue(key in settled.filesState.messageSteps.expandedKeys)
            assertEquals("run_test", settled.filesState.messageSteps.stepsByKey[key]!![0].name)
            flow.value = settled

            // Collapse and re-expand uses cache with zero extra WS traffic
            val beforeToggle = sent.size
            assertTrue(actions.toggleOrFetchSteps("t1", msg))
            assertFalse(key in flow.value.filesState.messageSteps.expandedKeys)
            assertTrue(actions.toggleOrFetchSteps("t1", msg))
            assertTrue(key in flow.value.filesState.messageSteps.expandedKeys)
            assertEquals(beforeToggle, sent.size)

            // Timeout recovery
            val timedOut = MediaAndStepsReducer.applyStepsTimeout(
                initial.copy(
                    filesState = initial.filesState.copy(
                        messageSteps = initial.filesState.messageSteps.copy(
                            loadingKeys = setOf(key),
                            activeRequestByKey = mapOf(key to "req_to")
                        )
                    )
                ),
                key,
                "req_to"
            )
            assertFalse(key in timedOut.filesState.messageSteps.loadingKeys)
            assertTrue(timedOut.filesState.messageSteps.errorByKey[key].orEmpty().contains("超时"))
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `fs readImage enforces isSharedMember block and isolated_tenant allow, attachment validates id and frees memory on close or disconnect`() {
        val validAtt = MessageAttachmentItem(id = "att_12345678", name = "shot.png", mimeType = "image/png")
        val badAtt = MessageAttachmentItem(id = "../etc/passwd", name = "bad", mimeType = "image/png")
        val orphanAtt = MessageAttachmentItem(id = "att_other9999", name = "other.png", mimeType = "image/png")
        assertTrue(isSafeAttachmentId(validAtt.id))
        assertFalse(isSafeAttachmentId(badAtt.id))

        val thread = ThreadSummary(
            id = "t1", type = "dm", name = "Dev",
            messages = listOf(ChatMessageItem(id = "m1", dbId = 1L, from = "user", text = "look", attachments = listOf(validAtt)))
        )

        // 1. shared_scope blocked from fs.readImage
        val sharedMember = MuseDeskUiState(
            wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE, threads = listOf(thread)
        )
        val sharedSent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val sharedActions = MediaAndStepsActions(scope, { t, _, _, _ -> sharedSent.add(t); true }, MutableStateFlow(sharedMember))
            assertFalse(sharedActions.openWorkspaceImage("/tmp/a.png", "a.png"))
            assertTrue(sharedSent.isEmpty())
            val blockedRes = MediaAndStepsReducer.reduceFsReadImageResult(
                sharedMember.copy(filesState = sharedMember.filesState.copy(imagePreview = sharedMember.filesState.imagePreview.copy(open = true, requestId = "img_1"))),
                JSONObject().put("ok", true).put("requestId", "img_1").put("dataUrl", "data:image/png;base64,AAAA")
            ).state
            assertEquals("", blockedRes.filesState.imagePreview.dataUrl)

            // 2. isolated_tenant allowed for fs.readImage + requestId dedup + close/disconnect frees dataUrl
            val isolated = MuseDeskUiState(
                wsState = WsConnState.CONNECTED, accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT, threads = listOf(thread)
            )
            val isoSent = mutableListOf<Pair<String, JSONObject>>()
            val isoFlow = MutableStateFlow(isolated)
            val isoActions = MediaAndStepsActions(scope, { t, _, _, b -> isoSent.add(t to b); true }, isoFlow)
            assertTrue(isoActions.openWorkspaceImage("/ws/preview.png", "preview.png"))
            assertEquals("fs.readImage", isoSent.last().first)
            val imgReqId = isoSent.last().second.getString("requestId")

            val staleImg = SearchAndSchedulesHelper.reduceAuxEnvelope(
                isoFlow.value, "fs.readImage.result",
                JSONObject().put("ok", true).put("requestId", "img_old").put("dataUrl", "data:image/png;base64,OLD")
            )!!.state
            assertEquals("", staleImg.filesState.imagePreview.dataUrl)

            val loadedImg = SearchAndSchedulesHelper.reduceAuxEnvelope(
                isoFlow.value, "fs.readImage.result",
                JSONObject().put("ok", true).put("requestId", imgReqId).put("name", "preview.png").put("mimeType", "image/png").put("size", 2048L).put("dataUrl", "data:image/png;base64,NEW")
            )!!.state
            assertEquals("data:image/png;base64,NEW", loadedImg.filesState.imagePreview.dataUrl)
            assertFalse(loadedImg.filesState.imagePreview.loading)

            val afterDisc = WorkspaceFilesReducer.clearOnDisconnect(loadedImg)
            assertFalse(afterDisc.imagePreview.open)
            assertEquals("", afterDisc.imagePreview.dataUrl)

            // 3. attachment.read blocks unsafe ID and unattached ID, allows thread attachment, clears on close
            isoFlow.value = isolated
            assertFalse(isoActions.openChatAttachment("t1", badAtt))
            assertFalse(isoActions.openChatAttachment("t1", orphanAtt))
            assertTrue(isoActions.openChatAttachment("t1", validAtt))
            assertEquals("attachment.read", isoSent.last().first)
            val loadedAtt = SearchAndSchedulesHelper.reduceAuxEnvelope(
                isoFlow.value, "attachment.read.result",
                JSONObject().put("ok", true).put("attachmentId", validAtt.id).put("name", "shot.png").put("mimeType", "image/png").put("size", 1024L).put("dataUrl", "data:image/png;base64,ATT")
            )!!.state
            assertEquals("data:image/png;base64,ATT", loadedAtt.filesState.imagePreview.dataUrl)
            isoFlow.value = loadedAtt
            isoActions.closeImagePreview()
            assertFalse(isoFlow.value.filesState.imagePreview.open)
            assertEquals("", isoFlow.value.filesState.imagePreview.dataUrl)
        } finally {
            scope.cancel()
        }
    }
}
