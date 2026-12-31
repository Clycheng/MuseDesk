package cc.musedesk.app.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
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
        if (shouldAutoOpenConfirmedGenesis(initialSeq, g.lastConfirmedSeq, g.lastConfirmedThreadId)) {
            onDismiss()
            onConfirmedOpenThread(g.lastConfirmedThreadId)
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
        Column(
            modifier = Modifier.fillMaxWidth().fillMaxHeight(0.86f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Column {
                Text("一句话孵化定制 AI 员工", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                Text("入职空间：${state.workspaceName(state.selectedWorkspaceId)} · 仅宿主机主人可用", color = colors.inkSecondary, fontSize = 12.sp)
            }
            HairlineDivider()

            if (g.error.isNotBlank()) {
                Text(
                    g.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.12f)).padding(10.dp)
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
                                    .clickable { actions.selectEngine(key) }.padding(vertical = 8.dp),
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
                        enabled = canStartAgentGenesis(isConnected, g),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                        modifier = Modifier.fillMaxWidth().height(46.dp)
                    ) {
                        Text("开始孵化定制员工", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    }
                }

                AgentGenesisPhase.RUNNING -> AgentGenesisRunningCard(
                    g = g,
                    isConnected = isConnected,
                    onRefreshStatus = actions::refreshStatus,
                    onCancelGenesis = actions::cancelGenesis
                )

                AgentGenesisPhase.READY, AgentGenesisPhase.CONFIRMING -> AgentGenesisDraftReviewSection(
                    g = g,
                    isConnected = isConnected,
                    actions = actions
                )
            }
        }
    }
}
