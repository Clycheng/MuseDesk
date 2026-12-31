package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import cc.musedesk.app.core.WorkspaceDocsSheetActions
import cc.musedesk.app.core.WorkspaceFilesSheetActions
import cc.musedesk.app.core.WorkspaceRulesSheetActions
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceDocsSheet(
    state: MuseDeskUiState,
    actions: WorkspaceDocsSheetActions,
    rulesActions: WorkspaceRulesSheetActions,
    filesActions: WorkspaceFilesSheetActions,
    onShowToast: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val docsState = state.docsState
    val isConnected = state.wsState == WsConnState.CONNECTED
    val canManage = !state.isNonOwner
    var showNewDocSheet by remember { mutableStateOf(false) }
    var showRulesSheet by remember { mutableStateOf(false) }
    var showFilesSheet by remember { mutableStateOf(false) }

    LaunchedEffect(state.activeHostId, state.selectedWorkspaceId) { actions.onLoadDocs("") }

    val scopeLabel = formatDocsScopeLabel(state)

    ModalBottomSheet(
        onDismissRequest = { actions.onCloseDoc(); onDismiss() },
        sheetState = sheetState, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.86f).padding(horizontal = 16.dp)) {
            if (docsState.activeDocId.isNotBlank()) {
                DocReaderView(
                    state = state, canManage = canManage, isConnected = isConnected,
                    onBack = actions.onCloseDoc,
                    onRetry = { actions.onReadDoc(docsState.activeDocId) },
                    onTogglePin = { doc -> actions.onPinDoc(doc.id, !doc.pinned) },
                    onCopy = {
                        if (docsState.activeContent.isNotBlank()) {
                            clipboard.setText(AnnotatedString(docsState.activeContent))
                            onShowToast("已复制文档全文")
                        }
                    }
                )
            } else {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        Text("共享文档", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.width(8.dp))
                        Text(
                            scopeLabel, color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 9.dp, vertical = 3.dp)
                        )
                    }
                    if (!state.isSharedMember) {
                        TextButton(onClick = { showFilesSheet = true }, enabled = isConnected) { Text("文件", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold) }
                        TextButton(onClick = { showRulesSheet = true }, enabled = isConnected) { Text("规矩", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold) }
                    }
                    if (canManage) {
                        TextButton(onClick = { showNewDocSheet = true }, enabled = isConnected) {
                            Icon(Icons.Rounded.Add, contentDescription = null, tint = colors.accent, modifier = Modifier.size(16.dp))
                            Text("新建", color = colors.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                    IconButton(onClick = { actions.onLoadDocs(docsState.query) }) { Icon(Icons.Rounded.Refresh, contentDescription = "刷新文档", tint = colors.inkSecondary, modifier = Modifier.size(20.dp)) }
                }
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = docsState.query, onValueChange = actions.onLoadDocs,
                    placeholder = { Text("搜索当前空间共享文档标题或内容", fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, tint = colors.inkSecondary) },
                    trailingIcon = {
                        if (docsState.query.isNotEmpty()) {
                            IconButton(onClick = { actions.onLoadDocs("") }) {
                                Icon(Icons.Rounded.Close, contentDescription = "清空", tint = colors.inkSecondary, modifier = Modifier.size(18.dp))
                            }
                        }
                    },
                    singleLine = true, shape = RoundedCornerShape(12.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = colors.accent, unfocusedBorderColor = Color.Transparent,
                        focusedContainerColor = colors.bgCanvas, unfocusedContainerColor = colors.bgCanvas,
                        focusedTextColor = colors.inkPrimary, unfocusedTextColor = colors.inkPrimary
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(10.dp))
                when {
                    docsState.loading && docsState.docs.isEmpty() -> DocsCenteredStatus(loading = true, message = "正在加载共享文档…")
                    docsState.error.isNotBlank() && docsState.docs.isEmpty() -> DocsCenteredStatus(
                        loading = false, message = docsState.error, isError = true, retryLabel = "重试",
                        onRetry = { actions.onLoadDocs(docsState.query) }
                    )
                    docsState.docs.isEmpty() -> DocsCenteredStatus(
                        loading = false,
                        message = if (docsState.query.isBlank()) {
                            if (canManage) "当前空间暂无共享文档，点右上角「新建」即可创建" else "当前空间暂无共享文档"
                        } else "未找到匹配的共享文档"
                    )
                    else -> {
                        if (docsState.error.isNotBlank()) {
                            Text(docsState.error, color = colors.danger, fontSize = 12.sp, modifier = Modifier.padding(bottom = 6.dp))
                        }
                        LazyColumn(modifier = Modifier.fillMaxSize()) {
                            items(docsState.docs, key = { it.id }) { doc ->
                                SharedDocListRow(
                                    doc = doc, canManage = canManage, isConnected = isConnected,
                                    pinning = docsState.pinningDocIds.contains(doc.id),
                                    onClick = { actions.onReadDoc(doc.id) },
                                    onTogglePin = { actions.onPinDoc(doc.id, !doc.pinned) }
                                )
                                HairlineDivider(startIndent = 4.dp)
                            }
                        }
                    }
                }
            }
        }
    }

    if (showNewDocSheet && canManage) {
        NewWorkspaceDocSheet(state = state, onSave = actions.onSaveDoc, onClearError = actions.onClearSaveError, onDismiss = { showNewDocSheet = false })
    }
    if (showRulesSheet && !state.isSharedMember) {
        WorkspaceRulesSheet(state = state, actions = rulesActions, onDismiss = { showRulesSheet = false })
    }
    if (showFilesSheet && !state.isSharedMember) {
        WorkspaceFilesSheet(state = state, actions = filesActions, onShowToast = onShowToast, onDismiss = { showFilesSheet = false })
    }
}
