package cc.musedesk.app.ui.screens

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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ARCHIVE_ENGINE_FILTERS
import cc.musedesk.app.state.ArchiveSheetActions
import cc.musedesk.app.state.MuseDeskUiState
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
        if (shouldAutoOpenAdoptedThread(arch.adoptSuccessNonce, initialAdoptNonce, arch.lastAdoptedThreadId)) {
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
                            Text(
                                label, color = if (active) Color.White else colors.inkPrimary, fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                            )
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
