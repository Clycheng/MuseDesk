package cc.musedesk.app

import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.state.MaintenanceCategoryUi
import cc.musedesk.app.ui.screens.canTriggerMaintenanceAction
import cc.musedesk.app.ui.screens.filterLocalMatchedThreads
import cc.musedesk.app.ui.screens.formatScheduleRuleLabel
import cc.musedesk.app.ui.screens.formatSearchScopeBadge
import cc.musedesk.app.ui.screens.isCategoryExcludedFromAutoClean
import cc.musedesk.app.ui.screens.isScheduleRowRunning
import cc.musedesk.app.ui.screens.resolveCategoryDisplayBytes
import cc.musedesk.app.ui.screens.resolveScheduleStatusLabel
import cc.musedesk.app.ui.screens.sanitizeSearchPreview
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8QMaintSearchScheduleRegressionTest {

    @Test
    fun hostMaintenanceHelpersPreserveSafetyAndActionGates() {
        val l1Safe = MaintenanceCategoryUi("L1", "logs", "Logs", safeAuto = true, itemCount = 3, reclaimableBytes = 4096L, freedBytes = 1024L, skippedCount = 0)
        val l4SafeFlag = MaintenanceCategoryUi("L4", "dev", "DevCache", safeAuto = true, itemCount = 1, reclaimableBytes = 0L, freedBytes = 2048L, skippedCount = 0)
        val l2Unsafe = MaintenanceCategoryUi("L2", "tmp", "Tmp", safeAuto = false, itemCount = 2, reclaimableBytes = 0L, freedBytes = 0L, skippedCount = 1)

        assertFalse(isCategoryExcludedFromAutoClean(l1Safe))
        assertTrue(isCategoryExcludedFromAutoClean(l4SafeFlag))
        assertTrue(isCategoryExcludedFromAutoClean(l2Unsafe))

        assertEquals(4096L, resolveCategoryDisplayBytes(l1Safe))
        assertEquals(2048L, resolveCategoryDisplayBytes(l4SafeFlag))
        assertEquals(0L, resolveCategoryDisplayBytes(l2Unsafe))

        assertTrue(canTriggerMaintenanceAction(isOnline = true, isBusy = false))
        assertFalse(canTriggerMaintenanceAction(isOnline = false, isBusy = false))
        assertFalse(canTriggerMaintenanceAction(isOnline = true, isBusy = true))
    }

    @Test
    fun workspaceSearchHelpersPreserveIsolationLimitAndSanitization() {
        val threads = (1..15).map { idx ->
            ThreadSummary(
                id = "t$idx",
                type = "group",
                name = "Alpha Thread $idx",
                workspaceId = if (idx % 2 == 0) "ws-b" else "ws-a",
                lastMessagePreview = "Preview <!--MUSEDESK_DETAILS--> item $idx",
                lastMessageAt = idx * 100L
            )
        } + ThreadSummary(
            id = "t-preview-only",
            type = "dm",
            name = "Other",
            workspaceId = "ws-a",
            lastMessagePreview = "contains ALPHA in body",
            lastMessageAt = 9999L
        )

        assertTrue(filterLocalMatchedThreads(threads, "ws-a", "").isEmpty())

        val wsAMatches = filterLocalMatchedThreads(threads, "ws-a", "alpha")
        assertTrue(wsAMatches.all { it.workspaceId == "ws-a" })
        assertEquals("t-preview-only", wsAMatches.first().id)
        assertEquals(9, wsAMatches.size)

        val allMatches = filterLocalMatchedThreads(threads, "all", "alpha")
        assertEquals(12, allMatches.size)
        assertEquals("t-preview-only", allMatches.first().id)
        assertEquals("t15", allMatches[1].id)

        assertEquals("已授权范围 · 产品群", formatSearchScopeBadge(true, "产品群", "默认空间"))
        assertEquals("已授权范围 · 受邀协作", formatSearchScopeBadge(true, "", "默认空间"))
        assertEquals("仅搜：默认空间", formatSearchScopeBadge(false, "ignored", "默认空间"))
        assertEquals("Hello world", sanitizeSearchPreview("  Hello<!--MUSEDESK_DETAILS-->world  "))
    }

    @Test
    fun scheduleCardHelpersPreserveStatusRuleAndRunningState() {
        assertEquals("运行中", resolveScheduleStatusLabel("RUNNING"))
        assertEquals("成功", resolveScheduleStatusLabel("ok"))
        assertEquals("异常", resolveScheduleStatusLabel("error"))
        assertEquals("已跳过", resolveScheduleStatusLabel("skipped"))
        assertEquals("未运行", resolveScheduleStatusLabel(""))

        assertEquals("单次执行", formatScheduleRuleLabel("once", "0 9 * * *"))
        assertEquals("0 9 * * *", formatScheduleRuleLabel("cron", "0 9 * * *"))
        assertEquals("周期执行", formatScheduleRuleLabel("cron", "   "))

        assertTrue(isScheduleRowRunning("running", false))
        assertTrue(isScheduleRowRunning("RUNNING", false))
        assertTrue(isScheduleRowRunning("ok", true))
        assertFalse(isScheduleRowRunning("ok", false))
    }
}
