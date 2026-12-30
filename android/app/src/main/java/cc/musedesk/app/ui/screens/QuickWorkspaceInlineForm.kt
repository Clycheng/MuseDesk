package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

/**
 * One-step inline quick workspace creator (`US-03W1`): enter name -> create in 3s.
 * Reused in `WorkspacePickerSheet` and `TeamInviteSheet`.
 */
@Composable
fun QuickWorkspaceInlineForm(
    triggerLabel: String,
    creating: Boolean,
    errorText: String,
    settledRequestId: String,
    onCreate: (name: String) -> String?,
    modifier: Modifier = Modifier,
    onCreated: ((String) -> Unit)? = null
) {
    val colors = LocalMuseDeskColors.current
    var expanded by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var localError by remember { mutableStateOf("") }
    var pendingReqId by remember { mutableStateOf("") }

    LaunchedEffect(settledRequestId) {
        if (pendingReqId.isNotBlank() && settledRequestId == pendingReqId) {
            val doneReq = pendingReqId
            pendingReqId = ""
            name = ""
            localError = ""
            expanded = false
            onCreated?.invoke(doneReq)
        }
    }

    if (!expanded) {
        Row(
            modifier = modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(colors.accent.copy(alpha = 0.10f))
                .clickable {
                    localError = ""
                    expanded = true
                }
                .padding(horizontal = 14.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center
        ) {
            Text(
                text = triggerLabel,
                color = colors.accent,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
        return
    }

    val shownError = localError.ifBlank { if (pendingReqId.isNotBlank()) errorText else "" }
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.bgSurface)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(
            text = "新建专属空间（自动创建隔离目录）",
            color = colors.inkPrimary,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold
        )
        OutlinedTextField(
            value = name,
            onValueChange = {
                name = it
                localError = ""
            },
            singleLine = true,
            enabled = !creating,
            placeholder = { Text("输入空间名称，如 财务部 / 增长项目", fontSize = 13.sp) },
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = colors.accent,
                unfocusedBorderColor = colors.separator,
                focusedTextColor = colors.inkPrimary,
                unfocusedTextColor = colors.inkPrimary
            ),
            modifier = Modifier.fillMaxWidth()
        )
        if (shownError.isNotBlank()) {
            Text(text = shownError, color = colors.danger, fontSize = 12.sp)
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "取消",
                color = colors.inkSecondary,
                fontSize = 13.sp,
                modifier = Modifier
                    .clickable(enabled = !creating) {
                        expanded = false
                        localError = ""
                        pendingReqId = ""
                    }
                    .padding(horizontal = 12.dp, vertical = 8.dp)
            )
            Spacer(Modifier.width(8.dp))
            Button(
                onClick = {
                    val trimmed = name.trim()
                    if (trimmed.isEmpty()) {
                        localError = "请输入空间名称"
                        return@Button
                    }
                    localError = ""
                    val reqId = onCreate(trimmed)
                    if (!reqId.isNullOrBlank()) {
                        pendingReqId = reqId
                    }
                },
                enabled = !creating && name.trim().isNotEmpty(),
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent),
                modifier = Modifier.height(36.dp)
            ) {
                if (creating && pendingReqId.isNotBlank()) {
                    CircularProgressIndicator(
                        color = Color.White,
                        strokeWidth = 2.dp,
                        modifier = Modifier.size(16.dp)
                    )
                } else {
                    Text("立即创建", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
