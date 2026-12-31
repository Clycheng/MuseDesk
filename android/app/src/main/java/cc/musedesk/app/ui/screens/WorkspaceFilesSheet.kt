package cc.musedesk.app.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.FsShortcutItem
import cc.musedesk.app.core.WorkspaceFilesSheetActions
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceFilesSheet(
    state: MuseDeskUiState,
    actions: WorkspaceFilesSheetActions,
    onShowToast: (String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedMember) return
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val context = LocalContext.current
    val uploadPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) actions.onUploadUri(context, uri)
    }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val fs = state.filesState
    val isConnected = state.wsState == WsConnState.CONNECTED
    val selectedWsRoot = state.workspaces.firstOrNull { it.id == state.selectedWorkspaceId }?.rootPath.orEmpty().trim()
    val targetWsName = state.workspaceName(state.selectedWorkspaceId)

    LaunchedEffect(state.activeHostId, selectedWsRoot) { actions.onOpen(selectedWsRoot) }
    DisposableEffect(Unit) { onDispose { actions.onCloseBrowser() } }

    ModalBottomSheet(
        onDismissRequest = { actions.onCloseBrowser(); onDismiss() },
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.88f).padding(horizontal = 16.dp).padding(bottom = 20.dp)) {
            if (fs.previewPath.isNotBlank()) {
                FilePreviewPane(
                    state = state,
                    onBack = actions.onClosePreview,
                    onCopy = {
                        if (fs.previewContent.isNotBlank()) {
                            clipboard.setText(AnnotatedString(fs.previewContent))
                            onShowToast("已复制文件内容")
                        }
                    }
                )
            } else {
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Row(modifier = Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                        Text("工作区文件", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.width(8.dp))
                        Text(
                            targetWsName, color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.Medium,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 7.dp, vertical = 2.dp)
                        )
                    }
                    TextButton(onClick = { uploadPicker.launch(arrayOf("*/*")) }, enabled = isConnected && !fs.loading && !fs.upload.uploading) {
                        Text("上传", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                    TextButton(onClick = actions.onToggleHidden, enabled = isConnected && !fs.loading) {
                        Text(if (fs.showHidden) "隐藏点文件" else "显示隐藏", color = colors.inkSecondary, fontSize = 12.sp)
                    }
                    IconButton(onClick = actions.onRefresh, enabled = isConnected && !fs.loading) {
                        Icon(Icons.Rounded.Refresh, contentDescription = "刷新目录", tint = colors.inkSecondary, modifier = Modifier.size(20.dp))
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        fs.currentPath.ifBlank { "默认工作区目录" },
                        color = colors.inkSecondary, fontSize = 11.sp, fontFamily = FontFamily.Monospace,
                        maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)
                    )
                    if (canNavigateUpDir(fs)) {
                        TextButton(onClick = actions.onNavigateUp, enabled = isConnected && !fs.loading) {
                            Text("返回上级", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }

                val shortcutList = fs.shortcuts.ifEmpty {
                    if (selectedWsRoot.isNotBlank()) listOf(FsShortcutItem(label = targetWsName, path = selectedWsRoot, isWorkspace = true))
                    else emptyList()
                }
                if (shortcutList.isNotEmpty()) {
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = 6.dp, bottom = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        shortcutList.forEach { sc ->
                            val selected = sc.path.trimEnd('/', '\\') == fs.currentPath.trimEnd('/', '\\')
                            Text(
                                sc.label, color = if (selected) colors.accent else colors.inkSecondary,
                                fontSize = 11.sp, fontWeight = FontWeight.Medium,
                                modifier = Modifier.clip(RoundedCornerShape(8.dp))
                                    .background(if (selected) colors.accent.copy(alpha = 0.14f) else colors.bgSecondaryFill)
                                    .clickable(enabled = isConnected && !fs.loading) { actions.onOpenDir(sc.path) }
                                    .padding(horizontal = 9.dp, vertical = 4.dp)
                            )
                        }
                    }
                }

                WorkspaceUploadBanner(upload = fs.upload, onCancelUpload = actions.onCancelUpload)
                if (fs.truncated) {
                    Text("当前目录条目较多，仅展示前 200 项", color = colors.warn, fontSize = 11.sp, modifier = Modifier.padding(vertical = 3.dp))
                }
                HairlineDivider()

                when {
                    fs.loading && fs.entries.isEmpty() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
                    }
                    fs.listError.isNotBlank() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(fs.listError, color = colors.danger, fontSize = 13.sp)
                            TextButton(onClick = actions.onRefresh) { Text("重试", color = colors.accent) }
                        }
                    }
                    fs.entries.isEmpty() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text("该目录为空", color = colors.inkSecondary, fontSize = 13.sp)
                    }
                    else -> LazyColumn(modifier = Modifier.fillMaxSize()) {
                        items(fs.entries, key = { it.path }) { entry ->
                            FsEntryRow(
                                entry = entry,
                                onClick = {
                                    when {
                                        entry.isDir -> actions.onOpenDir(entry.path)
                                        entry.isImage -> actions.onReadImage(entry)
                                        else -> actions.onReadFile(entry)
                                    }
                                }
                            )
                            HairlineDivider(startIndent = 34.dp)
                        }
                    }
                }
            }
        }
    }
}
