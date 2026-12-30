package cc.musedesk.app.core

import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.SearchAndSchedulesHelper
import cc.musedesk.app.state.WorkspaceDocsReducer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkspaceDocsTest {

    @Test
    fun parseDocListResult_parsesFieldsAndSortsPinnedFirst() {
        val body = JSONObject().put(
            "docs",
            JSONArray()
                .put(
                    JSONObject()
                        .put("id", "doc-old")
                        .put("workspaceId", "ws-1")
                        .put("workspaceName", "研发空间")
                        .put("sourceEngine", "codex")
                        .put("title", "普通文档")
                        .put("sourcePath", "/Users/dev/notes.md")
                        .put("pinned", false)
                        .put("summary", "普通摘要")
                        .put("updatedAt", 2000L)
                )
                .put(
                    JSONObject()
                        .put("id", "doc-pin")
                        .put("workspaceId", "ws-1")
                        .put("workspaceName", "研发空间")
                        .put("sourceEngine", "claude")
                        .put("title", "置顶规范")
                        .put("sourcePath", "/Users/dev/spec.md")
                        .put("pinned", true)
                        .put("summary", "核心规范")
                        .put("updatedAt", 1000L)
                )
                .put(JSONObject().put("id", "").put("title", "无效空ID"))
        )

        val docs = parseDocListResult(body)
        assertEquals(2, docs.size)
        assertEquals("doc-pin", docs[0].id)
        assertTrue(docs[0].pinned)
        assertEquals("Claude", formatSourceEngineLabel(docs[0].sourceEngine))
        assertEquals("doc-old", docs[1].id)
        assertEquals("Codex", formatSourceEngineLabel(docs[1].sourceEngine))
    }

    @Test
    fun parseDocReadResult_parsesOkAndErrorPayloads() {
        val okJson = JSONObject()
            .put("ok", true)
            .put("docId", "doc-1")
            .put("content", "# 标题\n正文内容")
            .put("doc", JSONObject().put("id", "doc-1").put("title", "架构说明").put("sourcePath", "/tmp/a.md"))
        val okRes = parseDocReadResult(okJson)
        assertTrue(okRes.ok)
        assertEquals("doc-1", okRes.docId)
        assertEquals("# 标题\n正文内容", okRes.content)
        assertEquals("架构说明", okRes.doc?.title)

        val errJson = JSONObject()
            .put("ok", false)
            .put("docId", "doc-404")
            .put("error", "文档不存在")
        val errRes = parseDocReadResult(errJson)
        assertFalse(errRes.ok)
        assertEquals("doc-404", errRes.docId)
        assertEquals("文档不存在", errRes.error)
        assertNull(errRes.doc)
    }

    @Test
    fun reduceDocReadResult_discardsStaleDocIdAndAcceptsActiveDocId() {
        val initial = MuseDeskUiState(
            docsState = WorkspaceDocsState(
                activeDocId = "doc-new",
                reading = true
            )
        )

        val staleBody = JSONObject()
            .put("ok", true)
            .put("docId", "doc-old")
            .put("content", "旧文档内容")
        val afterStale = WorkspaceDocsReducer.reduceDocReadResult(initial, staleBody).state
        assertTrue(afterStale.docsState.reading)
        assertEquals("", afterStale.docsState.activeContent)
        assertEquals("doc-new", afterStale.docsState.activeDocId)

        val freshBody = JSONObject()
            .put("ok", true)
            .put("docId", "doc-new")
            .put("content", "# 最新文档")
            .put("doc", JSONObject().put("id", "doc-new").put("title", "最新文档"))
        val afterFresh = WorkspaceDocsReducer.reduceDocReadResult(afterStale, freshBody).state
        assertFalse(afterFresh.docsState.reading)
        assertEquals("# 最新文档", afterFresh.docsState.activeContent)
        assertEquals("最新文档", afterFresh.docsState.activeDoc?.title)
    }

    @Test
    fun applyTimeoutsAndDisconnect_clearSpinnersAndSetErrors() {
        val loadingState = MuseDeskUiState(
            docsState = WorkspaceDocsState(loading = true, query = "规范", activeDocId = "doc-1", reading = true)
        )
        // Non-matching query or docId must not clear current spinner
        assertTrue(WorkspaceDocsReducer.applyDocListTimeout(loadingState, "other").docsState.loading)
        assertTrue(WorkspaceDocsReducer.applyDocReadTimeout(loadingState, "doc-2").docsState.reading)

        val listTimedOut = WorkspaceDocsReducer.applyDocListTimeout(loadingState, "规范")
        assertFalse(listTimedOut.docsState.loading)
        assertTrue(listTimedOut.docsState.error.contains("超时"))

        val readTimedOut = WorkspaceDocsReducer.applyDocReadTimeout(loadingState, "doc-1")
        assertFalse(readTimedOut.docsState.reading)
        assertTrue(readTimedOut.docsState.readError.contains("超时"))

        val disconnected = WorkspaceDocsReducer.clearDocsOnDisconnect(loadingState)
        assertFalse(disconnected.loading)
        assertFalse(disconnected.reading)
        assertTrue(disconnected.error.contains("断开"))
        assertTrue(disconnected.readError.contains("断开"))
    }

    @Test
    fun memberMode_stripsSourcePathInReducerAndDisplayHelper() {
        val memberState = MuseDeskUiState(
            accessRole = "member",
            docsState = WorkspaceDocsState(activeDocId = "doc-sec", reading = true)
        )
        val leakedListBody = JSONObject().put(
            "docs",
            JSONArray().put(
                JSONObject()
                    .put("id", "doc-sec")
                    .put("title", "受限文档")
                    .put("sourcePath", "/Users/owner/secret/plan.md")
            )
        )
        val afterList = SearchAndSchedulesHelper.reduceAuxEnvelope(memberState, "doc.list.result", leakedListBody)
        assertNotNull(afterList)
        assertEquals("", afterList!!.state.docsState.docs.single().sourcePath)

        val leakedReadBody = JSONObject()
            .put("ok", true)
            .put("docId", "doc-sec")
            .put("content", "安全正文")
            .put("doc", JSONObject().put("id", "doc-sec").put("title", "受限文档").put("sourcePath", "/Users/owner/secret/plan.md"))
        val afterRead = SearchAndSchedulesHelper.reduceAuxEnvelope(afterList.state, "doc.read.result", leakedReadBody)
        assertNotNull(afterRead)
        assertEquals("", afterRead!!.state.docsState.activeDoc?.sourcePath)
        assertEquals("安全正文", afterRead.state.docsState.activeContent)

        val rawDoc = SharedDocItem(id = "doc-sec", title = "受限文档", sourcePath = "/Users/owner/secret/plan.md")
        assertEquals("", visibleDocSourcePath(rawDoc, isSharedMember = true))
        assertEquals("/Users/owner/secret/plan.md", visibleDocSourcePath(rawDoc, isSharedMember = false))
    }
}
