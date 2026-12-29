package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.HubShareParseResult
import cc.musedesk.app.core.HubSquadRecipe
import cc.musedesk.app.core.OFFICIAL_HUB_RECIPES
import cc.musedesk.app.core.ProtocolParser
import cc.musedesk.app.core.WsConnState
import cc.musedesk.app.core.buildHubRecipeBundleJson
import cc.musedesk.app.core.parseHubShareCode
import cc.musedesk.app.core.resolveImportWorkspaceId
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors
import org.json.JSONObject

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HubSheet(
    state: MuseDeskUiState,
    onImportBundle: (JSONObject, String) -> Unit,
    onDismiss: () -> Unit
) {
    if (state.isSharedMember) return
    val colors = LocalMuseDeskColors.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var tabIndex by remember { mutableIntStateOf(0) }
    var targetWsId by remember(state.selectedWorkspaceId) { mutableStateOf(resolveImportWorkspaceId(state.selectedWorkspaceId)) }
    var showWsMenu by remember { mutableStateOf(false) }
    var shareInput by remember { mutableStateOf("") }

    val wsOptions = remember(state.workspaces) {
        buildList {
            add(ProtocolParser.GENERAL_WORKSPACE_ID to "通用空间")
            state.workspaces.filter { it.id != ProtocolParser.GENERAL_WORKSPACE_ID }.forEach { add(it.id to it.name) }
        }
    }
    val targetWsName = wsOptions.firstOrNull { it.first == targetWsId }?.second ?: state.workspaceName(targetWsId)
    val isConnected = state.wsState == WsConnState.CONNECTED
    val parsedShare = remember(shareInput) { if (shareInput.isBlank()) null else parseHubShareCode(shareInput) }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(0.88f).padding(horizontal = 16.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.AutoAwesome, contentDescription = null, tint = colors.accent, modifier = Modifier.size(19.dp))
                Spacer(Modifier.width(7.dp))
                Text("Hub 广场", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.weight(1f))
                Box {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(colors.accent.copy(alpha = 0.12f))
                            .clickable { showWsMenu = true }
                            .padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("导入至：$targetWsName", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Icon(Icons.Rounded.KeyboardArrowDown, contentDescription = "切换导入空间", tint = colors.accent, modifier = Modifier.size(16.dp))
                    }
                    DropdownMenu(expanded = showWsMenu, onDismissRequest = { showWsMenu = false }) {
                        wsOptions.forEach { (id, name) ->
                            DropdownMenuItem(
                                text = { Text(name) },
                                trailingIcon = { if (id == targetWsId) Icon(Icons.Rounded.Check, contentDescription = null, tint = colors.accent) },
                                onClick = { targetWsId = id; showWsMenu = false }
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
            Row(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgSecondaryFill).padding(3.dp)) {
                HubSegmentTab("精选配方 (${OFFICIAL_HUB_RECIPES.size})", tabIndex == 0, Modifier.weight(1f)) { tabIndex = 0 }
                HubSegmentTab("分享码导入", tabIndex == 1, Modifier.weight(1f)) { tabIndex = 1 }
            }
            if (state.hubImportFeedback.isNotBlank()) {
                Spacer(Modifier.height(8.dp))
                Text(
                    text = state.hubImportFeedback,
                    color = if (state.hubImportFeedback.startsWith("已导入")) colors.success else colors.accent,
                    fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(colors.bgCanvas).padding(horizontal = 10.dp, vertical = 6.dp)
                )
            }
            Spacer(Modifier.height(10.dp))

            if (tabIndex == 0) {
                LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(bottom = 28.dp)) {
                    items(OFFICIAL_HUB_RECIPES, key = { it.recipeId }) { recipe ->
                        HubRecipeCard(
                            recipe = recipe,
                            importing = state.hubImporting,
                            enabled = isConnected && !state.hubImporting,
                            onHire = { onImportBundle(buildHubRecipeBundleJson(recipe, targetWsId), targetWsId) }
                        )
                    }
                }
            } else {
                Column(modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 28.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = shareInput,
                        onValueChange = { shareInput = it },
                        placeholder = { Text("粘贴 MUSEDESK-HUB-V1:... 分享码", fontSize = 13.sp) },
                        minLines = 3, maxLines = 5,
                        shape = RoundedCornerShape(12.dp),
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
                            Column(
                                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.bgCanvas).padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Text(p.bundleName, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                                if (p.description.isNotBlank()) Text(p.description, color = colors.inkSecondary, fontSize = 12.sp, lineHeight = 17.sp)
                                Text("包含 ${p.agentCount} 位 AI 员工 · ${p.groupCount} 个协作群", color = colors.accent, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                                if (p.stepTitles.isNotEmpty()) {
                                    Text("流程：${p.stepTitles.joinToString(" → ")}", color = colors.inkSecondary, fontSize = 12.sp, lineHeight = 17.sp)
                                }
                                if (p.downgradedCount > 0) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(colors.warn.copy(alpha = 0.14f)).padding(8.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Icon(Icons.Rounded.WarningAmber, contentDescription = null, tint = colors.warn, modifier = Modifier.size(16.dp))
                                        Spacer(Modifier.width(6.dp))
                                        Text("安全降级：${p.downgradedCount} 位高权限成员已自动降级为手动审批（ask）", color = colors.warn, fontSize = 12.sp)
                                    }
                                }
                                Spacer(Modifier.height(4.dp))
                                Button(
                                    onClick = { onImportBundle(p.sanitizedBundleJson, targetWsId) },
                                    enabled = isConnected && !state.hubImporting,
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White),
                                    modifier = Modifier.fillMaxWidth().height(42.dp)
                                ) {
                                    Text(if (state.hubImporting) "导入中…" else "确认导入至「$targetWsName」", fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HubSegmentTab(label: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Box(
        modifier = modifier.height(32.dp).clip(RoundedCornerShape(8.dp)).background(if (selected) colors.bgSurface else Color.Transparent).clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Text(label, color = if (selected) colors.inkPrimary else colors.inkSecondary, fontSize = 13.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
    }
}

@Composable
private fun HubRecipeCard(recipe: HubSquadRecipe, importing: Boolean, enabled: Boolean, onHire: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.bgCanvas).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text(recipe.name, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(8.dp))
            Text(
                text = recipe.badge, color = colors.accent, fontSize = 11.sp, fontWeight = FontWeight.Medium,
                modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(colors.accent.copy(alpha = 0.12f)).padding(horizontal = 7.dp, vertical = 2.dp)
            )
        }
        Text(recipe.desc, color = colors.inkSecondary, fontSize = 12.sp, lineHeight = 17.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(
            text = recipe.steps.mapIndexed { idx, s -> "${idx + 1}. ${s.title}" }.joinToString(" → "),
            color = colors.inkPrimary.copy(alpha = 0.82f), fontSize = 11.sp, lineHeight = 16.sp, maxLines = 2, overflow = TextOverflow.Ellipsis
        )
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text("${recipe.members.size} 位 AI 成员 · 默认手动审批", color = colors.inkTertiary, fontSize = 11.sp)
            Button(
                onClick = onHire, enabled = enabled, shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White, disabledContainerColor = colors.bgSecondaryFill, disabledContentColor = colors.inkSecondary),
                modifier = Modifier.height(34.dp)
            ) {
                Text(if (importing) "导入中…" else "一键雇佣", fontSize = 13.sp, fontWeight = FontWeight.Medium)
            }
        }
    }
}
