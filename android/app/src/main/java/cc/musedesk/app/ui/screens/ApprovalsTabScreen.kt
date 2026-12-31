package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.ApprovalCardItem
import cc.musedesk.app.core.UiPolishHelpers
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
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
    val actionsEnabled = canDecideApproval(state.isSharedMember)

    Column(modifier = Modifier.fillMaxSize().background(colors.bgCanvas)) {
        Row(
            modifier = Modifier.fillMaxWidth().height(52.dp).background(colors.bgSurface).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = UiPolishHelpers.formatApprovalsHeaderTitle(state.approvals.size),
                color = colors.inkPrimary, fontSize = 18.sp, fontWeight = FontWeight.SemiBold
            )
            Spacer(Modifier.weight(1f))
            if (state.isSharedMember) {
                Text("仅主机所有者可批准高危项", color = colors.inkSecondary, fontSize = 12.sp)
            }
        }
        HairlineDivider()

        if (state.approvals.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(imageVector = Icons.Rounded.CheckCircle, contentDescription = null, tint = colors.success, modifier = Modifier.size(44.dp))
                    Spacer(Modifier.height(12.dp))
                    Text(text = UiPolishHelpers.APPROVALS_EMPTY_TEXT, color = colors.inkSecondary, fontSize = 14.sp)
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
                        actionsEnabled = actionsEnabled,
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
