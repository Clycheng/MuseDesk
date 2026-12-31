package cc.musedesk.app

import cc.musedesk.app.core.FactPackThreadRunModel
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.OrgRelayWhitelistRuleModel
import cc.musedesk.app.core.ReadCursorItem
import cc.musedesk.app.core.SharedHostScope
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.core.TEAM_ACCESS_MODE_SHARED_SCOPE
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.state.MarkReadCommand
import cc.musedesk.app.state.ReadSyncHelper
import cc.musedesk.app.state.ReadSyncTracker
import cc.musedesk.app.ui.screens.canAddWhitelistEdge
import cc.musedesk.app.ui.screens.canManageWorkspaceInPicker
import cc.musedesk.app.ui.screens.canUnbindHost
import cc.musedesk.app.ui.screens.formatHostPickerSubtitle
import cc.musedesk.app.ui.screens.formatThreadRunDetail
import cc.musedesk.app.ui.screens.resolveNextTargetThreadId
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8OReadSyncPickerOrgGovRegressionTest {

    @Test
    fun readSyncNormalizesLegacyMonotonicMergeAndTrackerCooldown() {
        val (ids, ts) = ReadSyncHelper.normalizeLegacyWatermarks(
            rawIds = mapOf("th1" to 42L, "th2" to 1_750_000_000_000L, "th3" to 0L),
            rawTs = mapOf("th2" to 1_700_000_000_000L)
        )
        assertEquals(mapOf("th1" to 42L), ids)
        assertEquals(mapOf("th2" to 1_750_000_000_000L), ts)

        val (mergedIds, mergedTs) = ReadSyncHelper.mergeReadCursors(
            localWatermarks = mapOf("th1" to 100L),
            localTimestamps = mapOf("th1" to 2_000L),
            incoming = mapOf("th1" to ReadCursorItem("th1", lastReadMsgId = 50L, lastReadTs = 1_500L))
        )
        assertEquals(100L, mergedIds["th1"])
        assertEquals(2_000L, mergedTs["th1"])

        val tracker = ReadSyncTracker(catchUpCooldownMs = 1_500L)
        tracker.recordMarkReadSent(MarkReadCommand("thread.mark_read", "th1", 10L, 100L, JSONObject()))
        assertTrue(tracker.shouldSendCatchUp("th1", 10L, nowMs = 5_000L))
        assertFalse(tracker.shouldSendCatchUp("th1", 10L, nowMs = 6_000L))
        assertTrue(tracker.shouldSendCatchUp("th1", 10L, nowMs = 6_600L))

        tracker.onConnected()
        assertEquals(10L to 100L, tracker.snapshotLastSent()["th1"])
        assertTrue(tracker.shouldSendCatchUp("th1", 10L, nowMs = 6_700L))

        tracker.reset()
        assertTrue(tracker.snapshotLastSent().isEmpty())
    }

    @Test
    fun pickerGuardsProtectNonOwnerHostUnbindAndSharedWorkspaceManage() {
        val ownerOnline = HostSummary(id = "h1", name = "Mac", status = "online", accessRole = "owner")
        val ownerOffline = ownerOnline.copy(id = "h2", status = "offline")
        val isolated = HostSummary(
            id = "h3", name = "Team", status = "online", accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_ISOLATED_TENANT, ownerName = "小磊"
        )
        val shared = HostSummary(
            id = "h4", name = "Team", status = "online", accessRole = "member",
            accessMode = TEAM_ACCESS_MODE_SHARED_SCOPE, ownerName = "小磊",
            sharedScope = SharedHostScope("workspace", "ws1", "研发空间")
        )

        assertTrue(canUnbindHost(ownerOnline, hasManageActions = true))
        assertFalse(canUnbindHost(ownerOnline, hasManageActions = false))
        assertFalse(canUnbindHost(isolated, hasManageActions = true))
        assertFalse(canUnbindHost(shared, hasManageActions = true))

        assertEquals("我的主机 · 在线", formatHostPickerSubtitle(ownerOnline))
        assertEquals("我的主机 · 离线", formatHostPickerSubtitle(ownerOffline))
        assertEquals("独立零知情隔离区 · 小磊", formatHostPickerSubtitle(isolated))
        assertEquals("受邀协作 · 研发空间", formatHostPickerSubtitle(shared))

        assertTrue(canManageWorkspaceInPicker(isSharedMember = false, hasCallback = true))
        assertFalse(canManageWorkspaceInPicker(isSharedMember = true, hasCallback = true))
        assertFalse(canManageWorkspaceInPicker(isSharedMember = false, hasCallback = false))
    }

    @Test
    fun orgGovWhitelistGuardsAutoAvoidSourceAndFormatRunDetail() {
        val existing = listOf(OrgRelayWhitelistRuleModel("ws1", "t1", "t2"))
        assertFalse(canAddWhitelistEdge(enabled = false, saving = false, srcId = "t1", dstId = "t3", rules = existing))
        assertFalse(canAddWhitelistEdge(enabled = true, saving = true, srcId = "t1", dstId = "t3", rules = existing))
        assertFalse(canAddWhitelistEdge(enabled = true, saving = false, srcId = "t1", dstId = "t1", rules = existing))
        assertFalse(canAddWhitelistEdge(enabled = true, saving = false, srcId = "t1", dstId = "t2", rules = existing))
        assertTrue(canAddWhitelistEdge(enabled = true, saving = false, srcId = "t1", dstId = "t3", rules = existing))

        val threads = listOf(
            ThreadSummary(id = "t1", name = "研发群", type = "group"),
            ThreadSummary(id = "t2", name = "运营群", type = "group")
        )
        assertEquals("t1", resolveNextTargetThreadId(threads, pickedSrcId = "t2", currentDstId = "t2"))
        assertEquals("t2", resolveNextTargetThreadId(threads, pickedSrcId = "t1", currentDstId = "t2"))

        val run = FactPackThreadRunModel(refId = "r1", threadId = "t1", runMode = "auto", status = "stalled", noProgressTurns = 3, pausedReason = "等待确认")
        assertEquals("stalled · 无进展 3 轮 · 等待确认", formatThreadRunDetail(run))
    }
}
