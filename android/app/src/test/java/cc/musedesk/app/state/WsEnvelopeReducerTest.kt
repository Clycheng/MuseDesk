package cc.musedesk.app.state

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.core.WorkspaceSummary
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Contract tests aligned 1:1 with real `musedesk-node` Go JSON wire frames
 * (`protocol/types.go`, `workflow.go`, `draft_plans_approve.go`, `relay_checkpoint.go`).
 */
class WsEnvelopeReducerTest {

    @Test
    fun reducesRealNodeAgentEventKindDeltaAndCompleted() {
        val base = MuseDeskUiState(
            agents = listOf(AgentSummary(id = "a1", name = "架构师")),
            threads = listOf(ThreadSummary(id = "t1", type = "group", name = "研发群"))
        )
        val r1 = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1000,"body":{"kind":"turn.started","turnId":"turn-1"}}""")
        )
        assertTrue(r1.state.threads[0].typingAgentIds.contains("a1"))

        val r2 = WsEnvelopeReducer.reduce(
            r1.state,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1001,"body":{"kind":"text.delta","delta":"结论：已完成"}}""")
        )
        assertEquals(1, r2.state.threads[0].messages.size)
        assertEquals("结论：已完成", r2.state.threads[0].messages[0].text)
        assertTrue(r2.state.threads[0].messages[0].streaming)

        val r3 = WsEnvelopeReducer.reduce(
            r2.state,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1002,"body":{"kind":"turn.completed","status":"completed"}}""")
        )
        assertFalse(r3.state.threads[0].messages[0].streaming)
        assertTrue(r3.state.threads[0].typingAgentIds.isEmpty())
        assertNotNull(r3.completedAiMessage)
    }

    @Test
    fun reducesRealNodeAgentErrorAndFailedTurnCompleted() {
        val base = MuseDeskUiState(
            agents = listOf(AgentSummary(id = "a1", name = "全栈")),
            threads = listOf(ThreadSummary(id = "t1", type = "dm", name = "全栈", typingAgentIds = listOf("a1")))
        )
        val rErr = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1001,"body":{"kind":"error","code":"quota","message":"今日额度已用完"}}""")
        )
        assertEquals("今日额度已用完", rErr.state.toastMessage)
        assertTrue(rErr.state.threads[0].typingAgentIds.isEmpty())

        val rFail = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1002,"body":{"kind":"turn.completed","status":"failed","message":"模型超时"}}""")
        )
        assertNull(rFail.completedAiMessage)
        assertTrue(rFail.state.threads[0].messages[0].text.contains("模型超时"))
    }

    @Test
    fun reducesRealNodePermissionDraftWorkflowAndRelayCheckpointContracts() {
        val base = MuseDeskUiState(
            agents = listOf(AgentSummary(id = "a1", name = "运维")),
            threads = listOf(ThreadSummary(id = "t1", type = "group", name = "上线群", workspaceId = "ws-1")),
            workspaces = listOf(WorkspaceSummary(id = "ws-1", name = "核心产品", rootPath = "/repo/core"))
        )

        // 1. Permission requested/resolved using real `kind`
        val pAdd = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":1000,"body":{"kind":"permission.requested","requestId":"req-9","action":"执行发布","command":"bash deploy.sh","riskLevel":"high"}}""")
        )
        assertEquals(1, pAdd.state.approvals.size)
        assertEquals("req-9", pAdd.state.approvals[0].id)
        val pRes = WsEnvelopeReducer.reduce(
            pAdd.state,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","body":{"kind":"permission.resolved","requestId":"req-9","decision":"allow"}}""")
        )
        assertTrue(pRes.state.approvals.isEmpty())

        // 2. Draft created (real `title` + `payloadHash`) + approve result (`result.draftId` & error path)
        val dAdd = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"draft.created","body":{"draft":{"id":"dr-7","workspaceId":"ws-1","sourceThreadId":"t1","title":"新建 QA 团队","payloadHash":"sha256-xyz","kickoffPrompt":"立即开测","status":"pending"}}}""")
        )
        assertEquals(1, dAdd.state.approvals.size)
        assertEquals("新建 QA 团队", dAdd.state.approvals[0].title)
        assertEquals("sha256-xyz", dAdd.state.approvals[0].payloadHash)

        val dFail = WsEnvelopeReducer.reduce(
            dAdd.state,
            JSONObject("""{"type":"draft.approve.result","body":{"ok":false,"error":"payload_hash mismatch"}}""")
        )
        assertEquals(1, dFail.state.approvals.size)
        assertTrue(dFail.needsHostSync)
        assertEquals("payload_hash mismatch", dFail.state.toastMessage)

        val dOk = WsEnvelopeReducer.reduce(
            dAdd.state,
            JSONObject("""{"type":"draft.approve.result","body":{"ok":true,"result":{"draftId":"dr-7","workspaceId":"ws-1"}}}""")
        )
        assertTrue(dOk.state.approvals.isEmpty())

        // 3. Real `workflow.updated` with nested `workflow.status == "blocked"`
        val wfBlocked = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"workflow.updated","threadId":"t1","body":{"threadId":"t1","workflow":{"status":"blocked","blockedReason":"测试失败需重试"}}}""")
        )
        assertEquals("blocked", wfBlocked.state.threads[0].workflowStatus)
        assertEquals(1, wfBlocked.state.approvals.size)
        assertEquals(ApprovalKind.WORKFLOW_GATE, wfBlocked.state.approvals[0].kind)
        assertEquals("blocked", wfBlocked.state.approvals[0].workflowStatus)

        val wfRunning = WsEnvelopeReducer.reduce(
            wfBlocked.state,
            JSONObject("""{"type":"workflow.updated","threadId":"t1","body":{"threadId":"t1","workflow":{"status":"running"}}}""")
        )
        assertTrue(wfRunning.state.approvals.isEmpty())

        // 4. Real `relay.checkpoint.updated` with nested `checkpoint.status == "paused"` and null clear
        val cpPaused = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"relay.checkpoint.updated","threadId":"t1","body":{"threadId":"t1","checkpoint":{"status":"paused","executedTurns":15}}}""")
        )
        assertTrue(cpPaused.state.threads[0].relayCheckpointPaused)
        assertEquals(ApprovalKind.RELAY_CHECKPOINT, cpPaused.state.approvals[0].kind)

        val cpCleared = WsEnvelopeReducer.reduce(
            cpPaused.state,
            JSONObject("""{"type":"relay.checkpoint.updated","threadId":"t1","body":{"threadId":"t1","checkpoint":null}}""")
        )
        assertFalse(cpCleared.state.threads[0].relayCheckpointPaused)
        assertTrue(cpCleared.state.approvals.isEmpty())
    }

    @Test
    fun reducesGlobalErrorHostStatusAndDedupMessages() {
        val base = MuseDeskUiState(
            hosts = listOf(HostSummary(id = "h1", name = "Mac", status = "online")),
            activeHostId = "h1",
            loadingThreadIds = setOf("t1")
        )
        val rErr = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"error","body":{"code":"forbidden","message":"成员无权执行该操作"}}""")
        )
        assertEquals("成员无权执行该操作", rErr.state.toastMessage)
        assertTrue(rErr.state.loadingThreadIds.isEmpty())

        val rOff = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"host.status","hostId":"h1","body":{"online":false,"disconnectCode":"host_disconnected","disconnectReason":"电脑已休眠离线"}}""")
        )
        assertEquals("offline", rOff.state.hosts[0].status)
        assertEquals("电脑已休眠离线", rOff.state.wsNotice)

        val rOn = WsEnvelopeReducer.reduce(
            rOff.state,
            JSONObject("""{"type":"host.status","hostId":"h1","body":{"online":true}}""")
        )
        assertEquals("online", rOn.state.hosts[0].status)
        assertEquals("", rOn.state.wsNotice)

        val optimistic = ChatMessageItem(id = "uc_mob_1", from = "user", text = "hello", clientMsgId = "mob_1")
        val committed = ChatMessageItem(id = "t1_db_42", dbId = 42L, from = "user", text = "hello", clientMsgId = "mob_1")
        val merged = WsEnvelopeReducer.mergeDedupMessages(listOf(optimistic), listOf(committed))
        assertEquals(1, merged.size)
        assertEquals(42L, merged[0].dbId)
    }

    @Test
    fun buildsRealNodeApprovalCommandsAndScopedSubdirectoryAgents() {
        val draftNoHash = cc.musedesk.app.core.ApprovalCardItem(
            id = "dr-1", kind = ApprovalKind.DRAFT, threadId = "dm-sec", threadName = "秘书",
            workspaceId = "ws-1", title = "提案", summary = "摘要", payloadHash = ""
        )
        assertNull(ApprovalProtocolHelper.buildApprovalCommand(draftNoHash, approve = true))

        val draftWithHash = draftNoHash.copy(payloadHash = "sha256-ok")
        val approveCmd = ApprovalProtocolHelper.buildApprovalCommand(draftWithHash, approve = true)!!
        assertEquals("draft.approve", approveCmd.type)
        assertEquals("dr-1", approveCmd.body.getString("draftId"))
        assertEquals("ws-1", approveCmd.body.getString("workspaceId"))
        assertEquals("sha256-ok", approveCmd.body.getString("payloadHash"))

        val blockedWf = cc.musedesk.app.core.ApprovalCardItem(
            id = "wf:t1", kind = ApprovalKind.WORKFLOW_GATE, threadId = "t1", threadName = "群",
            title = "阻塞", summary = "重试", workflowStatus = "blocked"
        )
        val retryCmd = ApprovalProtocolHelper.buildApprovalCommand(blockedWf, approve = true)!!
        assertEquals("workflow.action", retryCmd.type)
        assertEquals("retry", retryCmd.body.getString("action"))

        val waitingWf = blockedWf.copy(workflowStatus = "waiting_approval")
        assertEquals("approve", ApprovalProtocolHelper.buildApprovalCommand(waitingWf, approve = true)!!.body.getString("action"))
        assertEquals("cancel", ApprovalProtocolHelper.buildApprovalCommand(waitingWf, approve = false)!!.body.getString("action"))

        val uiState = MuseDeskUiState(
            workspaces = listOf(WorkspaceSummary(id = "ws-1", name = "Core", rootPath = "/repo/core/")),
            selectedWorkspaceId = "ws-1",
            agents = listOf(
                AgentSummary(id = "a-sub", name = "子目录员工", workspacePath = "/repo/core/mobile"),
                AgentSummary(id = "a-dm", name = "DM归属员工", workspacePath = ""),
                AgentSummary(id = "a-other", name = "其他空间", workspacePath = "/repo/other")
            ),
            threads = listOf(ThreadSummary(id = "dm-a-dm", type = "dm", name = "DM归属员工", agentId = "a-dm", workspaceId = "ws-1"))
        )
        val scopedIds = uiState.scopedAgents().map { it.id }
        assertTrue(scopedIds.contains("a-sub"))
        assertTrue(scopedIds.contains("a-dm"))
        assertFalse(scopedIds.contains("a-other"))
    }
}
