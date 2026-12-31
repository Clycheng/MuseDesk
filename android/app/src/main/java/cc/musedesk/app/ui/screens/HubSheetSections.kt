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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.HubRecipeStep
import cc.musedesk.app.core.HubShareParseResult
import cc.musedesk.app.core.HubSquadRecipe
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WorkspaceSummary
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import org.json.JSONObject

internal fun buildHubWorkspaceOptions(workspaces: List<WorkspaceSummary>): List<Pair<String, String>> = buildList {
    val seen = hashSetOf(ProtocolParser.GENERAL_WORKSPACE_ID)
    add(ProtocolParser.GENERAL_WORKSPACE_ID to "通用空间")
    workspaces.forEach { ws -> if (ws.id.isNotBlank() && seen.add(ws.id)) add(ws.id to ws.name) }
}

internal fun canTriggerHubImport(wsState: WsConnState, importing: Boolean): Boolean =
    wsState == WsConnState.CONNECTED && !importing

internal fun formatHubRecipeStepsSummary(steps: List<HubRecipeStep>): String =
    steps.mapIndexed { idx, s -> "${idx + 1}. ${s.title}" }.joinToString(" → ")

internal fun formatHubDowngradeNotice(downgradedCount: Int): String =
    if (downgradedCount > 0) "安全降级：${downgradedCount} 位高权限成员已自动降级为手动审批（ask）" else ""

@Composable
internal fun HubShareImportTab(
    shareInput: String, onShareInputChange: (String) -> Unit, parsedShare: HubShareParseResult?,
    targetWsId: String, targetWsName: String, importing: Boolean, canImport: Boolean,
    onImportBundle: (JSONObject, String) -> Unit, modifier: Modifier = Modifier
) {
    val colors = LocalMuseDeskColors.current
    Column(modifier = modifier.verticalScroll(rememberScrollState()).padding(bottom = 28.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedTextField(
            value = shareInput, onValueChange = onShareInputChange,
            placeholder = { Text("粘贴 MUSEDESK-HUB-V1:... 分享码", fontSize = 13.sp) },
            minLines = 3, maxLines = 5, shape = RoundedCornerShape(12.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = colors.bgCanvas, unfocusedContainerColor = colors.bgCanvas,
                focusedBorderColor = colors.accent, unfocusedBorderColor = Color.Transparent
            ),
            modifier = Modifier.fillMaxWidth()
        )
        when (parsedShare) {
            null -> Text("粘贴电脑端导出的 MUSEDESK-HUB-V1 分享码后，将自动校验完整性与权限安全。", color = colors.inkSecondary, fontSize = 12.sp)
            is HubShareParseResult.Err -> Text(
                text = parsedShare.error, color = colors.danger, fontSize = 13.sp,
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.1f)).padding(12.dp)
            )
            is HubShareParseResult.Ok -> {
                val p = parsedShare.preview
                val downgradeMsg = formatHubDowngradeNotice(p.downgradedCount)
                Column(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas).padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(p.bundleName, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    if (p.description.isNotBlank()) Text(p.description, color = colors.inkSecondary, fontSize = 12.sp, lineHeight = 17.sp)
                    Text("包含 ${p.agentCount} 位 AI 员工 · ${p.groupCount} 个协作群", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                    if (p.stepTitles.isNotEmpty()) Text("流程：${p.stepTitles.joinToString(" → ")}", color = colors.inkSecondary, fontSize = 12.sp, lineHeight = 17.sp)
                    if (downgradeMsg.isNotEmpty()) {
                        Row(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(colors.warn.copy(alpha = 0.14f)).padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.WarningAmber, contentDescription = null, tint = colors.warn, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text(downgradeMsg, color = colors.warn, fontSize = 12.sp)
                        }
                    }
                    Spacer(Modifier.height(4.dp))
                    Button(
                        onClick = { onImportBundle(p.sanitizedBundleJson, targetWsId) }, enabled = canImport, shape = RoundedCornerShape(10.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White),
                        modifier = Modifier.fillMaxWidth().height(42.dp)
                    ) { Text(if (importing) "导入中…" else "确认导入至「$targetWsName」", fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
                }
            }
        }
    }
}

@Composable
internal fun HubSegmentTab(label: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Box(
        modifier = modifier.height(32.dp).clip(RoundedCornerShape(8.dp)).background(if (selected) colors.bgSurface else Color.Transparent).clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) { Text(label, color = if (selected) colors.inkPrimary else colors.inkSecondary, fontSize = 13.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal) }
}

@Composable
internal fun HubRecipeCard(recipe: HubSquadRecipe, importing: Boolean, enabled: Boolean, onHire: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Column(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.bgCanvas).padding(14.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text(recipe.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(8.dp))
            Text(recipe.badge, color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.Medium,
                modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 7.dp, vertical = 2.dp))
        }
        Text(recipe.desc, color = colors.inkSecondary, fontSize = 12.sp, lineHeight = 17.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(formatHubRecipeStepsSummary(recipe.steps), color = colors.inkPrimary.copy(alpha = 0.82f), fontSize = 11.sp, lineHeight = 16.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text("${recipe.members.size} 位 AI 成员 · 默认手动审批", color = colors.inkTertiary, fontSize = 11.sp)
            Button(
                onClick = onHire, enabled = enabled, shape = RoundedCornerShape(10.dp), contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White, disabledContainerColor = colors.bgSecondaryFill, disabledContentColor = colors.inkSecondary),
                modifier = Modifier.height(34.dp)
            ) { Text(if (importing) "导入中…" else "一键雇佣", fontSize = 13.sp, fontWeight = FontWeight.Medium) }
        }
    }
}
