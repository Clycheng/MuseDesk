package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import cc.musedesk.app.core.BuiltinEngineStatusItem
import cc.musedesk.app.core.CustomEngineItem
import cc.musedesk.app.core.CustomEnginesSheetActions
import cc.musedesk.app.core.EngineTestResultItem
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CustomEnginesSheet(
    state: MuseDeskUiState,
    actions: CustomEnginesSheetActions,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val ce = state.customEnginesState
    val isOnline = state.wsState == WsConnState.CONNECTED
    var showEditor by remember { mutableStateOf(false) }
    var editingTarget by remember { mutableStateOf<CustomEngineItem?>(null) }
    var deleteTarget by remember { mutableStateOf<CustomEngineItem?>(null) }

    LaunchedEffect(state.activeHostId, state.wsState) {
        if (isOnline && !ce.isBusy) actions.onRefresh()
    }
    LaunchedEffect(ce.secretClearNonce) {
        if (ce.secretClearNonce > 0) { showEditor = false; editingTarget = null }
    }
    DisposableEffect(Unit) { onDispose { actions.onCloseSheet() } }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.bgCanvas,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp).navigationBarsPadding().padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("AI 引擎与供应商", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text("配置自定义 API 供应商与连通性探测", color = colors.inkSecondary, fontSize = 12.sp)
                }
                OutlinedButton(onClick = actions.onRefresh, enabled = isOnline && !ce.isBusy, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                    if (ce.loading) CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp) else Text("刷新", fontSize = 12.sp)
                }
                Spacer(Modifier.width(6.dp))
                Button(
                    onClick = { editingTarget = null; showEditor = true },
                    enabled = isOnline && !ce.isBusy,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
                ) { Text("新增引擎", fontSize = 12.sp) }
            }

            if (ce.error.isNotBlank()) {
                Text(ce.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.10f)).padding(10.dp))
            }
            if (ce.notice.isNotBlank()) {
                Text(ce.notice, color = colors.success, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.success.copy(alpha = 0.12f)).padding(10.dp))
            }

            BuiltinEnginesCard(ce.builtinEngines)

            InsetGroupedCard {
                Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("自定义引擎（${ce.customEngines.size}）", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    if (ce.customEngines.isEmpty()) {
                        Text("尚未配置自定义引擎，点击右上角「新增引擎」可接入 DeepSeek / OpenAI / Anthropic / Kimi / 通义千问 / Ollama。", color = colors.inkSecondary, fontSize = 12.sp)
                    } else {
                        ce.customEngines.forEachIndexed { idx, item ->
                            if (idx > 0) HairlineDivider()
                            CustomEngineRow(
                                item = item,
                                testResult = ce.testResults[item.id],
                                testing = ce.testingId == item.id,
                                busy = ce.isBusy || !isOnline,
                                onTest = { actions.onTestExisting(item) },
                                onEdit = { editingTarget = item; showEditor = true },
                                onDelete = { deleteTarget = item }
                            )
                        }
                    }
                }
            }
        }
    }

    if (showEditor) {
        CustomEngineEditorDialog(
            state = ce,
            editing = editingTarget,
            isOnline = isOnline,
            onTestDraft = actions.onTestDraft,
            onSave = actions.onUpsert,
            onDismiss = { showEditor = false; editingTarget = null }
        )
    }

    deleteTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteTarget = null },
            title = { Text("确认删除引擎「${target.title}」？") },
            text = { Text("将从宿主机移除 ${target.id}，当前使用该引擎的 AI 员工将自动回退到其他可用引擎。") },
            confirmButton = {
                TextButton(onClick = { val id = target.id; deleteTarget = null; actions.onDelete(id) }) {
                    Text("确认删除", color = colors.danger)
                }
            },
            dismissButton = { TextButton(onClick = { deleteTarget = null }) { Text("取消") } }
        )
    }
}

@Composable
private fun BuiltinEnginesCard(builtins: List<BuiltinEngineStatusItem>) {
    val colors = LocalMuseDeskColors.current
    InsetGroupedCard {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("内置 CLI 引擎（只读）", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            if (builtins.isEmpty()) {
                Text("暂无内置引擎探测快照", color = colors.inkSecondary, fontSize = 12.sp)
            } else {
                builtins.forEachIndexed { idx, b ->
                    if (idx > 0) HairlineDivider()
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(b.title, color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            if (b.version.isNotBlank()) Text(b.version, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        val (label, tint) = when {
                            b.loggedIn -> "就绪" to colors.success
                            b.installed -> "已装未登录" to colors.warn
                            else -> "未安装" to colors.inkTertiary
                        }
                        EngineBadge(label, tint)
                    }
                }
            }
        }
    }
}

@Composable
private fun CustomEngineRow(
    item: CustomEngineItem,
    testResult: EngineTestResultItem?,
    testing: Boolean,
    busy: Boolean,
    onTest: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Text(item.title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val meta = listOf(item.id, item.kind, item.provider, item.model).filter { it.isNotBlank() }.joinToString(" · ")
                Text(meta, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            EngineBadge(if (item.enabled) "已启用" else "已停用", if (item.enabled) colors.success else colors.inkTertiary)
        }
        if (item.baseUrl.isNotBlank()) Text(item.baseUrl, color = colors.inkTertiary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (item.apiKeyPreview.isNotBlank() || item.envVarMissing) {
            val keyText = if (item.envVarMissing) "⚠ 环境变量缺失（${item.apiKeyPreview}）" else "Key：${item.apiKeyPreview}"
            Text(keyText, color = if (item.envVarMissing) colors.danger else colors.inkSecondary, fontSize = 11.sp)
        }
        testResult?.let { res ->
            val msg = if (res.ok) "✓ 连通正常（${res.latencyMs}ms${if (res.version.isNotBlank()) " · ${res.version}" else ""}）" else "✗ ${res.error.ifBlank { "连通失败" }}"
            Text(msg, color = if (res.ok) colors.success else colors.danger, fontSize = 11.sp)
        }
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onTest, enabled = !busy, contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)) {
                Text(if (testing) "测试中…" else "测试连通", fontSize = 12.sp)
            }
            if (item.isApiFamily) {
                TextButton(onClick = onEdit, enabled = !busy, contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)) {
                    Text("编辑", fontSize = 12.sp)
                }
            } else {
                Text("CLI/兼容参数请在桌面端编辑", color = colors.inkTertiary, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 4.dp))
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onDelete, enabled = !busy, contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)) {
                Text("删除", color = if (!busy) colors.danger else colors.inkTertiary, fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun EngineBadge(text: String, color: Color) {
    Surface(shape = RoundedCornerShape(999.dp), color = color.copy(alpha = 0.14f)) {
        Text(text, color = color, fontSize = 11.sp, fontWeight = FontWeight.Medium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
    }
}
