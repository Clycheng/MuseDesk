package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceDocsReducer
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewWorkspaceDocSheet(
    state: MuseDeskUiState,
    onSave: (title: String, content: String, pinned: Boolean) -> Unit,
    onClearError: () -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val docsState = state.docsState
    val targetWsId = WorkspaceDocsReducer.effectiveSaveWorkspaceId(state.selectedWorkspaceId)
    val targetWsName = state.workspaceName(targetWsId)
    val isConnected = state.wsState == WsConnState.CONNECTED

    var title by remember { mutableStateOf("") }
    var content by remember { mutableStateOf("") }
    var pinned by remember { mutableStateOf(true) }
    var localError by remember { mutableStateOf("") }
    val startNonce = remember { mutableIntStateOf(docsState.saveSuccessNonce) }

    LaunchedEffect(Unit) { onClearError() }
    LaunchedEffect(docsState.saveSuccessNonce) {
        if (docsState.saveSuccessNonce > startNonce.intValue) onDismiss()
    }

    val displayError = docsState.saveError.ifBlank { localError }

    ModalBottomSheet(
        onDismissRequest = { if (!docsState.saving) onDismiss() },
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().fillMaxHeight(0.84f)
                .verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("新建共享文档", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.width(8.dp))
                Text(
                    "归属空间：$targetWsName",
                    color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium,
                    modifier = Modifier.clip(RoundedCornerShape(10.dp))
                        .background(colors.accent.copy(alpha = 0.12f))
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                )
            }
            if (displayError.isNotBlank()) {
                Text(
                    displayError, color = colors.danger, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                        .background(colors.danger.copy(alpha = 0.12f)).padding(10.dp)
                )
            }
            OutlinedTextField(
                value = title,
                onValueChange = { title = it; localError = ""; if (docsState.saveError.isNotBlank()) onClearError() },
                label = { Text("文档标题") },
                placeholder = { Text("例：项目规范 / 接口约定") },
                singleLine = true,
                enabled = !docsState.saving,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = content,
                onValueChange = { content = it; localError = ""; if (docsState.saveError.isNotBlank()) onClearError() },
                label = { Text("Markdown 正文") },
                placeholder = { Text("输入希望本空间 AI 员工共同遵守的规范、背景或需求…") },
                minLines = 6,
                maxLines = 12,
                enabled = !docsState.saving,
                modifier = Modifier.fillMaxWidth()
            )
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("置顶注入本空间 L0 上下文", color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                    Text("开启后，本空间内所有 AI 员工开新轮次都会自动读取此文档", color = colors.inkSecondary, fontSize = 11.sp)
                }
                Switch(checked = pinned, enabled = !docsState.saving, onCheckedChange = { pinned = it })
            }
            Spacer(Modifier.height(4.dp))
            Button(
                onClick = {
                    if (title.trim().isEmpty()) { localError = "请输入文档标题"; return@Button }
                    if (content.trim().isEmpty()) { localError = "请输入文档正文内容"; return@Button }
                    localError = ""
                    onSave(title, content, pinned)
                },
                enabled = isConnected && !docsState.saving,
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                modifier = Modifier.fillMaxWidth().height(46.dp)
            ) {
                if (docsState.saving) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                    Spacer(Modifier.width(8.dp))
                    Text("正在保存…", color = Color.White, fontSize = 14.sp)
                } else {
                    Text("保存共享文档", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
