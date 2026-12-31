package cc.musedesk.app

import cc.musedesk.app.core.CloudVaultMetaItem
import cc.musedesk.app.core.SyncVaultState
import cc.musedesk.app.state.canDeleteAccountSlot
import cc.musedesk.app.state.isPoolMutationBusy
import cc.musedesk.app.ui.screens.canRunCloudVaultAction
import cc.musedesk.app.ui.screens.formatEvalParticipantTag
import cc.musedesk.app.ui.screens.formatEvalRoundTitle
import cc.musedesk.app.ui.screens.formatEvalSummaryMeta
import cc.musedesk.app.ui.screens.formatSyncVaultCloudMeta
import cc.musedesk.app.ui.screens.resolveSyncVaultStatusBadge
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8TSyncEvalPoolRegressionTest {

    @Test
    fun syncVaultBadgeMetaAndActionGating() {
        val synced = SyncVaultState(inSync = true, cloud = CloudVaultMetaItem(exists = true))
        val hasCloud = SyncVaultState(inSync = false, cloud = CloudVaultMetaItem(exists = true))
        val emptyCloud = SyncVaultState(inSync = false, cloud = CloudVaultMetaItem(exists = false))

        assertEquals("已同步", resolveSyncVaultStatusBadge(synced))
        assertEquals("云端有备份", resolveSyncVaultStatusBadge(hasCloud))
        assertEquals("尚未备份", resolveSyncVaultStatusBadge(emptyCloud))

        val withHost = SyncVaultState(
            cloud = CloudVaultMetaItem(exists = true, sourceHost = "MacBook-Pro", sizeBytes = 2048L, updatedAt = 0L)
        )
        val metaWithHost = formatSyncVaultCloudMeta(withHost)
        assertEquals("来自 MacBook-Pro · 2 KB · —", metaWithHost)

        val withoutHost = SyncVaultState(
            cloud = CloudVaultMetaItem(exists = true, sourceHost = "   ", sizeBytes = 512L, updatedAt = 0L)
        )
        val metaWithoutHost = formatSyncVaultCloudMeta(withoutHost)
        assertFalse(metaWithoutHost.contains("来自 "))
        assertEquals("1 KB · —", metaWithoutHost)

        assertTrue(canRunCloudVaultAction(isOnline = true, isBusy = false, cloudExists = true))
        assertFalse(canRunCloudVaultAction(isOnline = false, isBusy = false, cloudExists = true))
        assertFalse(canRunCloudVaultAction(isOnline = true, isBusy = true, cloudExists = true))
        assertFalse(canRunCloudVaultAction(isOnline = true, isBusy = false, cloudExists = false))
    }

    @Test
    fun evalCenterRoundParticipantAndSummaryFormatting() {
        assertEquals("第 1 轮 · 独立盲评", formatEvalRoundTitle(1))
        assertEquals("第 2 轮 · 交叉复议", formatEvalRoundTitle(2))
        assertEquals("第 3 轮 · 交叉复议", formatEvalRoundTitle(3))

        assertEquals("架构师", formatEvalParticipantTag("架构师", isTemporary = false))
        assertEquals("安全专家（临时）", formatEvalParticipantTag("安全专家", isTemporary = true))

        assertEquals("第 1 轮 · 3 位参评员工", formatEvalSummaryMeta(1, 3, 0))
        assertEquals("第 2 轮 · 4 位参评员工 · 8 条意见", formatEvalSummaryMeta(2, 4, 8))
    }

    @Test
    fun accountPoolDeleteDefaultGuardAndMutationConcurrency() {
        assertTrue(canDeleteAccountSlot(isNonOwner = false, isDefault = false))
        assertFalse(canDeleteAccountSlot(isNonOwner = false, isDefault = true))
        assertFalse(canDeleteAccountSlot(isNonOwner = true, isDefault = false))
        assertFalse(canDeleteAccountSlot(isNonOwner = true, isDefault = true))

        assertFalse(isPoolMutationBusy(mutating = false, switchingKey = ""))
        assertTrue(isPoolMutationBusy(mutating = true, switchingKey = ""))
        assertTrue(isPoolMutationBusy(mutating = false, switchingKey = "claude:acc-1"))
        assertTrue(isPoolMutationBusy(mutating = true, switchingKey = "codex:acc-2"))
    }
}
