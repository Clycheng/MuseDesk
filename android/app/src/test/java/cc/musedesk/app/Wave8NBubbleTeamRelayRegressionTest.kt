package cc.musedesk.app

import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.ChatMessageItem
import cc.musedesk.app.core.RelayCheckpointSummary
import cc.musedesk.app.core.StepLogEntry
import cc.musedesk.app.ui.screens.canDeleteManagedAgent
import cc.musedesk.app.ui.screens.canMutateGroupMember
import cc.musedesk.app.ui.screens.filterAddableGroupAgents
import cc.musedesk.app.ui.screens.formatRelayCheckpointProgress
import cc.musedesk.app.ui.screens.formatStepEntryLine
import cc.musedesk.app.ui.screens.formatStepsToggleLabel
import cc.musedesk.app.ui.screens.resolveBubbleSenderFlags
import cc.musedesk.app.ui.screens.resolveRelayContinueBonus
import cc.musedesk.app.ui.screens.resolveRuntimePrimaryActionLabel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8NBubbleTeamRelayRegressionTest {

    @Test
    fun bubbleSenderFlagsAndStepFormattersAreMutuallyExclusive() {
        val ownMsg = ChatMessageItem(id = "m1", from = "user", text = "hi", senderUserId = "u_me")
        val memberMsg = ChatMessageItem(id = "m2", from = "user", text = "hello", senderUserId = "u_bob", senderRole = "member")
        val aiMsg = ChatMessageItem(id = "m3", from = "ag_1", text = "done")

        val ownFlags = resolveBubbleSenderFlags(ownMsg, "u_me")
        assertTrue(ownFlags.isUser && ownFlags.isOwnBubble && !ownFlags.isOtherMember)

        val memberFlags = resolveBubbleSenderFlags(memberMsg, "u_me")
        assertTrue(memberFlags.isUser && memberFlags.isOtherMember && !memberFlags.isOwnBubble)

        val aiFlags = resolveBubbleSenderFlags(aiMsg, "u_me")
        assertTrue(!aiFlags.isUser && !aiFlags.isOwnBubble && !aiFlags.isOtherMember)

        assertEquals("正在加载执行轨迹…", formatStepsToggleLabel(loading = true, expanded = false, count = 3))
        assertEquals("收起执行轨迹 (4)", formatStepsToggleLabel(loading = false, expanded = true, count = 4))
        assertEquals("查看执行轨迹 (2) →", formatStepsToggleLabel(loading = false, expanded = false, count = 2))
        assertEquals("查看执行轨迹 →", formatStepsToggleLabel(loading = false, expanded = false, count = 0))

        assertEquals("read_file · 读取规格书", formatStepEntryLine(StepLogEntry("s1", "read_file", "读取规格书")))
        assertEquals("run_tests", formatStepEntryLine(StepLogEntry("s2", "run_tests", "")))
    }

    @Test
    fun teamManageGuardsProtectSecretaryLeadAndFilterMembers() {
        val secretary = AgentSummary(id = "ag_sec", name = "平台秘书", isPlatformAdmin = true)
        val dev = AgentSummary(id = "ag_dev", name = "周航", isPlatformAdmin = false)
        val qa = AgentSummary(id = "ag_qa", name = "测试", isPlatformAdmin = false)

        assertFalse(canDeleteManagedAgent(secretary))
        assertTrue(canDeleteManagedAgent(dev))

        assertFalse(canMutateGroupMember("ag_dev", "ag_dev"))
        assertTrue(canMutateGroupMember("ag_qa", "ag_dev"))

        val addable = filterAddableGroupAgents(listOf(secretary, dev, qa), setOf("ag_dev"))
        assertEquals(listOf("ag_sec", "ag_qa"), addable.map { it.id })
    }

    @Test
    fun relayCheckpointProgressBonusAndRuntimePrimaryLabel() {
        assertEquals(10, resolveRelayContinueBonus(null))
        assertEquals(1, resolveRelayContinueBonus(RelayCheckpointSummary(nextContinueBonus = 0)))
        assertEquals(1, resolveRelayContinueBonus(RelayCheckpointSummary(nextContinueBonus = -5)))
        assertEquals(15, resolveRelayContinueBonus(RelayCheckpointSummary(nextContinueBonus = 15)))

        assertEquals("群聊接力已达本轮上限，等待你确认是否继续", formatRelayCheckpointProgress(null))
        assertEquals("群聊接力已达本轮上限，等待你确认是否继续", formatRelayCheckpointProgress(RelayCheckpointSummary(roundLimit = 0)))
        assertEquals("已讨论 15/15 轮，已暂停等待确认", formatRelayCheckpointProgress(RelayCheckpointSummary(executedTurns = 15, roundLimit = 15)))

        assertEquals("继续推进", resolveRuntimePrimaryActionLabel("stalled"))
        assertEquals("继续", resolveRuntimePrimaryActionLabel("AWAITING_APPROVAL"))
        assertEquals("恢复推进", resolveRuntimePrimaryActionLabel("user_stopped"))
    }
}
