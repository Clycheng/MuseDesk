package cc.musedesk.app.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure JVM unit tests for Wave 6H (`US-03A8`):
 * - Tab & Approvals copy / header formatting
 * - SwipeableThreadRow offset clamping & snap-open/snap-close thresholds
 * - Voice ASR-unavailable auto-fallback to keyboard mode
 * - Group chat topbar subtitle with member count vs typing vs DM workspace
 */
class UiPolishAndSwipeTest {

    @Test
    fun approvalsCopyAndHeaderFormatting_alignWithPrototype() {
        assertEquals("待拍板", UiPolishHelpers.TAB_APPROVALS_LABEL)
        assertEquals("我", UiPolishHelpers.TAB_PROFILE_LABEL)
        assertEquals("全部处理完了，AI 团队正在后台推进", UiPolishHelpers.APPROVALS_EMPTY_TEXT)
        assertEquals("待拍板", UiPolishHelpers.formatApprovalsHeaderTitle(0))
        assertEquals("待拍板 (3)", UiPolishHelpers.formatApprovalsHeaderTitle(3))
    }

    @Test
    fun swipeMath_clampsAndSnapsAt42PercentThreshold() {
        val maxReveal = 288f
        assertEquals(0f, UiPolishHelpers.clampSwipeOffset(40f, maxReveal), 0.01f)
        assertEquals(-120f, UiPolishHelpers.clampSwipeOffset(-120f, maxReveal), 0.01f)
        assertEquals(-288f, UiPolishHelpers.clampSwipeOffset(-500f, maxReveal), 0.01f)

        // Below 42% snaps back closed
        assertEquals(0f, UiPolishHelpers.resolveSwipeTargetOffset(-100f, maxReveal), 0.01f)
        // Past 42% snaps open
        assertEquals(-288f, UiPolishHelpers.resolveSwipeTargetOffset(-130f, maxReveal), 0.01f)
    }

    @Test
    fun voiceFallback_onlyTriggersOnUnavailableOrPermissionErrors() {
        assertTrue(UiPolishHelpers.shouldFallbackVoiceToKeyboard("当前设备未启用系统语音识别，请使用输入法语音或键盘输入"))
        assertTrue(UiPolishHelpers.shouldFallbackVoiceToKeyboard("无法初始化系统语音识别，请改用键盘输入"))
        assertTrue(UiPolishHelpers.shouldFallbackVoiceToKeyboard("启动语音识别失败，请改用键盘输入"))
        assertTrue(UiPolishHelpers.shouldFallbackVoiceToKeyboard("语音识别暂不可用，请改用键盘或输入法语音"))
        assertTrue(UiPolishHelpers.shouldFallbackVoiceToKeyboard("未授予麦克风权限，可在系统设置中开启或直接使用键盘输入"))

        // Transient capture misses should keep voice mode active for retry
        assertFalse(UiPolishHelpers.shouldFallbackVoiceToKeyboard(""))
        assertFalse(UiPolishHelpers.shouldFallbackVoiceToKeyboard("未识别到语音内容，请靠近麦克风重试"))
        assertFalse(UiPolishHelpers.shouldFallbackVoiceToKeyboard("麦克风采集异常，请稍后重试"))
    }

    @Test
    fun chatSubtitle_showsTypingThenGroupMemberCountThenWorkspace() {
        val groupThread = ThreadSummary(
            id = "grp-1",
            type = "group",
            name = "研发群",
            members = listOf("a1", "a2", "a3"),
            workspaceId = "ws_alpha"
        )
        assertEquals(
            "3 位成员 · Alpha",
            UiPolishHelpers.formatChatSubtitle(groupThread, mapOf("a1" to "后端"), "Alpha")
        )
        val typingGroup = groupThread.copy(typingAgentIds = listOf("a1"))
        assertEquals(
            "后端 正在思考…",
            UiPolishHelpers.formatChatSubtitle(typingGroup, mapOf("a1" to "后端"), "Alpha")
        )
        val dmThread = ThreadSummary(id = "dm-a1", type = "dm", name = "后端", workspaceId = "ws_alpha")
        assertEquals(
            "Alpha",
            UiPolishHelpers.formatChatSubtitle(dmThread, mapOf("a1" to "后端"), "Alpha")
        )
    }
}
