package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ACCOUNT_POOL_ENGINES
import cc.musedesk.app.core.AccountPoolItem
import cc.musedesk.app.core.AccountPoolSheetActions
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountPoolSheet(
    state: MuseDeskUiState,
    actions: AccountPoolSheetActions,
    onShowToast: (String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val pool = state.accountPool
    val isConnected = state.wsState == WsConnState.CONNECTED
    var selectedEngine by remember { mutableStateOf("codex") }
    var showAddDialog by remember { mutableStateOf(false) }
    var renamingItem by remember { mutableStateOf<AccountPoolItem?>(null) }
    var deletingItem by remember { mutableStateOf<AccountPoolItem?>(null) }

    LaunchedEffect(state.activeHostId) { actions.onRefresh() }

    val engineAccounts = remember(pool.accounts, selectedEngine) {
        pool.accounts.filter { it.engine == selectedEngine }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().fillMaxHeight(0.86f).padding(horizontal = 16.dp).padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("AI 多账号池与额度", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                    Text("管理备号槽位、探测真实余量或开启 0% 自动轮换", color = colors.inkSecondary, fontSize = 12.sp)
                }
                TextButton(onClick = { actions.onRefreshGlobalQuotas() }, enabled = isConnected && !pool.refreshingQuotas) {
                    Text(if (pool.refreshingQuotas) "刷新中" else "刷新额度", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
                IconButton(onClick = { showAddDialog = true }, enabled = isConnected && !pool.mutating) {
                    Icon(Icons.Rounded.Add, contentDescription = "新增账号槽位", tint = colors.accent, modifier = Modifier.size(21.dp))
                }
                IconButton(onClick = { actions.onProbe(selectedEngine, "") }, enabled = isConnected && !pool.probing) {
                    if (pool.probing) {
                        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = colors.accent)
                    } else {
                        Icon(Icons.Rounded.Refresh, contentDescription = "探测当前引擎余量", tint = colors.accent, modifier = Modifier.size(20.dp))
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                    .background(colors.bgCanvas).padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("0% 自动轮换不断线", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                    Text("当前号余量耗尽时自动切换至同引擎有余量备用号", color = colors.inkSecondary, fontSize = 11.sp)
                }
                Switch(
                    checked = pool.autoRotate,
                    enabled = isConnected && !pool.loading,
                    onCheckedChange = actions.onSetAutoRotate,
                    colors = SwitchDefaults.colors(checkedTrackColor = colors.success)
                )
            }

            if (pool.latestLoginCmd.isNotBlank()) {
                LatestLoginCmdBanner(
                    accountName = pool.latestAddedName,
                    loginCmd = pool.latestLoginCmd,
                    onCopy = {
                        clipboard.setText(AnnotatedString(pool.latestLoginCmd))
                        onShowToast("已复制登录命令，请在宿主机终端执行")
                    },
                    onDismiss = actions.onDismissLoginCmd
                )
            }

            if (pool.error.isNotBlank()) {
                Text(
                    pool.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                        .background(colors.danger.copy(alpha = 0.12f)).padding(10.dp)
                )
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ACCOUNT_POOL_ENGINES.forEach { (engKey, label) ->
                    val active = selectedEngine == engKey
                    val cnt = pool.accounts.count { it.engine == engKey }
                    Box(
                        modifier = Modifier.weight(1f).clip(RoundedCornerShape(10.dp))
                            .background(if (active) colors.accent else colors.bgSecondaryFill)
                            .clickable { selectedEngine = engKey }
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            "$label ($cnt)",
                            color = if (active) Color.White else colors.inkPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            HairlineDivider()

            when {
                pool.loading && !pool.loaded -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
                }
                engineAccounts.isEmpty() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("当前引擎暂无可用账号槽位", color = colors.inkSecondary, fontSize = 13.sp)
                }
                else -> LazyColumn(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(engineAccounts, key = { "${it.engine}:${it.id}" }) { item ->
                        AccountPoolCard(
                            item = item,
                            isConnected = isConnected,
                            probing = pool.probing,
                            mutating = pool.mutating,
                            switching = pool.switchingKey == "${item.engine}:${item.id}",
                            anySwitching = pool.switchingKey.isNotEmpty(),
                            onActivate = { actions.onSetActive(item.engine, item.id) },
                            onProbeOne = { actions.onProbe(item.engine, item.id) },
                            onRename = { renamingItem = item },
                            onDelete = { deletingItem = item },
                            onCopyLoginCmd = {
                                clipboard.setText(AnnotatedString(item.loginCmd))
                                onShowToast("已复制登录命令，请在宿主机终端执行")
                            }
                        )
                    }
                }
            }
        }
    }

    if (showAddDialog) {
        AddAccountSlotDialog(selectedEngine, pool.mutating, { showAddDialog = false }) { eng, name ->
            selectedEngine = eng; actions.onAddAccount(eng, name); showAddDialog = false
        }
    }
    renamingItem?.let { item ->
        RenameAccountSlotDialog(item, pool.mutating, { renamingItem = null }) { aid, name ->
            actions.onRenameAccount(aid, name); renamingItem = null
        }
    }
    deletingItem?.let { item ->
        DeleteAccountSlotConfirmDialog(item, pool.mutating, { deletingItem = null }) { aid ->
            actions.onDeleteAccount(aid); deletingItem = null
        }
    }
}

@Composable
private fun AccountPoolCard(
    item: AccountPoolItem,
    isConnected: Boolean,
    probing: Boolean,
    mutating: Boolean,
    switching: Boolean,
    anySwitching: Boolean,
    onActivate: () -> Unit,
    onProbeOne: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    onCopyLoginCmd: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val rem = item.remainingPercent
    val quotaColor = when {
        rem == null -> colors.inkTertiary
        rem <= 10 -> colors.danger
        rem <= 20 -> colors.warn
        else -> colors.success
    }

    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
            .background(colors.bgCanvas).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(item.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (item.isDefault) {
                Text("默认", color = colors.inkSecondary, fontSize = 10.sp, modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.bgSecondaryFill).padding(horizontal = 6.dp, vertical = 2.dp))
                Spacer(Modifier.width(5.dp))
            }
            if (item.active) {
                Text("当前生效", color = colors.success, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.success.copy(alpha = 0.14f)).padding(horizontal = 7.dp, vertical = 2.dp))
            }
        }

        val statusLine = if (item.loggedIn) {
            buildString {
                append(item.accountLabel.ifBlank { "已登录" })
                if (item.planLabel.isNotBlank()) append(" · ${item.planLabel}")
            }
        } else {
            "未登录（需在宿主机终端执行登录命令）"
        }
        Text(statusLine, color = if (item.loggedIn) colors.inkSecondary else colors.warn, fontSize = 12.sp)

        if (rem != null) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("剩余 $rem%", color = quotaColor, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                if (item.resetsAt.isNotBlank()) Text("重置：${item.resetsAt}", color = colors.inkTertiary, fontSize = 11.sp)
            }
            LinearProgressIndicator(
                progress = { rem / 100f },
                color = quotaColor,
                trackColor = colors.bgSecondaryFill,
                modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp))
            )
        } else {
            Text("待探测 / 无配额数据", color = colors.inkTertiary, fontSize = 11.sp)
        }

        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onRename, enabled = isConnected && !mutating && !anySwitching) { Text("改名", color = colors.inkSecondary, fontSize = 12.sp) }
            if (!item.isDefault) {
                TextButton(onClick = onDelete, enabled = isConnected && !mutating && !anySwitching) { Text("删除", color = colors.danger, fontSize = 12.sp) }
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onProbeOne, enabled = isConnected && !probing) { Text("探测", color = colors.inkSecondary, fontSize = 12.sp) }
            if (!item.loggedIn && item.loginCmd.isNotBlank()) {
                TextButton(onClick = onCopyLoginCmd) {
                    Icon(Icons.Rounded.ContentCopy, contentDescription = null, tint = colors.accent, modifier = Modifier.size(14.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("复制命令", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            } else if (!item.active && item.loggedIn) {
                Button(
                    onClick = onActivate,
                    enabled = isConnected && !anySwitching && !mutating,
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                    modifier = Modifier.height(34.dp)
                ) { Text(if (switching) "切换中…" else "切换生效", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}
