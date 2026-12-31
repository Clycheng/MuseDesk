package cc.musedesk.app

import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.TeamInviteItem
import cc.musedesk.app.core.TeamMemberItem
import cc.musedesk.app.core.ThreadMemoryItem
import cc.musedesk.app.state.resolveChosenActiveHostId
import cc.musedesk.app.state.validateTeamScopeUpdatePrecheck
import cc.musedesk.app.ui.screens.MemoryHealthLevel
import cc.musedesk.app.ui.screens.classifyMemoryHealthLevel
import cc.musedesk.app.ui.screens.partitionAndSortThreadMemories
import cc.musedesk.app.ui.screens.shouldAutoLockQuickSlot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8PRestModelsMemoryRegressionTest {

    @Test
    fun restHostSelectionAndTeamScopePrecheckEnforceOwnerAndValidation() {
        val h1 = HostSummary(id = "h1", name = "Offline", status = "offline")
        val h2 = HostSummary(id = "h2", name = "Online", status = "online")
        assertEquals("h1", resolveChosenActiveHostId(listOf(h1, h2), "h1"))
        assertEquals("h2", resolveChosenActiveHostId(listOf(h1, h2), "missing"))
        assertEquals("h1", resolveChosenActiveHostId(listOf(h1), "missing"))
        assertEquals("", resolveChosenActiveHostId(emptyList(), "h1"))

        assertEquals("仅主机所有者可调整成员授权范围", validateTeamScopeUpdatePrecheck(true, "tok", "m1", "workspace", "ws1"))
        assertEquals("当前会话无效，请重新登录后重试", validateTeamScopeUpdatePrecheck(false, " ", "m1", "workspace", "ws1"))
        assertEquals("当前会话无效，请重新登录后重试", validateTeamScopeUpdatePrecheck(false, "tok", "", "workspace", "ws1"))
        assertNotNull(validateTeamScopeUpdatePrecheck(false, "tok", "m1", "invalid", "ws1"))
        assertNull(validateTeamScopeUpdatePrecheck(false, "tok", "m1", "workspace", "ws_dev"))
    }

    @Test
    fun hostSummaryAndSplitCollabModelsPreserveFourIsolationStates() {
        val owner = HostSummary(id = "h1", name = "Own", accessRole = "owner")
        val shared = HostSummary(id = "h2", name = "Sh", accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        val isolated = HostSummary(id = "h3", name = "Iso", accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT)

        assertFalse(owner.isNonOwner || owner.isIsolatedTenant || owner.isSharedScopeMember || owner.isSharedMember)
        assertTrue(shared.isNonOwner && !shared.isIsolatedTenant && shared.isSharedScopeMember && shared.isSharedMember)
        assertTrue(isolated.isNonOwner && isolated.isIsolatedTenant && !isolated.isSharedScopeMember && !isolated.isSharedMember)

        val invIso = TeamInviteItem("i1", "workspace", "ws1", "空间", 1, 0, "", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT)
        val memShared = TeamMemberItem("m1", "u1", "Bob", "workspace", "ws1", "空间", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        assertTrue(invIso.isIsolatedTenant)
        assertFalse(memShared.isIsolatedTenant)
    }

    @Test
    fun threadMemoryHealthClassificationSortingAndAutoLockGuard() {
        assertEquals(MemoryHealthLevel.NORMAL, classifyMemoryHealthLevel(-10, 70, 78))
        assertEquals(MemoryHealthLevel.NORMAL, classifyMemoryHealthLevel(69, 70, 78))
        assertEquals(MemoryHealthLevel.SOFT_WARN, classifyMemoryHealthLevel(70, 70, 78))
        assertEquals(MemoryHealthLevel.SOFT_WARN, classifyMemoryHealthLevel(77, 70, 78))
        assertEquals(MemoryHealthLevel.HARD_CRITICAL, classifyMemoryHealthLevel(78, 70, 78))
        assertEquals(MemoryHealthLevel.HARD_CRITICAL, classifyMemoryHealthLevel(150, 70, 78))

        val items = listOf(
            ThreadMemoryItem("1", "t1", "decision", "A", locked = false, status = "active"),
            ThreadMemoryItem("2", "t1", "constraint", "B", locked = true, status = "active"),
            ThreadMemoryItem("3", "t1", "dead_end", "C", locked = true, status = "archived")
        )
        val (active, archived) = partitionAndSortThreadMemories(items)
        assertEquals(listOf("2", "1"), active.map { it.id })
        assertEquals(listOf("3"), archived.map { it.id })

        assertTrue(shouldAutoLockQuickSlot("constraint"))
        assertFalse(shouldAutoLockQuickSlot("decision"))
        assertFalse(shouldAutoLockQuickSlot("dead_end"))
    }
}
