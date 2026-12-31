package cc.musedesk.app.ui.screens

import androidx.compose.runtime.Composable
import cc.musedesk.app.core.AccountPoolSheetActions
import cc.musedesk.app.state.MediaAndStepsActions
import cc.musedesk.app.state.MuseDeskUiState

/**
 * Centralized Owner-only operational ModalBottomSheet host extracted from `ProfileTabScreen`.
 * Layer-1 guard: strictly zero-rendered when `state.isNonOwner == true`.
 */
@Composable
fun ProfileOwnerSheets(
    state: MuseDeskUiState,
    accountPoolActions: AccountPoolSheetActions,
    mediaActions: MediaAndStepsActions?,
    showMaintenanceSheet: Boolean,
    onDismissMaintenance: () -> Unit,
    onRequestMaintenanceStatus: () -> Unit,
    onRunMaintenanceDryRun: () -> Unit,
    onRunMaintenanceClean: () -> Unit,
    onToggleMaintenanceAuto: (Boolean) -> Unit,
    showNodeUpgradeSheet: Boolean,
    onDismissNodeUpgrade: () -> Unit,
    onTriggerNodeUpgrade: () -> Unit,
    onResetNodeUpgrade: () -> Unit,
    showAccountPoolSheet: Boolean,
    onDismissAccountPool: () -> Unit,
    showSkillsSheet: Boolean,
    onDismissSkills: () -> Unit,
    showDiagnosticsSheet: Boolean,
    onDismissDiagnostics: () -> Unit,
    showSyncVaultSheet: Boolean,
    onDismissSyncVault: () -> Unit,
    showCustomEnginesSheet: Boolean,
    onDismissCustomEngines: () -> Unit,
    onShowToast: (String) -> Unit
) {
    if (state.isNonOwner) return
    if (showMaintenanceSheet) {
        HostMaintenanceSheet(
            state = state, onDismiss = onDismissMaintenance, onRefreshStatus = onRequestMaintenanceStatus,
            onRunDryRun = onRunMaintenanceDryRun, onRunClean = onRunMaintenanceClean,
            onToggleAuto = onToggleMaintenanceAuto, onShowToast = onShowToast
        )
    }
    if (showNodeUpgradeSheet) {
        NodeUpgradeSheet(
            state = state, onDismiss = onDismissNodeUpgrade,
            onTriggerUpgrade = onTriggerNodeUpgrade, onResetUpgrade = onResetNodeUpgrade, onShowToast = onShowToast
        )
    }
    if (showAccountPoolSheet) {
        AccountPoolSheet(state = state, actions = accountPoolActions, onShowToast = onShowToast, onDismiss = onDismissAccountPool)
    }
    if (showSkillsSheet) {
        SkillsLibrarySheet(state = state, actions = accountPoolActions.skillsActions, onDismiss = onDismissSkills)
    }
    if (showDiagnosticsSheet) {
        HostDiagnosticsSheet(state = state, actions = accountPoolActions.diagnosticsActions, onShowToast = onShowToast, onDismiss = onDismissDiagnostics)
    }
    if (showSyncVaultSheet) {
        SyncVaultSheet(state = state, actions = accountPoolActions.syncVaultActions, onDismiss = onDismissSyncVault)
    }
    if (showCustomEnginesSheet) {
        CustomEnginesSheet(state = state, actions = accountPoolActions.customEnginesActions, onDismiss = onDismissCustomEngines)
    }
    mediaActions?.tasks?.takeIf { state.teamCreateState.tasks.sheetOpen }?.let {
        WorkspaceTaskBoardSheet(state = state, actions = it, onDismiss = { it.closeBoard() })
    }
    mediaActions?.drafts?.takeIf { state.teamCreateState.drafts.sheetOpen }?.let {
        DraftPlanCenterSheet(state = state, actions = it, onDismiss = { it.closeCenter() })
    }
    mediaActions?.evals?.takeIf { state.teamCreateState.evals.sheetOpen }?.let {
        EvalCenterSheet(state = state, actions = it, onDismiss = { it.closeCenter() })
    }
    mediaActions?.orgGov?.takeIf { state.teamCreateState.orgGov.sheetOpen }?.let {
        OrgGovernanceSheet(state = state, actions = it, onDismiss = { it.closeCenter() })
    }
}
