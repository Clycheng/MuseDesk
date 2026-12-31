package cc.musedesk.app

import cc.musedesk.app.core.AccountPoolItem
import cc.musedesk.app.core.HUB_SHARE_PREFIX
import cc.musedesk.app.core.HubShareParseResult
import cc.musedesk.app.core.OFFICIAL_HUB_RECIPES
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.TeamMemberItem
import cc.musedesk.app.core.base64UrlEncode
import cc.musedesk.app.core.buildHubRecipeBundleJson
import cc.musedesk.app.core.fnv1a32Hex
import cc.musedesk.app.core.parseHubShareCode
import cc.musedesk.app.ui.screens.AccountPoolQuotaTone
import cc.musedesk.app.ui.screens.canDeletePoolAccount
import cc.musedesk.app.ui.screens.canEditMemberScope
import cc.musedesk.app.ui.screens.classifyQuotaTone
import cc.musedesk.app.ui.screens.formatAccountPoolStatusLine
import cc.musedesk.app.ui.screens.resolveMemberScopeLabel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.StandardCharsets

class Wave8LInviteHubPoolRegressionTest {

    @Test
    fun teamMemberScopeGuardsPreserveIsolationAndLabels() {
        val isolated = TeamMemberItem(
            id = "m1", memberUserId = "u1", memberName = "Alice",
            scopeType = "workspace", scopeId = "ws_1", scopeName = "研发",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT, tenantId = "t1"
        )
        val sharedGroup = TeamMemberItem(
            id = "m2", memberUserId = "u2", memberName = "Bob",
            scopeType = "group", scopeId = "g1", scopeName = "核心群",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE
        )
        val sharedWs = TeamMemberItem(
            id = "m3", memberUserId = "u3", memberName = "Carol",
            scopeType = "workspace", scopeId = "ws_2", scopeName = "增长空间",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE
        )
        val emptyScope = sharedWs.copy(id = "m4", scopeName = "   ")

        assertFalse(canEditMemberScope(isolated))
        assertTrue(canEditMemberScope(sharedGroup))
        assertTrue(canEditMemberScope(sharedWs))

        assertEquals("独立隔离区 · 零知情硬隔离", resolveMemberScopeLabel(isolated))
        assertEquals("共享单群 · 核心群", resolveMemberScopeLabel(sharedGroup))
        assertEquals("共享工作区 · 增长空间", resolveMemberScopeLabel(sharedWs))
        assertEquals("共享工作区", resolveMemberScopeLabel(emptyScope))
    }

    @Test
    fun officialHubRecipesAndShareCodeSecurityDowngradeIntact() {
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
        assertTrue(OFFICIAL_HUB_RECIPES.all { it.members.isNotEmpty() && it.steps.isNotEmpty() })

        val recipe = OFFICIAL_HUB_RECIPES.first()
        val importBody = buildHubRecipeBundleJson(recipe, "ws_alpha")
        assertEquals("ws_alpha", importBody.getString("workspaceId"))
        val bundle = importBody.getJSONObject("bundle")
        bundle.getJSONArray("agents").getJSONObject(0).put("permissionMode", "auto")

        val rawBytes = bundle.toString().toByteArray(StandardCharsets.UTF_8)
        val shareCode = "$HUB_SHARE_PREFIX${fnv1a32Hex(rawBytes)}.${base64UrlEncode(rawBytes)}"
        val parsed = parseHubShareCode(shareCode)
        assertTrue(parsed is HubShareParseResult.Ok)
        val preview = (parsed as HubShareParseResult.Ok).preview
        assertEquals(recipe.name, preview.bundleName)
        assertEquals(recipe.members.size, preview.agentCount)
        assertEquals(1, preview.downgradedCount)
        assertEquals("ask", preview.sanitizedBundleJson.getJSONArray("agents").getJSONObject(0).getString("permissionMode"))
        assertEquals(1, preview.warnings.size)
    }

    @Test
    fun accountPoolQuotaToneDeleteGuardAndStatusLine() {
        assertEquals(AccountPoolQuotaTone.UNKNOWN, classifyQuotaTone(null))
        assertEquals(AccountPoolQuotaTone.DANGER, classifyQuotaTone(0))
        assertEquals(AccountPoolQuotaTone.DANGER, classifyQuotaTone(10))
        assertEquals(AccountPoolQuotaTone.WARN, classifyQuotaTone(11))
        assertEquals(AccountPoolQuotaTone.WARN, classifyQuotaTone(20))
        assertEquals(AccountPoolQuotaTone.OK, classifyQuotaTone(21))
        assertEquals(AccountPoolQuotaTone.OK, classifyQuotaTone(100))

        val defaultSlot = AccountPoolItem(id = "a1", engine = "codex", name = "主号", isDefault = true, loggedIn = true, accountLabel = "me@a.com", planLabel = "Pro")
        val backupSlot = AccountPoolItem(id = "a2", engine = "codex", name = "备号", isDefault = false, loggedIn = true)
        val loggedOut = AccountPoolItem(id = "a3", engine = "codex", name = "新槽位", isDefault = false, loggedIn = false)

        assertFalse(canDeletePoolAccount(defaultSlot))
        assertTrue(canDeletePoolAccount(backupSlot))
        assertEquals("me@a.com · Pro", formatAccountPoolStatusLine(defaultSlot))
        assertEquals("已登录", formatAccountPoolStatusLine(backupSlot))
        assertEquals("未登录（需在宿主机终端执行登录命令）", formatAccountPoolStatusLine(loggedOut))
    }
}
