package cc.musedesk.app

import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.HubRecipeStep
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.data.buildCreatedInviteUrl
import cc.musedesk.app.data.extractApiErrorMessage
import cc.musedesk.app.data.parseAcceptInviteResult
import cc.musedesk.app.data.parseAuthResponse
import cc.musedesk.app.ui.screens.buildHubWorkspaceOptions
import cc.musedesk.app.ui.screens.canDecideApproval
import cc.musedesk.app.ui.screens.canTriggerHubImport
import cc.musedesk.app.ui.screens.formatApprovalKindLabel
import cc.musedesk.app.ui.screens.formatApprovalWorkspaceSubtitle
import cc.musedesk.app.ui.screens.formatHubDowngradeNotice
import cc.musedesk.app.ui.screens.formatHubRecipeStepsSummary
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8UApiHubApprovalRegressionTest {

    @Test
    fun apiHelpersErrorPriorityAuthFailClosedAndInviteFallbacks() {
        val both = JSONObject().put("message", "密码错误").put("error", "invalid_credentials")
        assertEquals("密码错误", extractApiErrorMessage(both, 401))
        val onlyErr = JSONObject().put("message", "  ").put("error", "rate_limited")
        assertEquals("rate_limited", extractApiErrorMessage(onlyErr, 429))
        assertEquals("请求失败 (502)", extractApiErrorMessage(null, 502))

        val missingTok = parseAuthResponse(JSONObject().put("token", "  "), 200, "a@b.com", "Alice", "未返回令牌")
        assertFalse(missingTok.ok)
        assertEquals("未返回令牌", missingTok.error)

        val validAuth = parseAuthResponse(JSONObject().put("token", " tok-1 "), 200, "dev@musedesk.cc", "", "err")
        assertTrue(validAuth.ok)
        assertEquals("tok-1", validAuth.data?.token)
        assertEquals("dev", validAuth.data?.user?.displayName)

        val fromShared = parseAcceptInviteResult(
            JSONObject().put("sharedHost", JSONObject().put("id", "h-1").put("name", "Studio"))
                .put("hostId", "h-2").put("membership", JSONObject().put("hostId", "h-3"))
        )
        assertEquals("h-1", fromShared.hostId)
        assertEquals("Studio", fromShared.hostName)
        val fromRoot = parseAcceptInviteResult(JSONObject().put("hostId", "h-2").put("membership", JSONObject().put("hostId", "h-3")))
        assertEquals("h-2", fromRoot.hostId)
        val fromMem = parseAcceptInviteResult(JSONObject().put("membership", JSONObject().put("hostId", "h-3")))
        assertEquals("h-3", fromMem.hostId)

        assertEquals("https://x.io/custom", buildCreatedInviteUrl("https://musedesk.cc", "t1", " https://x.io/custom "))
        assertEquals("https://musedesk.cc/invite/a%2Fb+c".replace("+", "%2B"), buildCreatedInviteUrl("https://musedesk.cc/", "a/b+c", ""))
        assertEquals("", buildCreatedInviteUrl("https://musedesk.cc", "", ""))
    }

    @Test
    fun hubWorkspaceOptionsImportGatingStepsAndDowngradeNotice() {
        val opts = buildHubWorkspaceOptions(
            listOf(
                WorkspaceSummary(id = "ws-a", name = "研发空间"),
                WorkspaceSummary(id = ProtocolParser.GENERAL_WORKSPACE_ID, name = "重复通用"),
                WorkspaceSummary(id = "ws-a", name = "重复研发"),
                WorkspaceSummary(id = "ws-b", name = "增长空间")
            )
        )
        assertEquals(listOf(ProtocolParser.GENERAL_WORKSPACE_ID to "通用空间", "ws-a" to "研发空间", "ws-b" to "增长空间"), opts)

        assertTrue(canTriggerHubImport(WsConnState.CONNECTED, importing = false))
        assertFalse(canTriggerHubImport(WsConnState.DISCONNECTED, importing = false))
        assertFalse(canTriggerHubImport(WsConnState.CONNECTED, importing = true))

        val steps = listOf(HubRecipeStep("需求拆解", "pm"), HubRecipeStep("研发自测", "dev"))
        assertEquals("1. 需求拆解 → 2. 研发自测", formatHubRecipeStepsSummary(steps))
        assertEquals("", formatHubDowngradeNotice(0))
        assertEquals("安全降级：2 位高权限成员已自动降级为手动审批（ask）", formatHubDowngradeNotice(2))
    }

    @Test
    fun approvalKindLabelsWorkspaceSubtitleAndSharedMemberGuard() {
        assertEquals("高危操作审批", formatApprovalKindLabel(ApprovalKind.PERMISSION))
        assertEquals("团队草案确认", formatApprovalKindLabel(ApprovalKind.DRAFT))
        assertEquals("阶段拍板", formatApprovalKindLabel(ApprovalKind.WORKFLOW_GATE))
        assertEquals("接力检查点", formatApprovalKindLabel(ApprovalKind.RELAY_CHECKPOINT))

        assertEquals("通用空间 · 阶段拍板", formatApprovalWorkspaceSubtitle("   ", ApprovalKind.WORKFLOW_GATE))
        assertEquals("核心业务 · 高危操作审批", formatApprovalWorkspaceSubtitle("核心业务", ApprovalKind.PERMISSION))

        assertTrue(canDecideApproval(isSharedMember = false))
        assertFalse(canDecideApproval(isSharedMember = true))
    }
}
