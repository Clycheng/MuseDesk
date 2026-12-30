import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { APPLE_SPRING } from '@/lib/constants';
import { GenesisTheaterStage } from '@/components/genesis/GenesisTheaterStage';
import { TalentCustomizeView } from '@/features/talent/TalentCustomizeView';
import { TalentHomeView } from '@/features/talent/TalentHomeView';
import { TalentImportView } from '@/features/talent/TalentImportView';
import { TalentPresetDetailView } from '@/features/talent/TalentPresetDetailView';
import { TalentRevealView } from '@/features/talent/TalentRevealView';
import { TalentPrereqBanner, TalentQuickOnboardingCard, TalentRecoveryBanner } from '@/features/talent/TalentStatusBanners';
import { isNonOwnerHost } from '@/features/team/teamApi';
import type { TalentStudioProps } from '@/features/talent/talentStudioTypes';
import { useTalentStudioState } from '@/features/talent/useTalentStudioState';

export type { TalentStudioProps };

export function TalentStudio(props: TalentStudioProps) {
  const {
    variant, open, onClose, host, agents, skills, uiMode = 'simple', defaultWorkspacePath,
    genesisSession, onOpenManualCreate, onOpenEngines, onOpenWizard, onCreateCurated,
    onCancelGenesis, onResumeGenesisView, onTriggerNodeUpgrade, canOnlineUpgrade = false,
  } = props;
  const st = useTalentStudioState(props);

  const prereqBanner = (
    <TalentPrereqBanner
      prereqReady={st.prereqReady}
      hostOnline={st.hostOnline}
      isNonOwner={isNonOwnerHost(host)}
      variant={variant}
      onClose={onClose}
      onOpenWizard={onOpenWizard}
      onOpenEngines={onOpenEngines}
    />
  );

  const innerContent = (
    <div
      data-testid="talent-studio"
      data-variant={variant}
      className={variant === 'embedded' ? 'mx-auto w-full max-w-[920px] px-4 py-6 sm:px-8 sm:py-9' : 'w-full overflow-x-hidden p-4 sm:p-7'}
    >
      {st.view === 'browse' && (
        <TalentHomeView
          variant={variant}
          prereqReady={st.prereqReady}
          prompt={st.prompt}
          restoredHint={st.restoredHint}
          files={st.files}
          fileError={st.fileError}
          category={st.category}
          visiblePresets={st.visiblePresets}
          hiredPresetIds={st.hiredPresetIds}
          prereqBanner={prereqBanner}
          recoveryBanner={
            <TalentRecoveryBanner
              genesisSession={genesisSession}
              onResume={(isReady) => { onResumeGenesisView?.(); st.setView(isReady ? 'genesis-review' : 'genesis-stage'); }}
            />
          }
          resolveSkillTitle={st.resolveSkillTitle}
          onChangePrompt={st.setPrompt}
          onAddFiles={(fl) => st.addIncomingFiles(fl, 'create')}
          onRemoveFile={(id) => { st.setFiles((p) => p.filter((x) => x.id !== id)); st.setFileError(''); }}
          onClearGenesisInput={() => { st.setPrompt(''); st.setFiles([]); st.setFileError(''); }}
          onStartCreateGenesis={() => void st.handleStartCreateGenesis()}
          onOpenImportCode={() => st.setView('import-code')}
          onChangeCategory={st.setCategory}
          onSelectPreset={(emp) => { st.setSelectedPreset(emp); st.setView('preset-detail'); }}
          onOpenManualCreate={() => { if (variant === 'modal') onClose(); onOpenManualCreate(); }}
          onCloseModal={st.handleModalCloseRequest}
        />
      )}
      {st.view === 'preset-detail' && st.selectedPreset && (
        <TalentPresetDetailView
          preset={st.selectedPreset}
          variant={variant}
          prereqReady={st.prereqReady}
          prereqBanner={prereqBanner}
          resolveSkillTitle={st.resolveSkillTitle}
          onBack={() => st.setView('browse')}
          onCloseModal={st.handleModalCloseRequest}
          onSpecialize={() => { st.setSpecializePrompt(''); st.setSpecializeFiles([]); st.setSpecializeFileError(''); st.setView('specialize-setup'); }}
          onHireDirect={st.handleHirePresetDirect}
        />
      )}
      {st.view === 'specialize-setup' && st.selectedPreset && (
        <TalentCustomizeView
          preset={st.selectedPreset}
          variant={variant}
          prereqReady={st.prereqReady}
          prompt={st.specializePrompt}
          files={st.specializeFiles}
          fileError={st.specializeFileError}
          onChangePrompt={st.setSpecializePrompt}
          onAddFiles={(fl) => st.addIncomingFiles(fl, 'specialize')}
          onRemoveFile={(id) => st.setSpecializeFiles((p) => p.filter((x) => x.id !== id))}
          onBack={() => st.setView('preset-detail')}
          onCloseModal={st.handleModalCloseRequest}
          onStartSpecialize={() => void st.handleStartSpecialize()}
        />
      )}
      {st.view === 'quick-onboarding' && <TalentQuickOnboardingCard info={st.quickHireInfo} />}
      {st.view === 'genesis-stage' && (
        <GenesisTheaterStage
          session={genesisSession}
          prompt={genesisSession?.mode === 'specialize' ? st.specializePrompt : st.prompt}
          pendingFiles={genesisSession?.mode === 'specialize' ? st.specializeFiles : st.files}
          selectedPreset={st.selectedPreset}
          host={host}
          uiMode={uiMode}
          variant={variant}
          convergingStep={st.convergingStep}
          elapsedSec={st.elapsedSec}
          reducedMotion={st.reducedMotion}
          cancelConfirmOpen={st.cancelConfirmOpen}
          canOnlineUpgrade={canOnlineUpgrade}
          dismissedInProgressGid={st.dismissedInProgressGid}
          onRequestCancel={() => st.setCancelConfirmOpen(true)}
          onDismissCancel={() => st.setCancelConfirmOpen(false)}
          onConfirmCancel={st.handleConfirmCancelStage}
          onMinimize={st.handleMinimizeStage}
          onRetry={() => void st.handleRetryGenesis()}
          onBackToBrowse={st.handleBackFromStage}
          onOpenEngines={() => { if (variant === 'modal') onClose(); onOpenEngines(); }}
          onOpenWizard={() => { if (variant === 'modal') onClose(); onOpenWizard(); }}
          onTriggerNodeUpgrade={onTriggerNodeUpgrade}
          onResumeInProgress={() => {
            if (genesisSession?.genesisId) st.setDismissedInProgressGid(genesisSession.genesisId);
            onResumeGenesisView?.();
            if (genesisSession?.status === 'ready' && genesisSession.draft) st.setView('genesis-review');
          }}
          resolveSkillTitle={st.resolveSkillTitle}
        />
      )}
      {st.view === 'genesis-review' && genesisSession && (
        <TalentRevealView
          session={genesisSession}
          variant={variant}
          elapsedSec={st.elapsedSec}
          reducedMotion={st.reducedMotion}
          officialSkillOptions={st.officialSkillOptions}
          finalName={st.finalName}
          finalRole={st.finalRole}
          finalGrad={st.finalGrad}
          finalSummary={st.finalSummary}
          finalInstructions={st.finalInstructions}
          finalOfficialIds={st.finalOfficialIds}
          finalIncludeCustomSkill={st.finalIncludeCustomSkill}
          resolveSkillTitle={st.resolveSkillTitle}
          onChangeName={st.setFinalName}
          onChangeRole={st.setFinalRole}
          onChangeGrad={st.setFinalGrad}
          onChangeSummary={st.setFinalSummary}
          onChangeInstructions={st.setFinalInstructions}
          onToggleOfficialSkill={(id) => st.setFinalOfficialIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(0, 6)))}
          onToggleIncludeCustomSkill={st.setFinalIncludeCustomSkill}
          onEditPrompt={() => { st.clearConvergeTimers(); st.setConvergingStep(0); onCancelGenesis(genesisSession.genesisId); st.setView('browse'); }}
          onConfirmHire={st.handleConfirmFinalHire}
          onCloseModal={st.handleModalCloseRequest}
        />
      )}
      {st.view === 'import-code' && (
        <TalentImportView
          variant={variant}
          prereqReady={st.prereqReady}
          readyEngine={st.readyEngine}
          defaultWorkspacePath={defaultWorkspacePath}
          agents={agents}
          skills={skills}
          prereqBanner={prereqBanner}
          onBack={() => st.setView('browse')}
          onCloseModal={st.handleModalCloseRequest}
          onCreateCurated={onCreateCurated}
        />
      )}
    </div>
  );

  if (variant === 'embedded') return open ? innerContent : null;
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={st.handleModalCloseRequest}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-md sm:items-center sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={APPLE_SPRING}
            onClick={(e) => e.stopPropagation()}
            className="h-[94dvh] w-full overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-[24px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/6 dark:ring-white/10 sm:h-auto sm:max-h-[88vh] sm:w-[calc(100vw-32px)] sm:max-w-[920px] sm:rounded-[28px]"
          >
            {innerContent}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
