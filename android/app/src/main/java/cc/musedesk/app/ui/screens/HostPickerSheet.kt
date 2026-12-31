package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

/** Security guard: non-owner accounts must never unbind a host. */
internal fun canUnbindHost(host: HostSummary, hasManageActions: Boolean): Boolean =
    !host.isNonOwner && hasManageActions

internal fun formatHostPickerSubtitle(host: HostSummary): String = when {
    host.isIsolatedTenant -> "独立零知情隔离区 · ${host.ownerName.ifBlank { "团队主机" }}"
    host.isSharedMember -> "受邀协作 · ${host.sharedScope?.scopeName.orEmpty().ifBlank { host.ownerName }}"
    else -> if (host.isOnline) "我的主机 · 在线" else "我的主机 · 离线"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HostPickerSheet(
    hosts: List<HostSummary>,
    activeHostId: String,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val hostManage = LocalHostManageActions.current
    val manageState = hostManage?.manageState?.collectAsState()?.value
    var showPairSheet by remember { mutableStateOf(false) }
    var showJoinInviteSheet by remember { mutableStateOf(false) }
    var confirmUnbindHost by remember { mutableStateOf<HostSummary?>(null) }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("选择主机", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                if (hostManage != null) {
                    TextButton(onClick = { showJoinInviteSheet = true }) {
                        Text("加入团队", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }
                    TextButton(onClick = { showPairSheet = true }) {
                        Text("+ 配对电脑", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }
            if (hosts.isEmpty()) {
                Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 14.dp)) {
                    Text("当前账号下暂无可用主机", color = colors.inkSecondary, fontSize = 14.sp)
                    if (hostManage != null) {
                        TextButton(onClick = { showPairSheet = true }) {
                            Text("立即生成配对码接入新电脑 ›", color = colors.accent, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        }
                        TextButton(onClick = { showJoinInviteSheet = true }) {
                            Text("粘贴团队邀请链接加入他人主机 ›", color = colors.accent, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            } else {
                hosts.forEachIndexed { idx, h ->
                    Row(
                        modifier = Modifier.fillMaxWidth().clickable { onDismiss(); onSelect(h.id) }.padding(horizontal = 20.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(modifier = Modifier.size(9.dp).clip(CircleShape).background(if (h.isOnline) colors.success else colors.inkTertiary))
                        Spacer(Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(h.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                            Text(formatHostPickerSubtitle(h), color = colors.inkSecondary, fontSize = 12.sp)
                        }
                        if (canUnbindHost(h, hostManage != null)) {
                            TextButton(enabled = manageState?.unbindingHostId.isNullOrBlank(), onClick = { confirmUnbindHost = h }) {
                                Text("解绑", color = colors.danger, fontSize = 12.sp)
                            }
                        }
                        if (h.id == activeHostId) Icon(Icons.Rounded.Check, contentDescription = "当前主机", tint = colors.accent)
                    }
                    if (idx < hosts.lastIndex) HairlineDivider(startIndent = 42.dp)
                }
            }
        }
    }

    if (showPairSheet && hostManage != null) {
        PairHostSheet(actions = hostManage, onDismiss = {
            showPairSheet = false
            if (hostManage.manageState.value.pairedHostName.isNotBlank()) onDismiss()
        })
    }
    if (showJoinInviteSheet && hostManage != null) {
        JoinTeamInviteSheet(actions = hostManage, onDismiss = {
            showJoinInviteSheet = false
            if (hostManage.manageState.value.joinedHostName.isNotBlank()) onDismiss()
        })
    }
    val target = confirmUnbindHost
    if (target != null && canUnbindHost(target, hostManage != null) && hostManage != null) {
        HostUnbindConfirmDialog(
            host = target,
            unbinding = manageState?.unbindingHostId == target.id,
            onConfirm = { hostManage.unbindHost(target.id) { ok, _ -> confirmUnbindHost = null; if (ok) onDismiss() } },
            onDismiss = { confirmUnbindHost = null }
        )
    }
}
