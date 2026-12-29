package cc.musedesk.app.state

import cc.musedesk.app.core.HUB_SHARE_MAX_BYTES
import cc.musedesk.app.core.HUB_SHARE_PREFIX
import cc.musedesk.app.core.HubShareParseResult
import cc.musedesk.app.core.OFFICIAL_HUB_RECIPES
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.TEAM_BUNDLE_KIND
import cc.musedesk.app.core.TEAM_BUNDLE_SCHEMA_VERSION
import cc.musedesk.app.core.WorkflowParser
import cc.musedesk.app.core.base64UrlEncode
import cc.musedesk.app.core.buildHubRecipeBundleJson
import cc.musedesk.app.core.fnv1a32Hex
import cc.musedesk.app.core.parseHubShareCode
import cc.musedesk.app.core.resolveImportWorkspaceId
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.StandardCharsets

/**
 * JVM unit tests for US-03A6 (AC-1 & AC-2):
 * 7 official Hub squad recipes, byte-exact Web-compatible MUSEDESK-HUB-V1 share codes,
 * workspaceId normalization, team.bundle.import.result reduction, and WorkflowParser.
 */
class HubAndWorkflowTest {

    @Test
    fun ac1_officialHubRecipes_align1to1WithWebCatalogAndBuildValidAskBundles() {
        assertEquals(7, OFFICIAL_HUB_RECIPES.size)
        val expectedIds = listOf(
            "tpl-content-studio",
            "tpl-proposal-review",
            "tpl-dev-delivery",
            "hub-short-video-remake",
            "hub-market-pain-radar",
            "hub-ideas-inbox",
            "hub-startup-validation"
        )
        assertEquals(expectedIds, OFFICIAL_HUB_RECIPES.map { it.recipeId })
        assertEquals(listOf(3, 3, 4, 3, 3, 3, 4), OFFICIAL_HUB_RECIPES.map { it.steps.size })

        for (recipe in OFFICIAL_HUB_RECIPES) {
            val importBody = buildHubRecipeBundleJson(recipe, "all")
            assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, importBody.getString("workspaceId"))
            val bundle = importBody.getJSONObject("bundle")
            assertEquals(TEAM_BUNDLE_SCHEMA_VERSION, bundle.getInt("schemaVersion"))
            assertEquals(TEAM_BUNDLE_KIND, bundle.getString("kind"))
            val agents = bundle.getJSONArray("agents")
            assertEquals(recipe.members.size, agents.length())
            for (i in 0 until agents.length()) {
                assertEquals("ask", agents.getJSONObject(i).getString("permissionMode"))
            }
            val groups = bundle.getJSONArray("groups")
            assertEquals(1, groups.length())
            assertEquals(
                recipe.steps.size,
                groups.getJSONObject(0).getJSONObject("workflow").getJSONArray("steps").length()
            )
        }
    }

    @Test
    fun ac1_fnv1a32AndShareCode_matchWebTestVectorsAndDowngradePermissions() {
        assertEquals("811c9dc5", fnv1a32Hex(ByteArray(0)))
        assertEquals("4f9f2cab", fnv1a32Hex("hello".toByteArray(StandardCharsets.UTF_8)))
        assertEquals("753cc83b", fnv1a32Hex("MuseDesk 班底".toByteArray(StandardCharsets.UTF_8)))

        // Generated directly by Web Node JS FNV-1a-32 + unpadded Base64URL encoder
        val webGeneratedCode =
            "MUSEDESK-HUB-V1:f7a6a67d.eyJzY2hlbWFWZXJzaW9uIjoxLCJraW5kIjoibXVzZWRlc2sudGVhbV9idW5kbGUiLCJidW5kbGVOYW1lIjoi6Leo56uv5LqS6YCa5rWL6K-V57uEIiwiZGVzY3JpcHRpb24iOiLpqozor4EgV2ViIOS4jiBBbmRyb2lkIEZOVi0xYS0zMiDlrZfoioLnuqfkupLpgJoiLCJhZ2VudHMiOlt7ImxvY2FsUmVmIjoibWVtYmVyXzEiLCJuYW1lIjoi6auY5p2D5ZGY5belIiwicm9sZSI6IuW8gOWPkSIsInBlcm1pc3Npb25Nb2RlIjoiYXV0byJ9LHsibG9jYWxSZWYiOiJtZW1iZXJfMiIsIm5hbWUiOiLlj6ror7vlrqHmoLgiLCJyb2xlIjoi5a6h5qChIiwicGVybWlzc2lvbk1vZGUiOiJyZWFkb25seSJ9XSwiZ3JvdXBzIjpbeyJuYW1lIjoi6Leo56uv5rWL6K-V576kIiwibWVtYmVyUmVmcyI6WyJtZW1iZXJfMSIsIm1lbWJlcl8yIl0sImxlYWRSZWYiOiJtZW1iZXJfMSIsIndvcmtmbG93Ijp7ImdhdGVNb2RlIjoiY2hlY2twb2ludCIsIm1heEJvdW5jZXMiOjIsInN0ZXBzIjpbeyJ0aXRsZSI6IuW8gOWPkeWunueOsCIsIm1lbWJlclJlZiI6Im1lbWJlcl8xIn0seyJ0aXRsZSI6IuWuoeagoeaKiuWFsyIsIm1lbWJlclJlZiI6Im1lbWJlcl8yIiwiaXNSZXZpZXdTdGVwIjp0cnVlLCJyZWplY3RUYXJnZXRTdGVwSW5kZXgiOjB9XX19XX0"

        val res = parseHubShareCode(webGeneratedCode)
        assertTrue("Expected Ok, got $res", res is HubShareParseResult.Ok)
        val preview = (res as HubShareParseResult.Ok).preview
        assertEquals("跨端互通测试组", preview.bundleName)
        assertEquals(2, preview.agentCount)
        assertEquals(1, preview.groupCount)
        assertEquals(listOf("开发实现", "审校把关"), preview.stepTitles)
        assertEquals(1, preview.downgradedCount)
        assertEquals(1, preview.warnings.size)
        val agents = preview.sanitizedBundleJson.getJSONArray("agents")
        assertEquals("ask", agents.getJSONObject(0).getString("permissionMode"))
        assertEquals("readonly", agents.getJSONObject(1).getString("permissionMode"))
    }

    @Test
    fun ac1_parseHubShareCode_rejectsTamperedChecksumOversizeAndBadPrefix() {
        val sampleJson = """{"schemaVersion":1,"kind":"musedesk.team_bundle","bundleName":"Demo","agents":[{"localRef":"m1","name":"A","role":"R","permissionMode":"ask"}]}"""
        val bytes = sampleJson.toByteArray(StandardCharsets.UTF_8)
        val validCode = "$HUB_SHARE_PREFIX${fnv1a32Hex(bytes)}.${base64UrlEncode(bytes)}"
        assertTrue(parseHubShareCode(validCode) is HubShareParseResult.Ok)

        // Tampered checksum
        val tampered = "${HUB_SHARE_PREFIX}00000000.${base64UrlEncode(bytes)}"
        val tamperedRes = parseHubShareCode(tampered)
        assertTrue(tamperedRes is HubShareParseResult.Err)
        assertTrue((tamperedRes as HubShareParseResult.Err).error.contains("校验和"))

        // Bad prefix
        val badPrefixRes = parseHubShareCode("NOT-HUB-CODE:abc.def")
        assertTrue(badPrefixRes is HubShareParseResult.Err)

        // > 32 KB limit
        val huge = HUB_SHARE_PREFIX + "a".repeat(HUB_SHARE_MAX_BYTES + 64)
        val hugeRes = parseHubShareCode(huge)
        assertTrue(hugeRes is HubShareParseResult.Err)
        assertTrue((hugeRes as HubShareParseResult.Err).error.contains("32 KB"))
    }

    @Test
    fun ac1_resolveImportWorkspaceIdAndTeamBundleImportResultReduction() {
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, resolveImportWorkspaceId(""))
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, resolveImportWorkspaceId("all"))
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, resolveImportWorkspaceId("ALL"))
        assertEquals(ProtocolParser.GENERAL_WORKSPACE_ID, resolveImportWorkspaceId("ws_shared"))
        assertEquals("ws_alpha", resolveImportWorkspaceId("ws_alpha"))

        val importingState = MuseDeskUiState(hubImporting = true)
        val okEnv = JSONObject()
            .put("type", "team.bundle.import.result")
            .put(
                "body",
                JSONObject()
                    .put("ok", true)
                    .put("createdAgentIds", JSONArray().put("a1").put("a2").put("a3"))
                    .put("createdGroupIds", JSONArray().put("g1"))
                    .put("warnings", JSONArray())
            )
        val afterOk = WsEnvelopeReducer.reduce(importingState, okEnv).state
        assertFalse(afterOk.hubImporting)
        assertEquals("已导入 3 位员工、1 个群聊", afterOk.toastMessage)
        assertEquals("已导入 3 位员工、1 个群聊", afterOk.hubImportFeedback)

        val errEnv = JSONObject()
            .put("type", "team.bundle.import.result")
            .put("body", JSONObject().put("ok", false).put("error", "当前电脑没有就绪的 AI 引擎"))
        val afterErr = WsEnvelopeReducer.reduce(importingState, errEnv).state
        assertFalse(afterErr.hubImporting)
        assertEquals("当前电脑没有就绪的 AI 引擎", afterErr.toastMessage)
    }

    @Test
    fun ac2_workflowParser_parsesHostStateAndWorkflowUpdatedStepsBouncesAndBlockedReason() {
        assertNull(WorkflowParser.parseWorkflowOverview(null))
        assertNull(WorkflowParser.parseWorkflowOverview(JSONObject().put("status", "idle").put("steps", JSONArray())))

        val hostStateBody = JSONObject(
            """
            {
              "agents": [{"id": "ag_pm", "name": "产品经理"}, {"id": "ag_cr", "name": "代码审查"}],
              "workspaces": [{"id": "ws_alpha", "name": "Alpha"}],
              "threads": [
                {
                  "id": "grp-wf-1",
                  "type": "group",
                  "name": "交付流水线群",
                  "workspaceId": "ws_alpha",
                  "members": ["ag_pm", "ag_cr"],
                  "workflow": {
                    "gateMode": "checkpoint",
                    "status": "running",
                    "goal": "完成 v0.6.32 发版",
                    "currentStepIndex": 1,
                    "maxBounces": 2,
                    "blockedReason": "",
                    "steps": [
                      {"stepId": "step_1", "title": "需求拆解", "agentId": "ag_pm", "status": "done", "isReviewStep": false, "bounceCount": 0},
                      {"stepId": "step_2", "title": "边界审查", "agentId": "ag_cr", "status": "running", "isReviewStep": true, "bounceCount": 1, "lastRejectReason": "缺少空值单测"}
                    ]
                  }
                }
              ]
            }
            """.trimIndent()
        )
        val snap = ProtocolParser.parseHostState(hostStateBody)
        val th = snap.threads.first { it.id == "grp-wf-1" }
        assertNotNull(th.workflow)
        assertEquals("running", th.workflowStatus)
        assertEquals("完成 v0.6.32 发版", th.workflow!!.goal)
        assertEquals(1, th.workflow!!.currentStepIndex)
        assertEquals(2, th.workflow!!.steps.size)
        assertTrue(th.workflow!!.steps[1].isReviewStep)
        assertEquals(1, th.workflow!!.steps[1].bounceCount)
        assertEquals("缺少空值单测", th.workflow!!.steps[1].lastRejectReason)

        val baseState = MuseDeskUiState(threads = snap.threads, agents = snap.agents, workspaces = snap.workspaces)
        val updatedEnv = JSONObject(
            """
            {
              "type": "workflow.updated",
              "threadId": "grp-wf-1",
              "body": {
                "threadId": "grp-wf-1",
                "workflow": {
                  "gateMode": "checkpoint",
                  "status": "blocked",
                  "goal": "完成 v0.6.32 发版",
                  "currentStepIndex": 1,
                  "maxBounces": 2,
                  "blockedReason": "连续打回已达上限，请老板拍板",
                  "steps": [
                    {"stepId": "step_1", "title": "需求拆解", "agentId": "ag_pm", "status": "done", "bounceCount": 0},
                    {"stepId": "step_2", "title": "边界审查", "agentId": "ag_cr", "status": "blocked", "isReviewStep": true, "bounceCount": 2, "lastRejectReason": "仍缺少端口校验"}
                  ]
                }
              }
            }
            """.trimIndent()
        )
        val reduced = WsEnvelopeReducer.reduce(baseState, updatedEnv).state
        val updatedTh = reduced.threads.first { it.id == "grp-wf-1" }
        assertEquals("blocked", updatedTh.workflowStatus)
        assertEquals("blocked", updatedTh.workflow!!.status)
        assertEquals("连续打回已达上限，请老板拍板", updatedTh.workflow!!.blockedReason)
        assertEquals(2, updatedTh.workflow!!.steps[1].bounceCount)
        assertEquals("仍缺少端口校验", updatedTh.workflow!!.steps[1].lastRejectReason)
        assertTrue(reduced.approvals.any { it.id == "wf:grp-wf-1" && it.workflowStatus == "blocked" })
    }
}
