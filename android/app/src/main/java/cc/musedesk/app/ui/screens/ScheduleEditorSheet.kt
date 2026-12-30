package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ScheduleCrudHelper
import cc.musedesk.app.core.ScheduleItem
import cc.musedesk.app.core.ScheduleUpsertDraft
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScheduleEditorSheet(
    state: MuseDeskUiState,
    initialItem: ScheduleItem?,
    onSave: (ScheduleUpsertDraft) -> Unit,
    onClearError: () -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedMember) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val isEditing = initialItem != null
    val keyId = initialItem?.id ?: "__new__"
    val baseDraft = remember(keyId) {
        initialItem?.let { ScheduleCrudHelper.fromItem(it) } ?: ScheduleUpsertDraft(
            threadId = state.scopedThreads().firstOrNull()?.id.orEmpty()
        )
    }

    var name by remember(keyId) { mutableStateOf(baseDraft.name) }
    var threadId by remember(keyId) { mutableStateOf(baseDraft.threadId) }
    var prompt by remember(keyId) { mutableStateOf(baseDraft.prompt) }
    var cronExpr by remember(keyId) { mutableStateOf(baseDraft.cronExpr) }
    var enabled by remember(keyId) { mutableStateOf(baseDraft.enabled) }
    var fallbackEngine by remember(keyId) { mutableStateOf(baseDraft.fallbackEngine) }
    var notifyChannels by remember(keyId) { mutableStateOf(baseDraft.notifyChannels) }
    var localError by remember(keyId) { mutableStateOf("") }
    var startNonce by remember(keyId) { mutableIntStateOf(state.scheduleSaveSuccessNonce) }

    LaunchedEffect(keyId) { onClearError() }
    LaunchedEffect(state.scheduleSaveSuccessNonce) {
        if (state.scheduleSaveSuccessNonce > startNonce) onDismiss()
    }

    val candidateThreads = remember(state.threads, state.selectedWorkspaceId, threadId) {
        val scoped = state.scopedThreads()
        if (threadId.isNotBlank() && scoped.none { it.id == threadId }) {
            val orig = state.threads.firstOrNull { it.id == threadId }
            if (orig != null) listOf(orig) + scoped else scoped
        } else scoped
    }
    val isConnected = state.wsState == WsConnState.CONNECTED
    val displayError = state.scheduleSaveError.ifBlank { localError }
    val isOnce = baseDraft.kind == "once"

    ModalBottomSheet(
        onDismissRequest = { if (!state.scheduleSaving) onDismiss() },
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().fillMaxHeight(0.86f)
                .verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                if (isEditing) "编辑定时任务" else "新建定时任务",
                color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold
            )
            if (displayError.isNotBlank()) {
                Text(
                    displayError, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                        .background(colors.danger.copy(alpha = 0.12f)).padding(10.dp)
                )
            }
            OutlinedTextField(
                value = name,
                onValueChange = { name = it; localError = ""; if (state.scheduleSaveError.isNotBlank()) onClearError() },
                label = { Text("任务名称") }, singleLine = true, enabled = !state.scheduleSaving,
                modifier = Modifier.fillMaxWidth()
            )
            Text("目标会话", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                candidateThreads.forEach { th ->
                    val selected = threadId == th.id
                    Text(
                        th.name, color = if (selected) Color.White else colors.inkPrimary,
                        fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.clip(RoundedCornerShape(16.dp))
                            .background(if (selected) colors.accent else colors.bgSecondaryFill)
                            .clickable(enabled = !state.scheduleSaving) { threadId = th.id; localError = "" }
                            .padding(horizontal = 10.dp, vertical = 6.dp)
                    )
                }
            }
            if (isOnce) {
                Text(
                    "单次任务（保留原触发时间，不支持在此改为周期规则）",
                    color = colors.inkSecondary, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                        .background(colors.bgSecondaryFill).padding(10.dp)
                )
            } else {
                Text("执行周期（最小间隔 >= 5 分钟）", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    ScheduleCrudHelper.CRON_PRESETS.forEach { preset ->
                        val selected = cronExpr.trim() == preset.cronExpr
                        Text(
                            preset.label, color = if (selected) Color.White else colors.inkPrimary, fontSize = 12.sp,
                            modifier = Modifier.clip(RoundedCornerShape(16.dp))
                                .background(if (selected) colors.accent else colors.bgSecondaryFill)
                                .clickable(enabled = !state.scheduleSaving) { cronExpr = preset.cronExpr; localError = "" }
                                .padding(horizontal = 10.dp, vertical = 6.dp)
                        )
                    }
                }
                OutlinedTextField(
                    value = cronExpr,
                    onValueChange = { cronExpr = it; localError = ""; if (state.scheduleSaveError.isNotBlank()) onClearError() },
                    label = { Text("Cron 表达式（分 时 日 月 周）") }, singleLine = true, enabled = !state.scheduleSaving,
                    modifier = Modifier.fillMaxWidth()
                )
            }
            OutlinedTextField(
                value = prompt,
                onValueChange = { prompt = it; localError = ""; if (state.scheduleSaveError.isNotBlank()) onClearError() },
                label = { Text("执行指令（发送给目标会话的消息）") }, minLines = 3, maxLines = 5,
                enabled = !state.scheduleSaving, modifier = Modifier.fillMaxWidth()
            )
            ScheduleSwitchRow("立即启用", enabled, !state.scheduleSaving) { enabled = it }
            ScheduleSwitchRow("推送微信 / 飞书等通知渠道", notifyChannels, !state.scheduleSaving) { notifyChannels = it }
            ScheduleSwitchRow("主引擎不可用时自动切备用引擎", fallbackEngine, !state.scheduleSaving) { fallbackEngine = it }
            Spacer(Modifier.height(4.dp))
            Button(
                onClick = {
                    val draft = baseDraft.copy(
                        name = name, threadId = threadId, prompt = prompt, cronExpr = cronExpr,
                        enabled = enabled, fallbackEngine = fallbackEngine, notifyChannels = notifyChannels
                    )
                    val err = ScheduleCrudHelper.validateDraft(draft)
                    if (err != null) { localError = err; return@Button }
                    localError = ""
                    onSave(draft)
                },
                enabled = isConnected && !state.scheduleSaving,
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                modifier = Modifier.fillMaxWidth().height(46.dp)
            ) {
                if (state.scheduleSaving) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                    Spacer(Modifier.width(8.dp))
                    Text("保存中…", color = Color.White, fontSize = 14.sp)
                } else {
                    Text(if (isEditing) "保存修改" else "创建定时任务", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun ScheduleSwitchRow(label: String, checked: Boolean, enabled: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val colors = LocalMuseDeskColors.current
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = colors.inkPrimary, fontSize = 13.sp, modifier = Modifier.weight(1f))
        Switch(checked = checked, enabled = enabled, onCheckedChange = onCheckedChange)
    }
}
