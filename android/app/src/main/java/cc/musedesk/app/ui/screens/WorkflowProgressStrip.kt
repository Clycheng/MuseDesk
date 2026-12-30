package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import cc.musedesk.app.core.WorkflowOverview
import cc.musedesk.app.core.WorkflowStepSummary
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.SheetHandleBar
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkflowProgressStrip(
    workflow: WorkflowOverview,
    agentNames: Map<String, String>,
    threadId: String = "",
    isSharedMember: Boolean = false,
    isConnected: Boolean = true
) {
    if (workflow.steps.isEmpty()) return
    val colors = LocalMuseDeskColors.current
    var showDetailSheet by remember { mutableStateOf(false) }

    val currentIdx = workflow.currentStepIndex.coerceIn(0, workflow.steps.lastIndex)
    val currentStep = workflow.steps[currentIdx]
    val (statusLabel, dotColor) = workflowStatusMeta(workflow.status, colors.accent, colors.warn, colors.danger, colors.success, colors.inkTertiary)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.bgSurface)
            .clickable { showDetailSheet = true }
            .padding(horizontal = 14.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(dotColor))
        Spacer(Modifier.width(8.dp))
        Text(
            text = "第 ${currentIdx + 1}/${workflow.steps.size} 步 · ${currentStep.title}",
            color = colors.inkPrimary, fontSize = 12.sp, fontWeight = FontWeight.Medium,
            maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)
        )
        Spacer(Modifier.width(6.dp))
        Text(
            text = statusLabel, color = dotColor, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(dotColor.copy(alpha = 0.14f)).padding(horizontal = 6.dp, vertical = 2.dp)
        )
        Icon(Icons.Rounded.ChevronRight, contentDescription = "查看工作流详情", tint = colors.inkTertiary, modifier = Modifier.size(16.dp))
    }
    HairlineDivider()

    if (showDetailSheet) {
        ModalBottomSheet(onDismissRequest = { showDetailSheet = false }, containerColor = colors.bgElevated, dragHandle = { SheetHandleBar() }) {
            Column(
                modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp).padding(bottom = 30.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("群工作流进度", color = colors.inkPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                    Text(
                        text = if (workflow.gateMode == "auto") "自动推进" else "节点拍板模式",
                        color = colors.inkSecondary, fontSize = 12.sp
                    )
                }
                if (workflow.goal.isNotBlank()) {
                    Text(
                        text = "目标：${workflow.goal}", color = colors.inkPrimary, fontSize = 13.sp, lineHeight = 19.sp,
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).padding(12.dp)
                    )
                }
                if (workflow.blockedReason.isNotBlank()) {
                    Text(
                        text = "阻塞原因：${workflow.blockedReason}", color = colors.danger, fontSize = 13.sp, lineHeight = 19.sp,
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.danger.copy(alpha = 0.12f)).padding(12.dp)
                    )
                }
                if (threadId.isNotBlank() && !isSharedMember) {
                    WorkflowGateActionPanel(
                        threadId = threadId,
                        workflow = workflow,
                        isSharedMember = isSharedMember,
                        isConnected = isConnected
                    )
                }
                workflow.steps.forEachIndexed { idx, step ->
                    WorkflowStepDetailRow(
                        index = idx,
                        step = step,
                        isCurrent = idx == currentIdx,
                        maxBounces = workflow.maxBounces,
                        agentName = agentNames[step.agentId].orEmpty().ifBlank { step.agentId.ifBlank { "待指派" } }
                    )
                }
            }
        }
    }
}

@Composable
private fun WorkflowStepDetailRow(
    index: Int,
    step: WorkflowStepSummary,
    isCurrent: Boolean,
    maxBounces: Int,
    agentName: String
) {
    val colors = LocalMuseDeskColors.current
    val (label, color) = workflowStatusMeta(step.status, colors.accent, colors.warn, colors.danger, colors.success, colors.inkTertiary)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(if (isCurrent) colors.accent.copy(alpha = 0.08f) else colors.bgCanvas)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier.size(22.dp).clip(CircleShape).background(color.copy(alpha = 0.18f)),
                contentAlignment = Alignment.Center
            ) {
                Text("${index + 1}", color = color, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            }
            Spacer(Modifier.width(8.dp))
            Text(step.title, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(6.dp))
            Text(label, color = color, fontSize = 11.sp, fontWeight = FontWeight.Medium)
        }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("负责：$agentName", color = colors.inkSecondary, fontSize = 12.sp)
            if (step.isReviewStep) Text("· 审校节点", color = colors.accent, fontSize = 12.sp)
            if (step.bounceCount > 0) Text("· 打回 ${step.bounceCount}/$maxBounces 次", color = colors.warn, fontSize = 12.sp)
        }
        if (step.lastRejectReason.isNotBlank()) {
            Spacer(Modifier.height(2.dp))
            Text("上次打回：${step.lastRejectReason}", color = colors.warn, fontSize = 12.sp, lineHeight = 17.sp)
        }
    }
}

private fun workflowStatusMeta(status: String, accent: Color, warn: Color, danger: Color, success: Color, idle: Color): Pair<String, Color> =
    when (status.lowercase()) {
        "running" -> "进行中" to accent
        "waiting_approval" -> "待拍板" to warn
        "blocked" -> "已阻塞" to danger
        "done", "completed" -> "已完成" to success
        "cancelled" -> "已取消" to idle
        else -> "待执行" to idle
    }
