package cc.musedesk.app.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.AgentGenesisPhase
import cc.musedesk.app.core.GENESIS_MAX_FILES
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.formatFileSizeBytes
import cc.musedesk.app.core.formatGenesisActLabel
import cc.musedesk.app.state.AgentGenesisActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

private val GENESIS_ENGINES = listOf("" to "自动", "claude" to "Claude", "codex" to "Codex", "antigravity" to "Antigravity")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AgentGenesisSheet(
    state: MuseDeskUiState,
    actions: AgentGenesisActions,
    onConfirmedOpenThread: (String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val context = LocalContext.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val g = state.teamCreateState.genesis
    val isConnected = state.wsState == WsConnState.CONNECTED
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) actions.uploadMaterialFromUri(context, uri)
    }

    val initialSeq = remember { g.lastConfirmedSeq }

    LaunchedEffect(g.lastConfirmedSeq) {
        if (g.lastConfirmedSeq > initialSeq && g.lastConfirmedThreadId.isNotBlank()) {
            onDismiss()
            onConfirmedOpenThread(g.lastConfirmedThreadId)
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.86f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Column {
                Text("一句话孵化定制 AI 员工", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    "入职空间：${state.workspaceName(state.selectedWorkspaceId)} · 仅宿主机主人可用",
                    color = colors.inkSecondary,
                    fontSize = 12.sp
                )
            }

            HairlineDivider()

            if (g.error.isNotBlank()) {
                Text(
                    g.error,
                    color = colors.danger,
                    fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                        .background(colors.danger.copy(alpha = 0.12f)).padding(10.dp)
                )
            }

            when (g.phase) {
                AgentGenesisPhase.IDLE, AgentGenesisPhase.ERROR -> {
                    OutlinedTextField(
                        value = g.prompt,
                        onValueChange = actions::updatePrompt,
                        minLines = 3,
                        maxLines = 6,
                        label = { Text("描述你想要的 AI 员工（例如：帮我做竞品定价与毒舌审稿）", fontSize = 12.sp) },
                        modifier = Modifier.fillMaxWidth()
                    )
                    Text("首选引擎（默认由宿主机自动选择已登录引擎）", color = colors.inkSecondary, fontSize = 12.sp)
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        GENESIS_ENGINES.forEach { (key, label) ->
                            val active = g.selectedEngine == key
                            Box(
                                modifier = Modifier.weight(1f).clip(RoundedCornerShape(8.dp))
                                    .background(if (active) colors.accent else colors.bgSecondaryFill)
                                    .clickable { actions.selectEngine(key) }
                                    .padding(vertical = 8.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(label, color = if (active) Color.White else colors.inkPrimary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("参考资料（${g.uploadedFiles.size}/$GENESIS_MAX_FILES，支持 md/txt/pdf/docx 等）", color = colors.inkSecondary, fontSize = 11.sp, modifier = Modifier.weight(1f))
                        TextButton(
                            onClick = { filePicker.launch(arrayOf("*/*")) },
                            enabled = isConnected && !g.uploading && g.uploadedFiles.size < GENESIS_MAX_FILES
                        ) { Text(if (g.uploading) "上传中…" else "+ 添加资料", color = colors.accent, fontSize = 12.sp) }
                    }
                    if (g.uploadError.isNotBlank()) {
                        Text(g.uploadError, color = colors.danger, fontSize = 11.sp)
                    }
                    if (g.uploadedFiles.isNotEmpty()) {
                        Row(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            g.uploadedFiles.forEach { f ->
                                val statusTag = if (f.done) formatFileSizeBytes(f.totalSize) else "上传中…"
                                Row(
                                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(colors.bgSecondaryFill).padding(horizontal = 8.dp, vertical = 5.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                                ) {
                                    Text("${f.fileName} ($statusTag)", color = colors.inkPrimary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    if (!g.uploading) {
                                        Text("×", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.clickable { actions.removeUploadedFile(f.fileId) })
                                    }
                                }
                            }
                        }
                    }
                    Button(
                        onClick = { actions.startGenesis(g.prompt, g.selectedEngine) },
                        enabled = isConnected && !g.uploading && (g.prompt.trim().isNotEmpty() || g.uploadedFiles.any { it.done }),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                        modifier = Modifier.fillMaxWidth().height(46.dp)
                    ) {
                        Text("开始孵化定制员工", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    }
                }

                AgentGenesisPhase.RUNNING -> {
                    Column(
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
                            .background(colors.bgCanvas).padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(20.dp))
                            Text(formatGenesisActLabel(g.act), color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                        }
                        LinearProgressIndicator(
                            progress = { (g.progress.coerceIn(5, 100)) / 100f },
                            color = colors.accent,
                            trackColor = colors.bgSecondaryFill,
                            modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp))
                        )
                        Text(
                            g.statusMessage.ifBlank { "宿主机正在生成角色定位、专属技能与盲区演练…" },
                            color = colors.inkSecondary,
                            fontSize = 12.sp
                        )
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            TextButton(onClick = { actions.refreshStatus() }, enabled = isConnected) {
                                Text("刷新进度", color = colors.accent, fontSize = 12.sp)
                            }
                            Spacer(Modifier.width(8.dp))
                            TextButton(onClick = { actions.cancelGenesis() }, enabled = !g.cancelling) {
                                Text(if (g.cancelling) "取消中…" else "取消孵化", color = colors.danger, fontSize = 12.sp)
                            }
                        }
                    }
                }

                AgentGenesisPhase.READY, AgentGenesisPhase.CONFIRMING -> {
                    val draft = g.draft
                    if (draft != null) {
                        if (draft.degraded) {
                            Text(
                                "提示：部分孵化步骤已降级（${draft.degradedReason.ifBlank { "可确认入职后再微调" }}）",
                                color = colors.warn,
                                fontSize = 12.sp
                            )
                        }
                        if (draft.summary.isNotBlank()) {
                            Text(
                                draft.summary,
                                color = colors.inkSecondary,
                                fontSize = 13.sp,
                                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                                    .background(colors.bgCanvas).padding(10.dp)
                            )
                        }
                        OutlinedTextField(
                            value = g.editedName,
                            onValueChange = { actions.updateDraftFields(it, g.editedRole, g.editedGreeting, g.includeCustomSkill) },
                            singleLine = true,
                            label = { Text("员工名称", fontSize = 12.sp) },
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = g.editedRole,
                            onValueChange = { actions.updateDraftFields(g.editedName, it, g.editedGreeting, g.includeCustomSkill) },
                            singleLine = true,
                            label = { Text("岗位角色", fontSize = 12.sp) },
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = g.editedGreeting,
                            onValueChange = { actions.updateDraftFields(g.editedName, g.editedRole, it, g.includeCustomSkill) },
                            minLines = 2,
                            maxLines = 4,
                            label = { Text("入职开场白", fontSize = 12.sp) },
                            modifier = Modifier.fillMaxWidth()
                        )
                        if (draft.customSkillName.isNotBlank()) {
                            Row(
                                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                                    .background(colors.bgCanvas).padding(horizontal = 12.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("同步写入专属技能", color = colors.inkPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                                    Text(draft.customSkillName, color = colors.inkSecondary, fontSize = 11.sp)
                                }
                                Switch(
                                    checked = g.includeCustomSkill,
                                    onCheckedChange = { actions.updateDraftFields(g.editedName, g.editedRole, g.editedGreeting, it) },
                                    colors = SwitchDefaults.colors(checkedTrackColor = colors.success)
                                )
                            }
                        }
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            TextButton(
                                onClick = { actions.cancelGenesis() },
                                enabled = g.phase != AgentGenesisPhase.CONFIRMING && !g.cancelling,
                                modifier = Modifier.weight(1f)
                            ) { Text("放弃草稿", color = colors.inkSecondary, fontSize = 13.sp) }
                            Button(
                                onClick = { actions.confirmGenesis() },
                                enabled = isConnected && g.phase != AgentGenesisPhase.CONFIRMING,
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                                modifier = Modifier.weight(2f).height(44.dp)
                            ) {
                                Text(
                                    if (g.phase == AgentGenesisPhase.CONFIRMING) "入职中…" else "确认入职",
                                    color = Color.White,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
