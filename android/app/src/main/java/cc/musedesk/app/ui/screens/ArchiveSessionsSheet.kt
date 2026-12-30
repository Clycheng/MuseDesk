package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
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
import cc.musedesk.app.core.ARCHIVE_ADOPT_ENGINES
import cc.musedesk.app.core.ARCHIVE_ENGINE_FILTERS
import cc.musedesk.app.core.ArchivedSessionItem
import cc.musedesk.app.core.archiveEngineLabel
import cc.musedesk.app.state.ArchiveSheetActions
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ArchiveSessionsSheet(
    state: MuseDeskUiState,
    actions: ArchiveSheetActions,
    onOpenThread: (String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val arch = state.archiveState
    val initialAdoptNonce = remember { arch.adoptSuccessNonce }
    var searchInput by remember(arch.query) { mutableStateOf(arch.query) }
    var selectedEngine by remember(arch.activeSessionId) {
        mutableStateOf(arch.activeSession?.sourceEngine?.ifBlank { "claude" } ?: "claude")
    }

    LaunchedEffect(Unit) { actions.onList("all", "") }
    LaunchedEffect(arch.adoptSuccessNonce) {
        if (arch.adoptSuccessNonce > initialAdoptNonce && arch.lastAdoptedThreadId.isNotBlank()) {
            onOpenThread(arch.lastAdoptedThreadId)
            onDismiss()
        }
    }
    DisposableEffect(Unit) { onDispose { actions.onCloseSheet() } }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.bgSurface
    ) {
        Column(modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 4.dp)) {
            val activeSess = arch.activeSession
            if (activeSess != null || arch.activeSessionId.isNotBlank()) {
                ArchivePreviewPane(state, activeSess, selectedEngine, { selectedEngine = it }, actions) { tid ->
                    onOpenThread(tid); onDismiss()
                }
            } else {
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("历史 CLI 会话档案馆", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                        Text("共 ${arch.stats.sessionCount} 条 · 已接管 ${arch.stats.adoptedCount} 条", color = colors.inkSecondary, fontSize = 12.sp)
                    }
                    OutlinedButton(onClick = actions.onScan, enabled = !arch.scanning, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)) {
                        if (arch.scanning) {
                            CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
                            Spacer(Modifier.width(6.dp))
                            Text("扫描中…", fontSize = 12.sp)
                        } else Text("重新扫描", fontSize = 12.sp)
                    }
                }
                Spacer(Modifier.height(10.dp))
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = searchInput, onValueChange = { searchInput = it },
                        placeholder = { Text("按标题、分支或工作区搜索", fontSize = 13.sp) },
                        singleLine = true, modifier = Modifier.weight(1f)
                    )
                    Button(
                        onClick = { actions.onList(arch.engineFilter, searchInput) },
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp)
                    ) { Text("搜索", fontSize = 13.sp) }
                }
                Spacer(Modifier.height(8.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(ARCHIVE_ENGINE_FILTERS) { (key, label) ->
                        val active = arch.engineFilter == key
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = if (active) colors.accent else colors.bgCanvas,
                            modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { actions.onList(key, searchInput) }
                        ) {
                            Text(label, color = if (active) Color.White else colors.inkPrimary, fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                if (arch.error.isNotBlank()) Text(arch.error, color = colors.danger, fontSize = 12.sp, modifier = Modifier.padding(bottom = 6.dp))
                Box(modifier = Modifier.fillMaxWidth().heightIn(min = 180.dp, max = 420.dp)) {
                    when {
                        arch.loading && arch.sessions.isEmpty() -> Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(modifier = Modifier.size(26.dp), strokeWidth = 2.5.dp)
                        }
                        arch.sessions.isEmpty() -> Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                            Text("暂无匹配的历史 CLI 会话，可点击右上角「重新扫描」", color = colors.inkSecondary, fontSize = 13.sp)
                        }
                        else -> LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(bottom = 12.dp)) {
                            items(arch.sessions, key = { it.id }) { sess ->
                                ArchiveSessionCard(sess, { actions.onOpenPreview(sess.id) }) { onOpenThread(sess.adoptedThreadId); onDismiss() }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ArchiveSessionCard(session: ArchivedSessionItem, onClick: () -> Unit, onJumpAdopted: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Surface(
        shape = RoundedCornerShape(12.dp), color = colors.bgCanvas,
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick)
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(session.title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(6.dp))
                Text(archiveEngineLabel(session.sourceEngine), color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.Medium)
            }
            val meta = buildList {
                add("${session.messageCount} 条消息")
                if (session.gitBranch.isNotBlank()) add("分支 ${session.gitBranch}")
                if (session.workspaceName.isNotBlank()) add(session.workspaceName)
            }.joinToString(" · ")
            Text(meta, color = colors.inkSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
            if (session.preview.isNotBlank()) {
                Text(session.preview, color = colors.inkSecondary, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp))
            }
            if (session.adoptedThreadId.isNotBlank()) {
                Row(modifier = Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = onJumpAdopted, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp)) {
                        Text("已接管 · 去对话 ›", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }
        }
    }
}

@Composable
private fun ArchivePreviewPane(
    state: MuseDeskUiState,
    session: ArchivedSessionItem?,
    selectedEngine: String,
    onSelectEngine: (String) -> Unit,
    actions: ArchiveSheetActions,
    onJumpThread: (String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val arch = state.archiveState
    val sid = session?.id ?: arch.activeSessionId
    val srcEng = session?.sourceEngine.orEmpty()
    val mode = if (srcEng.isNotBlank() && selectedEngine != srcEng) "handoff" else "native"
    val adopting = arch.adoptingSessionId.isNotEmpty()

    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = actions.onClosePreview, contentPadding = PaddingValues(horizontal = 6.dp)) { Text("‹ 返回列表", color = colors.accent, fontSize = 13.sp) }
        Text(session?.title ?: "历史会话预览", color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
    }
    HairlineDivider()
    Box(modifier = Modifier.fillMaxWidth().heightIn(min = 160.dp, max = 320.dp).padding(vertical = 8.dp)) {
        when {
            arch.previewLoading -> Box(Modifier.fillMaxWidth().padding(28.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(modifier = Modifier.size(24.dp), strokeWidth = 2.dp) }
            arch.previewError.isNotBlank() -> Text(arch.previewError, color = colors.danger, fontSize = 13.sp, modifier = Modifier.padding(12.dp))
            arch.previewMessages.isEmpty() -> Text("该历史会话暂无可展示的文本消息", color = colors.inkSecondary, fontSize = 13.sp, modifier = Modifier.padding(12.dp))
            else -> LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(arch.previewMessages) { msg ->
                    val isUser = msg.from == "user"
                    Column(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(if (isUser) colors.accent.copy(alpha = 0.12f) else colors.bgCanvas).padding(10.dp)) {
                        Text(if (isUser) "你" else archiveEngineLabel(msg.engine.ifBlank { srcEng }), color = colors.inkSecondary, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                        Text(msg.text, color = colors.inkPrimary, fontSize = 13.sp, maxLines = 8, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
                    }
                }
            }
        }
    }
    HairlineDivider()
    Spacer(Modifier.height(8.dp))
    Text("接管目标引擎", color = colors.inkSecondary, fontSize = 12.sp)
    Spacer(Modifier.height(6.dp))
    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(ARCHIVE_ADOPT_ENGINES) { (key, label) ->
            val picked = selectedEngine == key
            Surface(
                shape = RoundedCornerShape(16.dp), color = if (picked) colors.accent else colors.bgCanvas,
                modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable(enabled = !adopting) { onSelectEngine(key) }
            ) {
                Text(if (key == srcEng) "$label（原引擎）" else label, color = if (picked) Color.White else colors.inkPrimary, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
            }
        }
    }
    if (arch.adoptError.isNotBlank()) Text(arch.adoptError, color = colors.danger, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
    Spacer(Modifier.height(10.dp))
    Row(modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!session?.adoptedThreadId.isNullOrBlank()) {
            OutlinedButton(onClick = { onJumpThread(session!!.adoptedThreadId) }, modifier = Modifier.weight(1f)) { Text("直达已接管对话", fontSize = 13.sp) }
        }
        Button(
            onClick = { actions.onAdopt(sid, selectedEngine, mode) },
            enabled = !adopting && sid.isNotBlank(),
            colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
            modifier = Modifier.weight(1f)
        ) { Text(when { adopting -> "接管中…"; mode == "handoff" -> "跨引擎接力认领"; else -> "原引擎续聊认领" }, fontSize = 13.sp) }
    }
}
