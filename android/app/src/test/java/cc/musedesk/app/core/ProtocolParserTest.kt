package cc.musedesk.app.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolParserTest {

    @Test
    fun parsesOwnAndSharedHostsFromApiHosts() {
        val json = JSONObject(
            """
            {
              "hosts": [
                {"id": "host-1", "name": "Mac Studio", "os": "darwin", "status": "online"}
              ],
              "sharedHosts": [
                {
                  "id": "host-2",
                  "name": "Team Mac",
                  "status": "online",
                  "membershipId": "mem-9",
                  "ownerDisplayName": "Alice",
                  "sharedScope": {"type": "workspace", "id": "ws-alpha", "name": "Alpha"}
                }
              ]
            }
            """.trimIndent()
        )
        val hosts = ProtocolParser.parseHostsList(json)
        assertEquals(2, hosts.size)
        assertEquals("owner", hosts[0].accessRole)
        assertFalse(hosts[0].isSharedMember)

        assertEquals("member", hosts[1].accessRole)
        assertTrue(hosts[1].isSharedMember)
        assertEquals("mem-9", hosts[1].membershipId)
        assertEquals("Alpha", hosts[1].sharedScope?.scopeName)
        assertEquals("Alice", hosts[1].ownerName)
    }

    @Test
    fun parsesHostStateIncludingApprovalsAndSecretary() {
        val body = JSONObject(
            """
            {
              "accessRole": "owner",
              "agents": [
                {"id": "sec-1", "name": "全局秘书", "role": "秘书", "isPlatformAdmin": true},
                {"id": "dev-1", "name": "全栈工程师", "role": "开发", "engine": "antigravity"}
              ],
              "workspaces": [
                {"id": "ws-1", "name": "核心产品", "accentColor": "#34C759"}
              ],
              "threads": [
                {"id": "dm-sec", "type": "dm", "name": "全局秘书", "agentId": "sec-1", "workspaceId": "__general__", "lastMessageAt": 100},
                {"id": "grp-1", "type": "group", "name": "核心研发群", "workspaceId": "ws-1", "members": ["dev-1"], "workflow": {"status": "waiting_approval"}, "relayCheckpoint": {"status": "paused"}, "lastMessageAt": 200}
              ],
              "pendingDrafts": [
                {"id": "draft-1", "status": "pending", "title": "新建测试成员", "payloadHash": "abc123hash", "kickoffPrompt": "马上开始回归测试", "sourceThreadId": "dm-sec", "workspaceId": "ws-1"}
              ],
              "activeAdminPermissions": [
                {"requestId": "perm-1", "threadId": "grp-1", "agentId": "dev-1", "action": "执行部署脚本", "command": "deploy.sh"}
              ]
            }
            """.trimIndent()
        )
        val snap = ProtocolParser.parseHostState(body)
        assertEquals(2, snap.agents.size)
        assertEquals(2, snap.threads.size)
        assertTrue(snap.threads.first { it.id == "dm-sec" }.isPlatformSecretary)
        // 1 draft + 1 admin permission + 1 workflow gate + 1 relay checkpoint
        assertEquals(4, snap.pendingApprovals.size)
        val draftCard = snap.pendingApprovals.first { it.kind == ApprovalKind.DRAFT && it.id == "draft-1" }
        assertEquals("新建测试成员", draftCard.title)
        assertEquals("abc123hash", draftCard.payloadHash)
        assertEquals("马上开始回归测试", draftCard.summary)
        assertTrue(snap.pendingApprovals.any { it.kind == ApprovalKind.PERMISSION && it.id == "perm-1" })
        val wfCard = snap.pendingApprovals.first { it.kind == ApprovalKind.WORKFLOW_GATE }
        assertEquals("waiting_approval", wfCard.workflowStatus)
        assertTrue(snap.pendingApprovals.any { it.kind == ApprovalKind.RELAY_CHECKPOINT })
    }

    @Test
    fun parsesPagedMessagesWithMultiMemberSenderMetadata() {
        val body = JSONObject(
            """
            {
              "threadId": "grp-1",
              "mode": "initial",
              "totalMessages": 55,
              "hasMoreBefore": true,
              "oldestId": 16,
              "newestId": 55,
              "messages": [
                {
                  "id": 55,
                  "from": "user",
                  "text": "请继续推进",
                  "ts": 1700000000000,
                  "senderUserId": "u-bob",
                  "senderName": "Bob",
                  "senderRole": "member"
                }
              ]
            }
            """.trimIndent()
        )
        val page = ProtocolParser.parseMessagesPage(body, "")
        assertEquals("grp-1", page.threadId)
        assertTrue(page.hasMoreBefore)
        assertEquals(1, page.messages.size)
        assertEquals("Bob", page.messages[0].senderName)
        assertEquals("member", page.messages[0].senderRole)
    }

    @Test
    fun detectsMembershipRevokedCloseCode4003() {
        assertTrue(ProtocolParser.isMembershipRevokedClose(4003, ""))
        assertTrue(ProtocolParser.isMembershipRevokedClose(1008, "membership_revoked"))
        assertFalse(ProtocolParser.isMembershipRevokedClose(1000, "normal"))
    }
}
