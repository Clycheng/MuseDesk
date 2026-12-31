import { IntentWorkflowPanel } from '@/components/IntentWorkflowPanel';
import { ModalShell } from '@/components/ModalShell';
import { AutomatedWorkflowCustomTab } from '@/features/group/modals/AutomatedWorkflowCustomTab';
import { AutomatedWorkflowTemplateTab } from '@/features/group/modals/AutomatedWorkflowTemplateTab';
import { CreateGroupHeaderAndModeTabs } from '@/features/group/modals/CreateGroupModeTabs';
import { FreeGroupForm } from '@/features/group/modals/FreeGroupForm';
import {
  MAX_CUSTOM_WORKFLOW_STEPS,
  useCreateGroupState,
  type CreateGroupModalProps,
} from '@/features/group/modals/useCreateGroupState';
import { WorkflowCadenceFooter } from '@/features/group/modals/WorkflowCadenceFooter';

export function CreateGroupModal(props: CreateGroupModalProps) {
  const {
    open,
    onClose,
    agents,
    workspaceName,
    wsStatus = 'connected',
    creating = false,
    createError = null,
    onOpenEngines,
    onOpenTalentStudio,
  } = props;
  const st = useCreateGroupState(props);

  return (
    <ModalShell open={open} onClose={onClose} wide={st.groupMode === 'automated'}>
      <CreateGroupHeaderAndModeTabs
        groupMode={st.groupMode}
        isSimple={st.isSimple}
        workspaceName={workspaceName}
        onSelectMode={(nextMode) => {
          st.setGroupMode(nextMode);
          st.clearErrors();
        }}
      />

      <IntentWorkflowPanel agents={agents} onApply={st.handleApplyIntentDraft} />

      {st.groupMode === 'free' ? (
        <FreeGroupForm
          agents={agents}
          isSimple={st.isSimple}
          name={st.name}
          setName={st.setName}
          picked={st.picked}
          toggleFreeMember={st.toggleFreeMember}
          err={st.err}
          createError={createError}
          creating={creating}
          wsStatus={wsStatus}
          canCreateFree={st.canCreateFree}
          clearErrors={st.clearErrors}
          onClose={onClose}
          onSubmit={st.handleSubmitFree}
        />
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2" role="tablist">
            <span className="text-xs font-semibold text-[var(--ink-2)]">{st.pick('组队方式：', 'Setup:')}</span>
            <button
              type="button"
              role="tab"
              aria-selected={st.sourceTab === 'template'}
              data-testid="workflow-source-template"
              onClick={() => {
                st.setSourceTab('template');
                st.clearErrors();
              }}
              className={`h-8 cursor-pointer rounded-full px-3 text-xs font-semibold transition ${
                st.sourceTab === 'template'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/30 dark:text-[#60a5fa]'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {st.pick('成品短流程 3', 'Workflow Templates (3)')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={st.sourceTab === 'custom'}
              data-testid="workflow-source-custom"
              onClick={() => {
                st.setSourceTab('custom');
                st.clearErrors();
              }}
              className={`h-8 cursor-pointer rounded-full px-3 text-xs font-semibold transition ${
                st.sourceTab === 'custom'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/30 dark:text-[#60a5fa]'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {st.pick('自选员工排班', 'Custom Lineup')}
            </button>
          </div>

          {st.sourceTab === 'template' ? (
            <AutomatedWorkflowTemplateTab
              agents={agents}
              selectedTemplateId={st.selectedTemplateId}
              onSelectTemplate={(tplId) => {
                st.clearErrors();
                st.setSelectedTemplateId(tplId);
              }}
              missingAutoHireBlocked={st.missingAutoHireBlocked}
              isIsolatedTenant={st.isIsolatedTenant}
              onClose={onClose}
              onOpenEngines={st.isIsolatedTenant ? undefined : onOpenEngines}
            />
          ) : (
            <AutomatedWorkflowCustomTab
              agents={agents}
              isSimple={st.isSimple}
              maxSteps={MAX_CUSTOM_WORKFLOW_STEPS}
              customSteps={st.customSteps}
              reviewStepIdx={st.reviewStepIdx}
              agentByRawId={st.agentByRawId}
              onToggleMember={st.toggleCustomWorkflowMember}
              onChangeStepTitle={(idx, val) => {
                st.clearErrors();
                st.setCustomSteps((prev) => prev.map((item, i) => (i === idx ? { ...item, title: val, edited: true } : item)));
              }}
              onMoveStep={st.moveCustomStep}
              onToggleReviewStep={(idx) => {
                st.clearErrors();
                st.setReviewStepIdx((cur) => (cur === idx ? null : idx));
              }}
              onSwitchToTemplate={() => st.setSourceTab('template')}
              onClose={onClose}
              onOpenTalentStudio={onOpenTalentStudio}
            />
          )}

          <WorkflowCadenceFooter
            name={st.name}
            setName={st.setName}
            placeholder={
              st.sourceTab === 'template'
                ? st.isZh
                  ? st.selectedTemplate.nameZh
                  : st.selectedTemplate.nameEn
                : st.pick('例如：季度汇报交付组', 'e.g. Q3 Delivery Squad')
            }
            gateMode={st.gateMode}
            setGateMode={st.setGateMode}
            hasReviewStepInCurrent={st.hasReviewStepInCurrent}
            activeStepCount={st.activeStepCount}
            createError={createError}
            err={st.err}
            creating={creating}
            canCreateAutomated={st.canCreateAutomated}
            wsStatus={wsStatus}
            missingAutoHireCount={st.sourceTab === 'template' ? st.lineup.missingPresets.length : 0}
            clearErrors={st.clearErrors}
            onClose={onClose}
            onSubmit={st.handleSubmitAutomated}
          />
        </div>
      )}
    </ModalShell>
  );
}
