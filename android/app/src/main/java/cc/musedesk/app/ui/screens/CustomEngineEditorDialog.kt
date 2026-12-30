package cc.musedesk.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ApiEngineDraft
import cc.musedesk.app.core.CustomEngineItem
import cc.musedesk.app.core.CustomEnginesUiState
import cc.musedesk.app.core.MOBILE_API_ENGINE_PRESETS
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
fun CustomEngineEditorDialog(
    state: CustomEnginesUiState,
    editing: CustomEngineItem?,
    isOnline: Boolean,
    onTestDraft: (ApiEngineDraft) -> Unit,
    onSave: (ApiEngineDraft) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val isEdit = editing != null
    var displayName by remember(editing?.id) { mutableStateOf(editing?.displayName ?: MOBILE_API_ENGINE_PRESETS[0].label) }
    var slug by remember(editing?.id) { mutableStateOf(editing?.id ?: MOBILE_API_ENGINE_PRESETS[0].id) }
    var kind by remember(editing?.id) { mutableStateOf(editing?.kind ?: MOBILE_API_ENGINE_PRESETS[0].kind) }
    var provider by remember(editing?.id) { mutableStateOf(editing?.provider ?: MOBILE_API_ENGINE_PRESETS[0].provider) }
    var baseUrl by remember(editing?.id) { mutableStateOf(editing?.baseUrl ?: MOBILE_API_ENGINE_PRESETS[0].baseUrl) }
    var model by remember(editing?.id) { mutableStateOf(editing?.model ?: MOBILE_API_ENGINE_PRESETS[0].model) }
    var contextWindow by remember(editing?.id) { mutableStateOf(editing?.contextWindow ?: MOBILE_API_ENGINE_PRESETS[0].contextWindow) }
    var apiKey by remember(editing?.id) { mutableStateOf("") }
    var showKey by remember { mutableStateOf(false) }
    var clearApiKey by remember(editing?.id) { mutableStateOf(false) }
    var enabled by remember(editing?.id) { mutableStateOf(editing?.enabled ?: true) }
    var enableTools by remember(editing?.id) { mutableStateOf(editing?.enableTools ?: true) }

    LaunchedEffect(state.secretClearNonce) { apiKey = "" }
    DisposableEffect(Unit) { onDispose { apiKey = "" } }

    fun currentDraft(): ApiEngineDraft = ApiEngineDraft(
        editingId = editing?.id.orEmpty(),
        displayName = displayName,
        slug = slug,
        kind = kind,
        provider = provider,
        baseUrl = baseUrl,
        model = model,
        apiKey = apiKey,
        clearApiKey = clearApiKey,
        hasSavedKey = editing?.hasApiKey == true,
        enabled = enabled,
        enableTools = enableTools,
        contextWindow = contextWindow
    )

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (isEdit) "编辑自定义引擎（${editing?.id}）" else "新增自定义 API 引擎", fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth().heightIn(max = 430.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (!isEdit) {
                    Text("快捷预设", color = colors.inkSecondary, fontSize = 11.sp)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(MOBILE_API_ENGINE_PRESETS, key = { it.id }) { p ->
                            val active = provider == p.provider && baseUrl == p.baseUrl
                            Surface(
                                shape = RoundedCornerShape(14.dp),
                                color = if (active) colors.accent else colors.bgCanvas,
                                modifier = Modifier.clip(RoundedCornerShape(14.dp)).clickable {
                                    displayName = p.label; slug = p.id; kind = p.kind; provider = p.provider
                                    baseUrl = p.baseUrl; model = p.model; contextWindow = p.contextWindow
                                }
                            ) {
                                Text(p.label, color = if (active) Color.White else colors.inkPrimary, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp))
                            }
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("api_openai" to "OpenAI 兼容", "api_anthropic" to "Anthropic 兼容").forEach { (k, lbl) ->
                        val active = kind == k
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = if (active) colors.accent else colors.bgCanvas,
                            modifier = Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).clickable { kind = k }
                        ) {
                            Text(lbl, color = if (active) Color.White else colors.inkPrimary, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp))
                        }
                    }
                }
                OutlinedTextField(value = displayName, onValueChange = { displayName = it }, label = { Text("显示名称", fontSize = 12.sp) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = slug, onValueChange = { if (!isEdit) slug = it }, enabled = !isEdit, label = { Text(if (isEdit) "引擎 ID（只读）" else "引擎 ID（可选）", fontSize = 12.sp) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = baseUrl, onValueChange = { baseUrl = it }, label = { Text("Base URL", fontSize = 12.sp) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = model, onValueChange = { model = it }, label = { Text("默认模型", fontSize = 12.sp) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(
                    value = apiKey,
                    onValueChange = { apiKey = it; if (it.isNotBlank()) clearApiKey = false },
                    label = { Text("API Key 或 \$ENV_VAR", fontSize = 12.sp) },
                    placeholder = {
                        val hint = if (isEdit && editing?.hasApiKey == true) "已保存（${editing.apiKeyPreview.ifBlank { "****" }}），留空保留" else "输入 API Key 或 \$DEEPSEEK_API_KEY"
                        Text(hint, fontSize = 11.sp)
                    },
                    singleLine = true,
                    visualTransformation = if (showKey) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = {
                        TextButton(onClick = { showKey = !showKey }, contentPadding = PaddingValues(horizontal = 4.dp)) {
                            Text(if (showKey) "隐藏" else "显示", fontSize = 11.sp)
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                )
                if (isEdit && editing?.hasApiKey == true) {
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("清空已存 Key", color = colors.inkSecondary, fontSize = 12.sp, modifier = Modifier.weight(1f))
                        Switch(checked = clearApiKey, onCheckedChange = { clearApiKey = it; if (it) apiKey = "" })
                    }
                }
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("启用引擎", color = colors.inkPrimary, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    Switch(checked = enabled, onCheckedChange = { enabled = it }, colors = SwitchDefaults.colors(checkedTrackColor = colors.success))
                }
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("允许本机工作区工具调用", color = colors.inkPrimary, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    Switch(checked = enableTools, onCheckedChange = { enableTools = it }, colors = SwitchDefaults.colors(checkedTrackColor = colors.success))
                }
                state.formTestResult?.let { res ->
                    val msg = if (res.ok) "✓ 连通测试成功（${res.latencyMs}ms）" else "✗ ${res.error.ifBlank { "连通测试失败" }}"
                    Text(msg, color = if (res.ok) colors.success else colors.danger, fontSize = 11.sp)
                }
                if (state.error.isNotBlank()) Text(state.error, color = colors.danger, fontSize = 11.sp)
            }
        },
        confirmButton = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = { onTestDraft(currentDraft()) }, enabled = isOnline && !state.isBusy, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                    Text(if (state.testingId.isNotEmpty()) "测试中…" else "测试连通", fontSize = 12.sp)
                }
                Spacer(Modifier.width(6.dp))
                Button(
                    onClick = { onSave(currentDraft()) },
                    enabled = isOnline && !state.isBusy,
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = Color.White)
                ) { Text(if (state.saving) "保存中…" else "保存", fontSize = 12.sp) }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}
