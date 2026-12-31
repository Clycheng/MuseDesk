package cc.musedesk.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.AgentSummary
import cc.musedesk.app.core.ThreadSummary
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.SquircleAvatar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun filterAddableGroupAgents(scopedAgents: List<AgentSummary>, memberIds: Set<String>): List<AgentSummary> =
    scopedAgents.filterNot { memberIds.contains(it.id) }

/** Group lead cannot be directly removed or promoted again. */
internal fun canMutateGroupMember(memberId: String, leadAgentId: String): Boolean = memberId != leadAgentId

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ManageGroupSheet(
    state: MuseDeskUiState,
    group: ThreadSummary,
    scopedAgents: List<AgentSummary>,
    onRename: (threadId: String, newName: String) -> Unit,
    onUpdateMember: (threadId: String, action: String, agentId: String) -> Unit,
    onDeleteGroup: (threadId: String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedScopeMember) return
    val colors = LocalMuseDeskColors.current
    var groupName by remember(group.id, group.name) { mutableStateOf(group.name) }
    var confirmDelete by remember(group.id) { mutableStateOf(false) }
    val memberSet = remember(group.members) { group.members.toSet() }
    val agentById = remember(state.agents) { state.agents.associateBy { it.id } }
    val addableAgents = remember(scopedAgents, memberSet) { filterAddableGroupAgents(scopedAgents, memberSet) }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.bgCanvas, dragHandle = { SheetHandleBar() }) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).navigationBarsPadding().padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("管理协作群聊", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(value = groupName, onValueChange = { groupName = it }, label = { Text("群聊名称") }, singleLine = true, modifier = Modifier.weight(1f))
                Button(
                    onClick = { onRename(group.id, groupName) },
                    enabled = groupName.trim().isNotEmpty() && groupName.trim() != group.name,
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
                ) { Text("改名", fontSize = 13.sp) }
            }

            Text("当前群成员（${group.members.size} 人）", color = colors.inkSecondary, fontSize = 12.sp)
            InsetGroupedCard {
                group.members.forEachIndexed { idx, mid ->
                    val ag = agentById[mid]
                    val canMutate = canMutateGroupMember(mid, group.leadAgentId)
                    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        SquircleAvatar(label = ag?.name ?: mid, seed = mid, size = 34.dp, isSecretary = ag?.isPlatformAdmin == true)
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(ag?.name ?: mid, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(if (!canMutate) "当前组长" else (ag?.role.orEmpty().ifBlank { "群成员" }), color = if (!canMutate) colors.accent else colors.inkSecondary, fontSize = 11.sp)
                        }
                        if (canMutate) {
                            Text(
                                text = "设组长", color = colors.accent, fontSize = 12.sp,
                                modifier = Modifier.clickable { onUpdateMember(group.id, "setLead", mid) }.padding(horizontal = 6.dp, vertical = 4.dp)
                            )
                            Text(
                                text = "移出", color = colors.danger, fontSize = 12.sp,
                                modifier = Modifier.clickable { onUpdateMember(group.id, "remove", mid) }.padding(horizontal = 6.dp, vertical = 4.dp)
                            )
                        }
                    }
                    if (idx < group.members.lastIndex) HairlineDivider(startIndent = 56.dp)
                }
            }

            if (addableAgents.isNotEmpty()) {
                Text("拉入当前空间其他 AI 员工", color = colors.inkSecondary, fontSize = 12.sp)
                InsetGroupedCard {
                    addableAgents.forEachIndexed { idx, ag ->
                        Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            SquircleAvatar(label = ag.name, seed = ag.id, size = 32.dp, isSecretary = ag.isPlatformAdmin)
                            Spacer(Modifier.width(10.dp))
                            Text(ag.name, color = colors.inkPrimary, fontSize = 14.sp, modifier = Modifier.weight(1f))
                            Text(
                                text = "+ 拉入", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium,
                                modifier = Modifier.clickable { onUpdateMember(group.id, "add", ag.id) }.padding(horizontal = 8.dp, vertical = 4.dp)
                            )
                        }
                        if (idx < addableAgents.lastIndex) HairlineDivider(startIndent = 54.dp)
                    }
                }
            }

            if (!confirmDelete) {
                OutlinedButton(onClick = { confirmDelete = true }, modifier = Modifier.fillMaxWidth().height(44.dp), shape = RoundedCornerShape(12.dp)) {
                    Text("解散该协作群聊", color = colors.danger, fontSize = 14.sp)
                }
            } else {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = { confirmDelete = false }, modifier = Modifier.weight(1f)) { Text("取消") }
                    Button(
                        onClick = { onDeleteGroup(group.id); onDismiss() },
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = Color.White)
                    ) { Text("确认永久解散") }
                }
            }
        }
    }
}
