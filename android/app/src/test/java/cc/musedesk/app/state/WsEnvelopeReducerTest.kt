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

    @Test
    fun syncsReadCursorsMonotonicallyAcrossHostStateAndBroadcasts() {
        val base = MuseDeskUiState(
            activeHostId = "h1",
            readWatermarks = mapOf("t1" to 10L),
            readTimestamps = mapOf("t1" to 1_000L)
        )
        // 1. host.state with readCursors clears t1 red dot, leaves t2 unread
        val rState = WsEnvelopeReducer.reduce(
            base,
            JSONObject(
                """
                {
                  "type": "host.state",
                  "body": {
                    "accessRole": "owner",
                    "threads": [
                      {"id": "t1", "type": "group", "name": "群1", "lastMessageId": 42, "lastMessageAt": 5000, "lastMessageFrom": "a1"},
                      {"id": "t2", "type": "dm", "name": "员工2", "lastMessageId": 20, "lastMessageAt": 6000, "lastMessageFrom": "a2"}
                    ],
                    "readCursors": {
                      "t1": {"threadId": "t1", "lastReadMsgId": 42, "lastReadTs": 5000, "countableCount": 4}
                    }
                  }
                }
                """.trimIndent()
            )
        )
        val t1 = rState.state.threads.first { it.id == "t1" }
        val t2 = rState.state.threads.first { it.id == "t2" }
        assertFalse(rState.state.isThreadUnread(t1))
        assertTrue(rState.state.isThreadUnread(t2))
        assertEquals(1, rState.state.totalUnreadCount())

        // 2. thread.read.updated advances t2 and NEVER regresses t1 when stale cursor arrives
        val rUpdated = WsEnvelopeReducer.reduce(
            rState.state,
            JSONObject(
                """
                {
                  "type": "thread.read.updated",
                  "body": {
                    "cursors": [
                      {"threadId": "t1", "lastReadMsgId": 12, "lastReadTs": 2000},
                      {"threadId": "t2", "lastReadMsgId": 20, "lastReadTs": 6000}
                    ]
                  }
                }
                """.trimIndent()
            )
        )
        assertEquals(42L, rUpdated.state.readWatermarks["t1"])
        assertEquals(5000L, rUpdated.state.readTimestamps["t1"])
        assertEquals(20L, rUpdated.state.readWatermarks["t2"])
        assertFalse(rUpdated.state.isThreadUnread(rUpdated.state.threads.first { it.id == "t2" }))
        assertEquals(0, rUpdated.state.totalUnreadCount())

        // 3. Switching hosts clears readWatermarks and readTimestamps to prevent cross-host leakage
        val cleared = ReadSyncHelper.clearReadStateForHostSwitch(rUpdated.state)
        assertTrue(cleared.readWatermarks.isEmpty())
        assertTrue(cleared.readTimestamps.isEmpty())
        assertNull(cleared.openThreadId)
    }

    @Test
    fun enforcesSharedMemberNeverEmitsMarkReadAndOwnerDedups() {
        val thread = ThreadSummary(
            id = "grp-1", type = "group", name = "协作群",
            lastMessageId = 55L, lastMessageAt = 9000L, lastMessageFrom = "a1"
        )
        val memberState = MuseDeskUiState(
            activeHostId = "h-shared",
            accessRole = "member",
            hosts = listOf(HostSummary(id = "h-shared", name = "Team", accessRole = "member")),
            threads = listOf(thread),
            openThreadId = "grp-1"
        )
        assertTrue(memberState.isSharedMember)
        assertNull(ReadSyncHelper.buildMarkReadCommand(memberState, "grp-1"))

        val memberPage = WsEnvelopeReducer.reduce(
            memberState,
            JSONObject("""{"type":"thread.messages.page","threadId":"grp-1","body":{"threadId":"grp-1","mode":"initial","newestId":55,"messages":[{"id":55,"from":"a1","text":"done","ts":9000}]}}""")
        )
        assertNull(memberPage.markReadThreadId)

        val memberHostState = WsEnvelopeReducer.reduce(
            memberState,
            JSONObject("""{"type":"host.state","body":{"accessRole":"member","threads":[{"id":"grp-1","type":"group","name":"协作群","lastMessageId":55,"lastMessageAt":9000}]}}""")
        )
        assertNull(memberHostState.markReadThreadId)

        // Owner emits wire-exact `thread.mark_read` and dedups identical cursor
        val ownerState = memberState.copy(
            accessRole = "owner",
            hosts = listOf(HostSummary(id = "h-own", name = "My Mac", accessRole = "owner")),
            activeHostId = "h-own"
        )
        val tracker = ReadSyncTracker()
        val cmd1 = ReadSyncHelper.buildMarkReadCommand(ownerState, "grp-1", tracker.snapshotLastSent())
        assertNotNull(cmd1)
        assertEquals("thread.mark_read", cmd1!!.type)
        assertEquals(55L, cmd1.lastReadMsgId)
        assertEquals(9000L, cmd1.lastReadTs)
        assertEquals(1, cmd1.body.getJSONArray("cursors").length())
        tracker.recordMarkReadSent(cmd1)

        // Same cursor must be deduplicated
        assertNull(ReadSyncHelper.buildMarkReadCommand(ownerState, "grp-1", tracker.snapshotLastSent()))
    }

    @Test
    fun lightsUpNeedsUserOnTurnCompletedExtinguishesOnUserReplyAndCatchesUpOnReconnect() {
        val base = MuseDeskUiState(
            activeHostId = "h1",
            accessRole = "owner",
            openThreadId = "t1",
            threads = listOf(
                ThreadSummary(
                    id = "t1",
                    type = "dm",
                    name = "产品经理",
                    messages = listOf(
                        ChatMessageItem(id = "t1_db_30", dbId = 30L, from = "a1", text = "初版", ts = 1000L),
                        ChatMessageItem(id = "uc_opt_1", dbId = 0L, from = "user", text = "临时消息", ts = 1001L)
                    ),
                    lastMessageId = 30L,
                    lastMessageAt = 1001L
                )
            )
        )

        // 1. turn.completed(needsUserAction=true) lights up needsUser and requests markRead for open owner thread
        val rAwait = WsEnvelopeReducer.reduce(
            base,
            JSONObject("""{"type":"agent.event","threadId":"t1","agentId":"a1","ts":2000,"body":{"kind":"turn.completed","status":"completed","text":"请确认选方案 A 还是 B？","needsUserAction":true}}""")
        )
        assertTrue(rAwait.state.threads[0].needsUser)
        assertEquals("t1", rAwait.markReadThreadId)

        // 2. Reconnect host.state keeps needsUser lit and emits catchUpThreadId with mode="after" & afterId=30 (ignoring dbId=0)
        val rReconnect = WsEnvelopeReducer.reduce(
            rAwait.state,
            JSONObject("""{"type":"host.state","body":{"accessRole":"owner","threads":[{"id":"t1","type":"dm","name":"产品经理","totalMessages":32,"lastMessageId":30,"lastMessageAt":2000,"lastMessageFrom":"a1"}]}}""")
        )
        assertTrue(rReconnect.state.threads[0].needsUser)
        assertEquals("t1", rReconnect.catchUpThreadId)
        val (afterId, fetchBody) = ReadSyncHelper.buildCatchUpFetchBody(rReconnect.state.threads[0])
        assertEquals(30L, afterId)
        assertEquals("after", fetchBody.getString("mode"))
        assertEquals(30L, fetchBody.getLong("afterId"))

        // 3. User reply extinguishes needsUser
        val rReply = WsEnvelopeReducer.reduce(
            rReconnect.state,
            JSONObject("""{"type":"thread.userMessages.committed","threadId":"t1","body":{"threadId":"t1","messages":[{"id":33,"from":"user","text":"选方案 A","ts":3000}]}}""")
        )
        assertFalse(rReply.state.threads[0].needsUser)
    }
}
