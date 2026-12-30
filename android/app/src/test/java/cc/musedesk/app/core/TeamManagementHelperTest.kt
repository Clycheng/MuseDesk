package cc.musedesk.app.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure JVM unit tests for Wave 6K Swimlane B (`US-03A9` / AC-2):
 * scope option normalization, invalid scope fail-closed validation,
 * PATCH /api/team/members/:id payload builder, and 403/404/409 error formatting.
 */
class TeamManagementHelperTest {

    @Test
    fun buildScopeOptions_normalizesGeneralDeduplicatesAndFiltersDm() {
        val workspaces = listOf(
            WorkspaceSummary(id = ProtocolParser.GENERAL_WORKSPACE_ID, name = "旧通用"),
            WorkspaceSummary(id = "all", name = "全部"),
            WorkspaceSummary(id = "ws_shared", name = "旧共享"),
            WorkspaceSummary(id = "ws_alpha", name = "Alpha 项目"),
            WorkspaceSummary(id = "ws_alpha", name = "Alpha 重复")
        )
        val wsOpts = TeamManagementHelper.buildWorkspaceScopeOptions(workspaces)
        assertEquals(listOf(ProtocolParser.GENERAL_WORKSPACE_ID, "ws_alpha"), wsOpts.map { it.id })
        assertEquals(listOf("通用空间", "Alpha 项目"), wsOpts.map { it.name })

        val threads = listOf(
            ThreadSummary(id = "dm-agent-1", type = "dm", name = "私聊"),
            ThreadSummary(id = "dm-spoof", type = "group", name = "伪装私聊"),
            ThreadSummary(id = "grp-dev", type = "group", name = "研发群"),
            ThreadSummary(id = "grp-dev", type = "group", name = "研发群重复")
        )
        val grpOpts = TeamManagementHelper.buildGroupScopeOptions(threads)
        assertEquals(listOf("grp-dev"), grpOpts.map { it.id })
        assertEquals(listOf("研发群"), grpOpts.map { it.name })
    }

    @Test
    fun validateScopeTargetAndBuildPatchPayload_rejectsAllWsSharedAndDm() {
        assertNotNull(TeamManagementHelper.validateScopeTarget("workspace", "all"))
        assertNotNull(TeamManagementHelper.validateScopeTarget("workspace", "ALL"))
        assertNotNull(TeamManagementHelper.validateScopeTarget("workspace", "ws_shared"))
        assertNotNull(TeamManagementHelper.validateScopeTarget("group", "dm-agent-1"))
        assertNotNull(TeamManagementHelper.validateScopeTarget("unknown", "ws_alpha"))
        assertNull(TeamManagementHelper.buildUpdateMemberScopePayload("workspace", "all", "全部"))
        assertNull(TeamManagementHelper.buildUpdateMemberScopePayload("group", "dm-1", "私聊"))

        val validWs = TeamManagementHelper.buildUpdateMemberScopePayload("WORKSPACE", "ws_alpha", "  Alpha 空间  ")
        assertNotNull(validWs)
        assertEquals("workspace", validWs!!.getString("scopeType"))
        assertEquals("ws_alpha", validWs.getString("scopeId"))
        assertEquals("Alpha 空间", validWs.getString("scopeName"))

        val validGrp = TeamManagementHelper.buildUpdateMemberScopePayload("group", "grp-1", "研发群")
        assertNotNull(validGrp)
        assertEquals("group", validGrp!!.getString("scopeType"))
        assertEquals("grp-1", validGrp.getString("scopeId"))
        assertEquals("研发群", validGrp.getString("scopeName"))
    }

    @Test
    fun formatUpdateScopeError_maps403_404_409Cleanly() {
        assertTrue(TeamManagementHelper.formatUpdateScopeError(403, "forbidden").contains("所有者"))
        assertTrue(TeamManagementHelper.formatUpdateScopeError(404, "not_found").contains("不存在"))
        assertEquals("该成员已拥有此空间或群的协作权限", TeamManagementHelper.formatUpdateScopeError(409, ""))
        assertEquals("自定义冲突提示", TeamManagementHelper.formatUpdateScopeError(409, "自定义冲突提示"))
    }
}
