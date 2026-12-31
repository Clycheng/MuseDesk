package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.HostDiagnosticsSheetActions
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.InsetGroupedCard
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HostDiagnosticsSheet(
    state: MuseDeskUiState,
    actions: HostDiagnosticsSheetActions,
    onShowToast: (String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isNonOwner) return
    val colors = LocalMuseDeskColors.current
    val clipboard = LocalClipboardManager.current
    val diag = state.diagnosticsState
    val report = diag.report
    val isOnline = state.wsState == WsConnState.CONNECTED

    LaunchedEffect(state.activeHostId, state.wsState) {
        if (isOnline && !diag.loading) actions.onRunDiagnostics()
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
                    Text("宿主机诊断与健康体检", color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text(state.activeHost?.name?.ifBlank { "当前宿主机" } ?: "当前宿主机", color = colors.inkSecondary, fontSize = 12.sp)
                }
                OutlinedButton(
                    onClick = { actions.onRunDiagnostics() },
                    enabled = isOnline && !diag.loading,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                ) {
                    if (diag.loading) CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp) else Text("重新体检", fontSize = 12.sp)
                }
                Spacer(Modifier.width(6.dp))
                OutlinedButton(
                    onClick = {
                        report?.rawReportJson?.takeIf { it.isNotBlank() }?.let { raw ->
                            clipboard.setText(AnnotatedString(raw)); onShowToast("已复制脱敏诊断报告 JSON")
                        }
                    },
                    enabled = report != null && report.rawReportJson.isNotBlank(),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                ) { Text("复制报告", fontSize = 12.sp) }
            }

            if (diag.error.isNotBlank()) {
                Text(
                    diag.error,
                    color = colors.danger,
                    fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.10f)).padding(10.dp)
                )
            }

            if (report == null) {
                InsetGroupedCard {
                    Box(Modifier.fillMaxWidth().padding(28.dp), contentAlignment = Alignment.Center) {
                        val hint = when {
                            diag.loading -> "正在采集宿主机脱敏体检快照…"
                            !isOnline -> "主机未连接，重连后可一键执行健康体检"
                            else -> "点击右上角「重新体检」获取宿主机健康快照"
                        }
                        Text(hint, color = colors.inkSecondary, fontSize = 13.sp)
                    }
                }
            } else {
                DiagnosticsOverviewCard(report)
                DiagnosticsRuntimeCard(report)
                DiagnosticsEnginesCard(report.engines)
                DiagnosticsErrorsCard(report.recentErrors)
            }
        }
    }
}
