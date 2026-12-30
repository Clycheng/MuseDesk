package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.AgentControlHelper
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WORKSPACE_ACCENT_PRESETS
import cc.musedesk.app.state.WorkspaceConfigDraft
import cc.musedesk.app.state.WorkspaceConfigReducer
import cc.musedesk.app.state.WorkspaceConfigSheetActions
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.components.parseHexColor
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceConfigSheet(
    state: MuseDeskUiState,
    workspace: WorkspaceSummary,
    actions: WorkspaceConfigSheetActions,
    onDismiss: () -> Unit
) {
    if (state.isSharedMember || !WorkspaceConfigReducer.isEditableWorkspace(workspace.id)) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val cfg = state.workspaceConfigState
    val isConnected = state.wsState == WsConnState.CONNECTED
    val selectableEngines = remember(state.availableEngines, state.accessRole, state.accessMode) {
        AgentControlHelper.visibleEnginesForState(state)
    }

    var name by remember(workspace.id) { mutableStateOf(workspace.name) }
    var accentColor by remember(workspace.id) { mutableStateOf(workspace.accentColor.ifBlank { "#007AFF" }) }
    var defaultEngine by remember(workspace.id) { mutableStateOf(workspace.defaultEngine) }
    var gitAuthorName by remember(workspace.id) { mutableStateOf(workspace.gitAuthorName) }
    var gitAuthorEmail by remember(workspace.id) { mutableStateOf(workspace.gitAuthorEmail) }
    val seenSuccessNonce = remember(workspace.id) { mutableIntStateOf(cfg.saveSuccessNonce) }

    LaunchedEffect(workspace.id) { actions.onOpenEdit(workspace.id) }
    LaunchedEffect(cfg.saveSuccessNonce) {
        if (cfg.saveSuccessNonce > seenSuccessNonce.intValue) {
            seenSuccessNonce.intValue = cfg.saveSuccessNonce
            onDismiss()
        }
    }
    DisposableEffect(Unit) { onDispose { actions.onClose() } }

    ModalBottomSheet(
        onDismissRequest = { if (!cfg.saving) { actions.onClose(); onDismiss() } },
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 26.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text("编辑工作区配置", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)

            if (!state.isNonOwner && workspace.rootPath.isNotBlank()) {
                Column(
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(3.dp)
                ) {
                    Text(workspace.rootPath, color = colors.inkSecondary, fontSize = 11.sp, fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val extraCount = workspace.allowedRoots.size
                    Text(
                        if (extraCount > 0) "已保留 $extraCount 个额外授权目录（手机端保存不改动）" else "按默认工作区根目录隔离",
                        color = colors.inkTertiary, fontSize = 11.sp
                    )
                }
            }

            if (cfg.error.isNotBlank()) {
                Text(
                    cfg.error, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.12f)).padding(9.dp)
                )
            }

            OutlinedTextField(
                value = name,
                onValueChange = { name = it; if (cfg.error.isNotBlank()) actions.onClearError() },
                label = { Text("工作区名称") },
                singleLine = true,
                enabled = !cfg.saving,
                modifier = Modifier.fillMaxWidth()
            )

            Text("主题色标", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                WORKSPACE_ACCENT_PRESETS.forEach { hex ->
                    val picked = accentColor.equals(hex, ignoreCase = true)
                    val dot = parseHexColor(hex, colors.accent)
                    Box(
                        modifier = Modifier
                            .size(30.dp)
                            .clip(CircleShape)
                            .background(dot)
                            .then(if (picked) Modifier.border(2.5.dp, colors.inkPrimary, CircleShape) else Modifier)
                            .clickable(enabled = !cfg.saving) { accentColor = hex },
                        contentAlignment = Alignment.Center
                    ) {
                        if (picked) Icon(Icons.Rounded.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                    }
                }
            }

            Text("空间默认引擎", color = colors.inkSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                EngineChip("跟随默认", defaultEngine.isBlank(), !cfg.saving) { defaultEngine = "" }
                selectableEngines.forEach { opt ->
                    EngineChip(opt.displayName.ifBlank { opt.id }, defaultEngine.equals(opt.id, ignoreCase = true), !cfg.saving) {
                        defaultEngine = opt.id
                    }
                }
            }

            OutlinedTextField(
                value = gitAuthorName,
                onValueChange = { gitAuthorName = it; if (cfg.error.isNotBlank()) actions.onClearError() },
                label = { Text("Git 提交作者名（可选）") },
                placeholder = { Text("留空则跟随主机默认 Git 身份") },
                singleLine = true,
                enabled = !cfg.saving,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = gitAuthorEmail,
                onValueChange = { gitAuthorEmail = it; if (cfg.error.isNotBlank()) actions.onClearError() },
                label = { Text("Git 提交邮箱（可选）") },
                placeholder = { Text("例如 dev@example.com") },
                singleLine = true,
                enabled = !cfg.saving,
                modifier = Modifier.fillMaxWidth()
            )

            WorkspaceCopyStyleSection(
                state = state,
                targetWorkspaceId = workspace.id,
                isConnected = isConnected,
                disabled = cfg.saving
            )

            Spacer(Modifier.height(4.dp))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { actions.onClose(); onDismiss() }, enabled = !cfg.saving) {
                    Text("取消", color = colors.inkSecondary)
                }
                Spacer(Modifier.width(8.dp))
                Button(
                    onClick = {
                        actions.onSave(
                            WorkspaceConfigDraft(
                                workspaceId = workspace.id,
                                name = name,
                                accentColor = accentColor,
                                defaultEngine = defaultEngine,
                                gitAuthorName = gitAuthorName,
                                gitAuthorEmail = gitAuthorEmail,
                                allowedRoots = workspace.allowedRoots
                            )
                        )
                    },
                    enabled = isConnected && !cfg.saving && name.trim().isNotEmpty(),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
                ) {
                    Text(if (cfg.saving) "保存中…" else "保存配置", color = Color.White, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun EngineChip(label: String, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Text(
        text = label,
        color = if (selected) Color.White else colors.inkPrimary,
        fontSize = 12.sp,
        fontWeight = FontWeight.Medium,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) colors.accent else colors.bgSecondaryFill)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 6.dp)
    )
}
