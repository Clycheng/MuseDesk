package cc.musedesk.app

import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.ImagePreviewSource
import cc.musedesk.app.core.MessageAttachmentItem
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MediaAndStepsActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.screens.buildMessageImageGallery
import cc.musedesk.app.ui.screens.clampPreviewZoom
import cc.musedesk.app.ui.screens.extractInlineFileImageRefs
import cc.musedesk.app.ui.screens.resolveBubbleInlineImages
import cc.musedesk.app.ui.screens.resolveGalleryTargetIndex
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8RMobileImageGalleryRegressionTest {

    @Test
    fun `extractInlineFileImageRefs decodes Chinese and spaces, keeps plus, deduplicates, filters non-images, caps at 12`() {
        val text = buildString {
            appendLine("看下截图：[中文图](file:///ws/%E6%88%AA%E5%9B%BE%201.png?v=2#top)")
            appendLine("重复：file:///ws/%E6%88%AA%E5%9B%BE%201.png")
            appendLine("加号保留：![alt](file:///ws/a+b%20c.JPEG)")
            appendLine("源码忽略：[main.go](file:///ws/main.go) 和 [README.md](file:///ws/README.md)")
            appendLine("无效编码回退：file:///ws/100%ZZbad.webp")
            for (i in 1..15) appendLine("图$i: file:///ws/extra_$i.gif")
        }
        val refs = extractInlineFileImageRefs(text)
        assertEquals(12, refs.size)
        assertEquals("/ws/截图 1.png", refs[0].path)
        assertEquals("截图 1.png", refs[0].name)
        assertEquals("/ws/a+b c.JPEG", refs[1].path)
        assertEquals("/ws/100%ZZbad.webp", refs[2].path)
        assertTrue(refs.none { it.path.endsWith(".go") || it.path.endsWith(".md") })
    }

    @Test
    fun `isSharedMember blocks inline file images and workspace image preview`() {
        val att = MessageAttachmentItem(id = "att_11112222", name = "Shot.png", mimeType = "image/png")
        val text = "![a](file:///ws/shot.png) and file:///ws/extra.webp"
        assertTrue(resolveBubbleInlineImages(text, listOf(att), isSharedMember = true).isEmpty())

        val ownerInline = resolveBubbleInlineImages(text, listOf(att), isSharedMember = false)
        assertEquals(1, ownerInline.size)
        assertEquals("/ws/extra.webp", ownerInline[0].path)

        val sharedState = MuseDeskUiState(
            wsState = WsConnState.CONNECTED,
            accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE
        )
        val sent = mutableListOf<String>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = MediaAndStepsActions(scope, { t, _, _, _ -> sent.add(t); true }, MutableStateFlow(sharedState))
            assertFalse(actions.openWorkspaceImage("/ws/extra.webp", "extra.webp"))
            assertTrue(sent.isEmpty())
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `gallery build, navigation bounds, zoom clamp and openGalleryEntry work end to end`() {
        val attInline = MessageAttachmentItem("att_aaa11111", "inline.png", "image/png", "data:image/png;base64,AAAA")
        val attRemote = MessageAttachmentItem("att_bbb22222", "remote.jpg", "image/jpeg")
        val attDoc = MessageAttachmentItem("att_ccc33333", "notes.txt", "text/plain")
        val inlineRefs = extractInlineFileImageRefs("file:///ws/ws_shot.png")
        val gallery = buildMessageImageGallery("t1", listOf(attInline, attRemote, attDoc), inlineRefs)
        assertEquals(3, gallery.size)
        assertEquals(ImagePreviewSource.CHAT_ATTACHMENT, gallery[0].source)
        assertEquals(ImagePreviewSource.CHAT_ATTACHMENT, gallery[1].source)
        assertEquals(ImagePreviewSource.WORKSPACE_FILE, gallery[2].source)

        assertNull(resolveGalleryTargetIndex(0, -1, 3))
        assertEquals(1, resolveGalleryTargetIndex(0, 1, 3))
        assertEquals(1, resolveGalleryTargetIndex(2, -1, 3))
        assertNull(resolveGalleryTargetIndex(2, 1, 3))
        assertNull(resolveGalleryTargetIndex(0, 1, 1))
        assertEquals(1f, clampPreviewZoom(0.2f), 0.0001f)
        assertEquals(4f, clampPreviewZoom(6f), 0.0001f)
        assertEquals(2.5f, clampPreviewZoom(2.5f), 0.0001f)

        val thread = ThreadSummary(
            id = "t1", type = "dm", name = "Dev",
            messages = listOf(ChatMessageItem(id = "m1", dbId = 1L, from = "a1", text = "hi", attachments = listOf(attInline, attRemote, attDoc)))
        )
        val flow = MutableStateFlow(MuseDeskUiState(wsState = WsConnState.CONNECTED, threads = listOf(thread)))
        val sent = mutableListOf<Pair<String, JSONObject>>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val actions = MediaAndStepsActions(scope, { t, _, _, b -> sent.add(t to b); true }, flow)
            assertTrue(actions.openChatAttachment("t1", attInline, gallery, 0))
            assertEquals("data:image/png;base64,AAAA", flow.value.filesState.imagePreview.dataUrl)
            assertEquals(0, flow.value.filesState.imagePreview.currentIndex)
            assertTrue(sent.isEmpty())

            assertTrue(actions.openGalleryEntry(1))
            assertEquals("attachment.read", sent.last().first)
            assertEquals(1, flow.value.filesState.imagePreview.currentIndex)

            assertTrue(actions.openGalleryEntry(2))
            assertEquals("fs.readImage", sent.last().first)
            assertEquals(2, flow.value.filesState.imagePreview.currentIndex)
            assertFalse(actions.openGalleryEntry(3))
        } finally {
            scope.cancel()
        }
    }
}
