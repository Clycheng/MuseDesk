package cc.musedesk.app

import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.screens.formatThreadPreview
import cc.musedesk.app.ui.screens.shouldShowChatGeneratingBar
import cc.musedesk.app.ui.screens.shouldShowMessagesSchedules
import cc.musedesk.app.ui.screens.shouldShowNeedsUserBadge
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8IScreenHelpersRegressionTest {

    @Test
    fun formatThreadPreviewStripsDetailsMarkerNewlinesAndAppliesTypeFallback() {
        assertEquals(
            "第一行 详情内容 第二行",
            formatThreadPreview("第一行<!--MUSEDESK_DETAILS-->详情内容\n第二行", "group")
        )
        assertEquals("团队群聊", formatThreadPreview("  <!--MUSEDESK_DETAILS--> \n ", "group"))
        assertEquals("点击开始对话", formatThreadPreview("", "dm"))
    }

    @Test
    fun messagesAndChatGuardsRespectOwnerIsolatedAndSharedScopeMatrix() {
        val owner = MuseDeskUiState(accessRole = "owner", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)
        val isolated = MuseDeskUiState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT)
        val shared = MuseDeskUiState(accessRole = "member", accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE)

        // MessagesTab schedules icon & needsUser badge: Owner + isolated_tenant allowed; shared_scope hidden
        assertTrue(shouldShowMessagesSchedules(owner.isSharedMember))
        assertTrue(shouldShowMessagesSchedules(isolated.isSharedMember))
        assertFalse(shouldShowMessagesSchedules(shared.isSharedMember))

        assertTrue(shouldShowNeedsUserBadge(needsUser = true, isSharedMember = owner.isSharedMember))
        assertTrue(shouldShowNeedsUserBadge(needsUser = true, isSharedMember = isolated.isSharedMember))
        assertFalse(shouldShowNeedsUserBadge(needsUser = false, isSharedMember = owner.isSharedMember))
        assertFalse(shouldShowNeedsUserBadge(needsUser = true, isSharedMember = shared.isSharedMember))

        // ChatScreen stop-generating bar: Owner + isolated_tenant when typing or running; shared_scope always hidden
        assertTrue(shouldShowChatGeneratingBar(owner.isSharedMember, listOf("ag-1"), "idle"))
        assertTrue(shouldShowChatGeneratingBar(isolated.isSharedMember, emptyList(), "running"))
        assertFalse(shouldShowChatGeneratingBar(owner.isSharedMember, emptyList(), "idle"))
        assertFalse(shouldShowChatGeneratingBar(shared.isSharedMember, listOf("ag-1"), "running"))
    }
}
