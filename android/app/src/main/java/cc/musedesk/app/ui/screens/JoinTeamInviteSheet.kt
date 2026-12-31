package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.TEAM_ACCESS_MODE_ISOLATED_TENANT
import cc.musedesk.app.state.HostManageActions
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun JoinTeamInviteSheet(
    actions: HostManageActions,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val st by actions.manageState.collectAsState()
    var rawInput by remember { mutableStateOf("") }

    LaunchedEffect(st.joinedHostName) {
        if (st.joinedHostName.isNotBlank()) onDismiss()
    }
    DisposableEffect(Unit) {
        onDispose { actions.clearInviteState() }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("加入团队协作主机", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Text("粘贴完整邀请链接（https://.../invite/xxx）或邀请令牌", color = colors.inkSecondary, fontSize = 12.sp)

            if (st.joinedHostName.isNotBlank()) {
                Text(
                    text = "已加入「${st.joinedHostName}」，正在切入工作台…",
                    color = colors.success,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(vertical = 12.dp)
                )
            } else {
                OutlinedTextField(
                    value = rawInput,
                    onValueChange = { rawInput = it },
                    placeholder = { Text("https://musedesk.cc/invite/...", fontSize = 13.sp) },
                    singleLine = true,
                    enabled = !st.invitePreviewLoading && !st.inviteAccepting,
                    modifier = Modifier.fillMaxWidth()
                )

                OutlinedButton(
                    enabled = rawInput.isNotBlank() && !st.invitePreviewLoading && !st.inviteAccepting,
                    onClick = { actions.previewTeamInvite(rawInput) },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (st.invitePreviewLoading) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = colors.accent)
                        Spacer(Modifier.width(8.dp))
                        Text("正在查询邀请详情…", fontSize = 13.sp)
                    } else {
                        Text("查询邀请详情", fontSize = 13.sp)
                    }
                }

                if (st.inviteError.isNotBlank()) {
                    Text(st.inviteError, color = colors.danger, fontSize = 13.sp)
                }

                val pv = st.invitePreview
                if (pv != null) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(colors.bgCanvas)
                            .border(1.dp, colors.separator, RoundedCornerShape(12.dp))
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(
                            text = pv.hostName.ifBlank { "团队主机" },
                            color = colors.inkPrimary,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        if (pv.ownerName.isNotBlank()) {
                            Text("拥有者：${pv.ownerName}", color = colors.inkSecondary, fontSize = 12.sp)
                        }
                        val badge = if (pv.accessMode == TEAM_ACCESS_MODE_ISOLATED_TENANT) {
                            "权限模式：独立零知情隔离区（独立工作空间，不共享宿主机隐私）"
                        } else {
                            val kind = if (pv.scopeType == "group") "群聊" else "空间"
                            "权限模式：团队协作 · $kind「${pv.scopeName.ifBlank { pv.scopeId }}」"
                        }
                        Text(badge, color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                        if (pv.remainingUses >= 0) {
                            Text("剩余可用名额：${pv.remainingUses}", color = colors.inkSecondary, fontSize = 12.sp)
                        }
                    }

                    Button(
                        enabled = pv.valid && !st.inviteAccepting,
                        onClick = { actions.acceptTeamInvite(rawInput) },
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        if (st.inviteAccepting) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                                Spacer(Modifier.width(8.dp))
                                Text("正在接受邀请…", color = Color.White, fontSize = 13.sp)
                            }
                        } else {
                            Text("接受邀请并接入", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
            Spacer(Modifier.height(4.dp))
        }
    }
}
