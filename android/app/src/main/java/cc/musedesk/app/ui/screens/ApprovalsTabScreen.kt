package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.ApprovalKind
import cc.musedesk.app.core.UiPolishHelpers
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.formatRelativeTime
import cc.musedesk.app.ui.components.parseHexColor
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

@Composable
fun ApprovalsTabScreen(
    state: MuseDeskUiState,
    onApprove: (ApprovalCardItem) -> Unit,
    onReject: (ApprovalCardItem) -> Unit,
    onOpenThread: (String) -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val haptic = LocalHapticFeedback.current

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgCanvas)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .background(colors.bgSurface)
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = UiPolishHelpers.formatApprovalsHeaderTitle(state.approvals.size),
                color = colors.inkPrimary,
                fontSize = 18.sp,
                fontWeight = FontWeight.SemiBold
            )
            Spacer(Modifier.weight(1f))
            if (state.isSharedMember) {
                Text("仅主机所有者可批准高危项", color = colors.inkSecondary, fontSize = 12.sp)
            }
        }
        HairlineDivider()

        if (state.approvals.isEmpty()) {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(
                        imageVector = Icons.Rounded.CheckCircle,
                        contentDescription = null,
                        tint = colors.success,
                        modifier = Modifier.size(44.dp)
                    )
                    Spacer(Modifier.height(12.dp))
                    Text(
                        text = UiPolishHelpers.APPROVALS_EMPTY_TEXT,
                        color = colors.inkSecondary,
                        fontSize = 14.sp
                    )
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(state.approvals, key = { it.id }) { card ->
                    ApprovalDecisionCard(
                        card = card,
                        actionsEnabled = !state.isSharedMember,
                        onApprove = {
                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                            onApprove(card)
                        },
                        onReject = {
                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                            onReject(card)
                        },
                        onOpenThread = {
                            if (card.threadId.isNotBlank()) onOpenThread(card.threadId)
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun ApprovalDecisionCard(
    card: ApprovalCardItem,
    actionsEnabled: Boolean,
    onApprove: () -> Unit,
    onReject: () -> Unit,
    onOpenThread: () -> Unit
) {
    val colors = LocalMuseDeskColors.current
    val kindLabel = when (card.kind) {
        ApprovalKind.PERMISSION -> "高危操作审批"
        ApprovalKind.DRAFT -> "团队草案确认"
        ApprovalKind.WORKFLOW_GATE -> "阶段拍板"
        ApprovalKind.RELAY_CHECKPOINT -> "接力检查点"
    }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = colors.bgSurface,
        tonalElevation = 0.dp
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(parseHexColor(card.workspaceColor, colors.accent))
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    text = "${card.workspaceName.ifBlank { "通用空间" }} · $kindLabel",
                    color = colors.inkSecondary,
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                if (card.createdAt > 0L) {
                    Text(
                        text = formatRelativeTime(card.createdAt),
                        color = colors.inkTertiary,
                        fontSize = 11.sp,
                        maxLines = 1,
                        modifier = Modifier.padding(start = 6.dp)
                    )
                }
                if (card.threadId.isNotBlank()) {
                    Text(
                        text = "进群沟通 →",
                        color = colors.accent,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier
                            .clickable(onClick = onOpenThread)
                            .padding(start = 8.dp, top = 2.dp, bottom = 2.dp)
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(
                text = card.title,
                color = colors.inkPrimary,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = card.summary,
                color = colors.inkSecondary,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis
            )
            Spacer(Modifier.height(14.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Button(
                    onClick = onReject,
                    enabled = actionsEnabled,
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.bgSecondaryFill,
                        contentColor = colors.inkPrimary
                    ),
                    elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                    modifier = Modifier
                        .weight(1f)
                        .height(44.dp)
                ) {
                    Text("拒绝", fontSize = 15.sp, fontWeight = FontWeight.Medium)
                }
                Button(
                    onClick = onApprove,
                    enabled = actionsEnabled,
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accent,
                        contentColor = Color.White
                    ),
                    elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                    modifier = Modifier
                        .weight(1f)
                        .height(44.dp)
                ) {
                    Text("批准执行", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
