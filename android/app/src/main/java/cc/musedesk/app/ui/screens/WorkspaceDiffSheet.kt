package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.countDiffAdditionsAndDeletions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.state.WorkspaceDiffReducer
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceDiffSheet(
    state: MuseDeskUiState,
    threadId: String,
    threadName: String,
    onRefresh: () -> Unit,
    onCommit: (String) -> Unit,
    onClearCommitError: () -> Unit,
    onClose: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val diffState = state.diffState
    val summary = diffState.summary
    val isConnected = state.wsState == WsConnState.CONNECTED

    var commitMsg by remember(threadId) { mutableStateOf("") }
    val seenSuccessNonce = remember(threadId) { mutableIntStateOf(diffState.commitSuccessNonce) }

    LaunchedEffect(threadId) { onRefresh() }
    LaunchedEffect(diffState.commitSuccessNonce) {
        if (diffState.commitSuccessNonce > seenSuccessNonce.intValue) {
            seenSuccessNonce.intValue = diffState.commitSuccessNonce
            commitMsg = ""
        }
    }
    DisposableEffect(Unit) { onDispose { onClose() } }

    val diffLines = remember(summary?.diffText) {
        val text = summary?.diffText.orEmpty()
        if (text.isBlank()) emptyList() else text.lines()
    }
    val (addedCount, removedCount) = remember(summary?.diffText) {
        countDiffAdditionsAndDeletions(summary?.diffText.orEmpty())
    }

    ModalBottomSheet(
        onDismissRequest = { if (!diffState.committing) onClose() },
        sheetState = sheetState,
        containerColor = colors.bgElevated,
        dragHandle = { SheetHandleBar() }
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().fillMaxHeight(0.88f).padding(horizontal = 16.dp).padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("代码改动与提交", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                    Text(threadName, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (summary != null && summary.branch.isNotBlank() && !diffState.isNonGitRepo) {
                    Text(
                        summary.branch, color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.Medium,
                        modifier = Modifier.clip(RoundedCornerShape(8.dp))
                            .background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 8.dp, vertical = 3.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                }
                IconButton(onClick = onRefresh, enabled = isConnected && !diffState.loading && !diffState.committing) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "刷新代码改动", tint = colors.inkSecondary, modifier = Modifier.size(20.dp))
                }
            }

            if (diffState.hasChanges && summary != null) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("${summary.changedFiles.size} 个变更文件", color = colors.inkSecondary, fontSize = 12.sp)
                    if (addedCount > 0) Text("+$addedCount", color = colors.success, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    if (removedCount > 0) Text("-$removedCount", color = colors.danger, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
                if (summary.changedFiles.isNotEmpty()) {
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        summary.changedFiles.forEach { path ->
                            Text(
                                path, color = colors.inkPrimary, fontSize = 11.sp, fontFamily = FontFamily.Monospace,
                                modifier = Modifier.clip(RoundedCornerShape(8.dp))
                                    .background(colors.bgSecondaryFill).padding(horizontal = 8.dp, vertical = 4.dp)
                            )
                        }
                    }
                }
            }

            HairlineDivider()

            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                when {
                    diffState.loading && summary == null -> DiffStatusPlaceholder(loading = true, message = "正在读取工作区代码改动…")
                    diffState.error.isNotBlank() -> DiffStatusPlaceholder(
                        loading = false, message = diffState.error, isError = true, onRetry = if (isConnected) onRefresh else null
                    )
                    diffState.isNonGitRepo -> DiffStatusPlaceholder(loading = false, message = "当前会话目录未初始化 Git 仓库")
                    !diffState.hasChanges -> DiffStatusPlaceholder(loading = false, message = "工作区干净，暂无未提交改动")
                    diffLines.isEmpty() -> DiffStatusPlaceholder(
                        loading = false,
                        message = "检测到 ${summary?.changedFiles?.size ?: 0} 个新建未跟踪文件，一键提交时将自动 git add -A 暂存"
                    )
                    else -> LazyColumn(
                        modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(10.dp))
                            .background(colors.bgCanvas).padding(vertical = 8.dp)
                    ) {
                        itemsIndexed(diffLines) { _, line ->
                            val (fg, bg) = when {
                                line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git") ->
                                    colors.inkPrimary to colors.bgSecondaryFill.copy(alpha = 0.7f)
                                line.startsWith("@@") -> colors.accent to colors.accent.copy(alpha = 0.10f)
                                line.startsWith("+") -> colors.success to colors.success.copy(alpha = 0.10f)
                                line.startsWith("-") -> colors.danger to colors.danger.copy(alpha = 0.10f)
                                else -> colors.inkSecondary to Color.Transparent
                            }
                            Text(
                                text = line.ifEmpty { " " },
                                color = fg,
                                fontSize = 11.sp,
                                lineHeight = 16.sp,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = if (line.startsWith("diff --git")) FontWeight.SemiBold else FontWeight.Normal,
                                modifier = Modifier.fillMaxWidth().background(bg).padding(horizontal = 10.dp, vertical = 1.dp)
                            )
                        }
                    }
                }
            }

            if (diffState.hasChanges) {
                if (diffState.commitError.isNotBlank()) {
                    Text(
                        diffState.commitError, color = colors.danger, fontSize = 12.sp,
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                            .background(colors.danger.copy(alpha = 0.12f)).padding(10.dp)
                    )
                }
                OutlinedTextField(
                    value = commitMsg,
                    onValueChange = { commitMsg = it; if (diffState.commitError.isNotBlank()) onClearCommitError() },
                    label = { Text("提交说明（Commit Message）") },
                    placeholder = { Text("留空默认：${WorkspaceDiffReducer.DEFAULT_COMMIT_MESSAGE}") },
                    singleLine = true,
                    enabled = !diffState.committing,
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    onClick = { onCommit(commitMsg) },
                    enabled = isConnected && !diffState.committing && !diffState.loading,
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                    modifier = Modifier.fillMaxWidth().height(46.dp)
                ) {
                    if (diffState.committing) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                        Spacer(Modifier.width(8.dp))
                        Text("正在提交到主机…", color = Color.White, fontSize = 14.sp)
                    } else {
                        Text("暂存并一键提交（按本空间 Git 身份）", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

@Composable
private fun DiffStatusPlaceholder(
    loading: Boolean,
    message: String,
    isError: Boolean = false,
    onRetry: (() -> Unit)? = null
) {
    val colors = LocalMuseDeskColors.current
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.padding(horizontal = 20.dp)
        ) {
            if (loading) CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
            Text(message, color = if (isError) colors.danger else colors.inkSecondary, fontSize = 13.sp)
            if (onRetry != null) {
                TextButton(onClick = onRetry) { Text("重试", color = colors.accent, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}
