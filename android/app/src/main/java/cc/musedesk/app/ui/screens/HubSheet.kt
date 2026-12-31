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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.OFFICIAL_HUB_RECIPES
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

    val wsOptions = remember(state.workspaces) { buildHubWorkspaceOptions(state.workspaces) }
    val targetWsName = wsOptions.firstOrNull { it.first == targetWsId }?.second ?: state.workspaceName(targetWsId)
    val canImport = canTriggerHubImport(state.wsState, state.hubImporting)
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
                            enabled = canImport,
                            onHire = { onImportBundle(buildHubRecipeBundleJson(recipe, targetWsId), targetWsId) }
                        )
                    }
                }
            } else {
                HubShareImportTab(
                    shareInput = shareInput,
                    onShareInputChange = { shareInput = it },
                    parsedShare = parsedShare,
                    targetWsId = targetWsId,
                    targetWsName = targetWsName,
                    importing = state.hubImporting,
                    canImport = canImport,
                    onImportBundle = onImportBundle,
                    modifier = Modifier.weight(1f)
                )
            }
        }
    }
}
