package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import cc.musedesk.app.core.ACCOUNT_POOL_ENGINES
import cc.musedesk.app.core.AccountPoolItem
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
internal fun LatestLoginCmdBanner(
    accountName: String,
    loginCmd: String,
    onCopy: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
            .background(colors.accent.copy(alpha = 0.12f)).padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = if (accountName.isNotBlank()) "新槽位「$accountName」登录命令" else "宿主机终端登录命令",
                color = colors.accent,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f)
            )
            IconButton(onClick = onDismiss, modifier = Modifier.size(24.dp)) {
                Icon(Icons.Rounded.Close, contentDescription = "关闭登录命令提示", tint = colors.inkSecondary, modifier = Modifier.size(16.dp))
            }
        }
        Text(
            text = loginCmd,
            color = colors.inkPrimary,
            fontSize = 11.sp,
            fontFamily = FontFamily.Monospace,
            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp))
                .background(colors.bgCanvas).padding(8.dp)
        )
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Button(
                onClick = onCopy,
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
            ) {
                Icon(Icons.Rounded.ContentCopy, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(4.dp))
                Text("复制登录命令", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
internal fun AddAccountSlotDialog(
    initialEngine: String,
    mutating: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (engine: String, name: String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    var engine by remember(initialEngine) { mutableStateOf(initialEngine.ifBlank { "codex" }) }
    var name by remember { mutableStateOf("") }
    val trimmed = name.trim()

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        title = { Text("新增备号槽位", color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("选择引擎并命名槽位，创建后复制宿主机终端命令完成登录", color = colors.inkSecondary, fontSize = 12.sp)
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    ACCOUNT_POOL_ENGINES.forEach { (key, label) ->
                        val active = engine == key
                        Box(
                            modifier = Modifier.weight(1f).clip(RoundedCornerShape(8.dp))
                                .background(if (active) colors.accent else colors.bgSecondaryFill)
                                .clickable { engine = key }
                                .padding(vertical = 8.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                label,
                                color = if (active) Color.White else colors.inkPrimary,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = name,
                    onValueChange = { if (it.length <= 64) name = it },
                    singleLine = true,
                    label = { Text("槽位名称（如：公司备号 / 个人号）", fontSize = 12.sp) },
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { onSubmit(engine, trimmed) },
                enabled = !mutating && trimmed.isNotEmpty(),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
            ) {
                Text(if (mutating) "创建中…" else "创建槽位", color = Color.White, fontSize = 12.sp)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消", color = colors.inkSecondary, fontSize = 12.sp) }
        }
    )
}

@Composable
internal fun RenameAccountSlotDialog(
    item: AccountPoolItem,
    mutating: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (accountId: String, name: String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    var name by remember(item.id) { mutableStateOf(item.name) }
    val trimmed = name.trim()

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        title = { Text("重命名账号槽位", color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            OutlinedTextField(
                value = name,
                onValueChange = { if (it.length <= 64) name = it },
                singleLine = true,
                label = { Text("新槽位名称", fontSize = 12.sp) },
                modifier = Modifier.fillMaxWidth()
            )
        },
        confirmButton = {
            Button(
                onClick = { onSubmit(item.id, trimmed) },
                enabled = !mutating && trimmed.isNotEmpty() && trimmed != item.name,
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent)
            ) {
                Text(if (mutating) "保存中…" else "保存", color = Color.White, fontSize = 12.sp)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消", color = colors.inkSecondary, fontSize = 12.sp) }
        }
    )
}

@Composable
internal fun DeleteAccountSlotConfirmDialog(
    item: AccountPoolItem,
    mutating: Boolean,
    onDismiss: () -> Unit,
    onConfirm: (accountId: String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgElevated,
        title = { Text("删除账号槽位", color = colors.inkPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Text(
                "确认删除「${item.name}」吗？宿主机将清理该槽位配置并在下次会话切换到其他可用槽位。",
                color = colors.inkSecondary,
                fontSize = 13.sp
            )
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(item.id) },
                enabled = !mutating && !item.isDefault,
                colors = ButtonDefaults.buttonColors(containerColor = colors.danger)
            ) {
                Text(if (mutating) "删除中…" else "确认删除", color = Color.White, fontSize = 12.sp)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消", color = colors.inkSecondary, fontSize = 12.sp) }
        }
    )
}
