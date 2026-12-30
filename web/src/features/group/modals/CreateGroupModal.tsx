import type { IntentWorkflowDraft } from '@musedesk/core';
import { useEffect, useState } from 'react';
import { IntentWorkflowPanel } from '@/components/IntentWorkflowPanel';
import { ModalShell } from '@/components/ModalShell';
import { AutomatedWorkflowCustomTab, type CustomWorkflowStepDraft } from '@/features/group/modals/AutomatedWorkflowCustomTab';
import { AutomatedWorkflowTemplateTab } from '@/features/group/modals/AutomatedWorkflowTemplateTab';
import { CreateGroupHeaderAndModeTabs } from '@/features/group/modals/CreateGroupModeTabs';
import { FreeGroupForm } from '@/features/group/modals/FreeGroupForm';
import {
  buildCustomStepsFromIntentDraft,
  buildCustomWorkflowPayload,
  buildTemplateWorkflowPayload,
  moveCustomWorkflowStep,
  toggleCustomWorkflowStep,
} from '@/features/group/modals/groupWorkflowHelpers';
import { WorkflowCadenceFooter } from '@/features/group/modals/WorkflowCadenceFooter';
import { isIsolatedTenantHost } from '@/features/team/teamApi';
import { getCustomApiEngines, getFirstReadyEngine, isEngineReady } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { resolveTemplateLineup, WORKFLOW_TEMPLATES } from '@/lib/workflowTemplates';
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import type { Agent, GroupWorkflowCreateInput, Host, WorkflowAutoHirePreset, WorkflowGateMode } from '@/types/musedesk';

const MAX_CUSTOM_WORKFLOW_STEPS = 5;

export function CreateGroupModal({
  open,
  onClose,
  agents,
  host = null,
  workspaceName,
  wsStatus = 'connected',
  creating = false,
  createError = null,
  onClearCreateError,
  uiMode = 'geek',
  onOpenEngines,
  onOpenTalentStudio,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  agents: Agent[];
  host?: Host | null;
  workspaceName?: string;
  wsStatus?: WsConnectionStatus;
  creating?: boolean;
  createError?: string | null;
  onClearCreateError?: () => void;
  uiMode?: UIMode;
  onOpenEngines?: () => void;
  onOpenTalentStudio?: () => void;
  onCreate: (
    name: string,
    memberRawIds: string[],
    leadRawId: string,
    workflow?: GroupWorkflowCreateInput,
    autoHirePresets?: WorkflowAutoHirePreset[],
  ) => boolean | void;
}) {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';
  const isSimple = uiMode === 'simple';

  const [groupMode, setGroupMode] = useState<'automated' | 'free'>(isSimple ? 'automated' : 'free');
  const [sourceTab, setSourceTab] = useState<'template' | 'custom'>('template');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(WORKFLOW_TEMPLATES[0].templateId);
  const [gateMode, setGateMode] = useState<WorkflowGateMode>('checkpoint');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [customSteps, setCustomSteps] = useState<CustomWorkflowStepDraft[]>([]);
  const [reviewStepIdx, setReviewStepIdx] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const clearErrors = () => {
    setErr('');
    onClearCreateError?.();
  };

  useEffect(() => {
    if (open) {
      setGroupMode(isSimple ? 'automated' : 'free');
      setSourceTab('template');
      setSelectedTemplateId(WORKFLOW_TEMPLATES[0].templateId);
      setGateMode('checkpoint');
      setName('');
      setPicked([]);
      setCustomSteps([]);
      setReviewStepIdx(null);
      setErr('');
      setSubmitted(false);
      onClearCreateError?.();
    }
  }, [open, isSimple, onClearCreateError]);

  useEffect(() => {
    if (createError && submitted) setSubmitted(false);
  }, [createError, submitted]);

  useEffect(() => {
    if (submitted && !creating && !createError && open) {
      setSubmitted(false);
      onClose();
    }
  }, [submitted, creating, createError, open, onClose]);

  const toggleFreeMember = (rawId: string) => {
    clearErrors();
    setPicked((prev) => (prev.includes(rawId) ? prev.filter((x) => x !== rawId) : [...prev, rawId]));
  };

  const toggleCustomWorkflowMember = (rawId: string) => {
    clearErrors();
    const { steps, nextReviewStepIdx } = toggleCustomWorkflowStep(
      customSteps,
      rawId,
      MAX_CUSTOM_WORKFLOW_STEPS,
      locale,
      reviewStepIdx,
    );
    setCustomSteps(steps);
    setReviewStepIdx(nextReviewStepIdx);
  };

  const moveCustomStep = (idx: number, delta: -1 | 1) => {
    if (idx + delta < 0 || idx + delta >= customSteps.length) return;
    clearErrors();
    const { steps, nextReviewStepIdx } = moveCustomWorkflowStep(customSteps, idx, delta, reviewStepIdx);
    setCustomSteps(steps);
    setReviewStepIdx(nextReviewStepIdx);
  };

  const selectedTemplate =
    WORKFLOW_TEMPLATES.find((t) => t.templateId === selectedTemplateId) || WORKFLOW_TEMPLATES[0];
  const lineup = resolveTemplateLineup(selectedTemplate, agents, locale);
  const isIsolatedTenant = isIsolatedTenantHost(host);
  const hostId = host?.id;
  const hostOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');

  useEffect(() => {
    if (open && isIsolatedTenant && hostOnline && getCustomApiEngines(host).length === 0) {
      hostWS.send('engines.list', '', '', {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isIsolatedTenant, hostOnline, hostId]);

  const hasReadyEngine = isIsolatedTenant
    ? getCustomApiEngines(host).some((ce) => isEngineReady(host, ce.engine))
    : Boolean(getFirstReadyEngine(host));
  const missingAutoHireBlocked =
    groupMode === 'automated' && sourceTab === 'template' && lineup.missingPresets.length > 0 && !hasReadyEngine;

  const hasReviewStepInCurrent =
    sourceTab === 'template'
      ? selectedTemplate.steps.some((s) => s.isReviewStep)
      : reviewStepIdx !== null && reviewStepIdx >= 1 && reviewStepIdx < customSteps.length;
  const activeStepCount = sourceTab === 'template' ? selectedTemplate.steps.length : Math.max(customSteps.length, 2);

  const canCreateFree = picked.length >= 2 && wsStatus === 'connected' && !creating;
  const canCreateAutomated =
    wsStatus === 'connected' &&
    !creating &&
    !missingAutoHireBlocked &&
    (sourceTab === 'template' ? true : customSteps.length >= 2 && customSteps.length <= MAX_CUSTOM_WORKFLOW_STEPS);

  const handleApplyIntentDraft = (draft: IntentWorkflowDraft) => {
    clearErrors();
    setName(draft.groupName);
    const { customSteps: nextSteps, reviewStepIdx: nextReviewIdx, matchedRawIds } = buildCustomStepsFromIntentDraft(
      draft,
      MAX_CUSTOM_WORKFLOW_STEPS,
    );
    setPicked(matchedRawIds);
    setGroupMode('automated');
    setSourceTab('custom');
    setCustomSteps(nextSteps);
    setReviewStepIdx(nextReviewIdx);
  };

  const agentByRawId = new Map(agents.map((a) => [a.rawId, a]));

  const handleSubmitFree = () => {
    clearErrors();
    if (picked.length < 2) {
      setErr(
        isSimple
          ? pick('至少选 2 位成员才能发起群聊', 'Select at least 2 members to create a group')
          : pick('至少选 2 个 Agent 才能拉群', 'Select at least 2 Agents to create a group'),
      );
      return;
    }
    const ok = onCreate(name.trim(), picked, picked[0]);
    if (ok === true) setSubmitted(true);
    else if (ok === undefined) onClose();
  };

  const handleSubmitAutomated = () => {
    if (!canCreateAutomated) return;
    clearErrors();
    if (sourceTab === 'template') {
      const { finalName, memberRawIds, workflow } = buildTemplateWorkflowPayload({
        name,
        template: selectedTemplate,
        resolvedSteps: lineup.resolvedSteps,
        gateMode,
        isZh,
      });
      const ok = onCreate(finalName, memberRawIds, memberRawIds[0] || '', workflow, lineup.missingPresets);
      if (ok === true) setSubmitted(true);
      else if (ok === undefined) onClose();
      return;
    }

    if (customSteps.length < 2) {
      setErr(pick('自选排班至少需要选择 2 位成员', 'Select at least 2 members for a custom workflow'));
      return;
    }
    const { finalName, memberRawIds, workflow } = buildCustomWorkflowPayload({
      name,
      customSteps,
      reviewStepIdx,
      gateMode,
      agentByRawId,
      locale,
      pick,
    });
    const ok = onCreate(finalName, memberRawIds, memberRawIds[0], workflow);
    if (ok === true) setSubmitted(true);
    else if (ok === undefined) onClose();
  };

  return (
    <ModalShell open={open} onClose={onClose} wide={groupMode === 'automated'}>
      <CreateGroupHeaderAndModeTabs
        groupMode={groupMode}
        isSimple={isSimple}
        workspaceName={workspaceName}
        onSelectMode={(nextMode) => {
          setGroupMode(nextMode);
          clearErrors();
        }}
      />

      <IntentWorkflowPanel agents={agents} onApply={handleApplyIntentDraft} />

      {groupMode === 'free' ? (
        <FreeGroupForm
          agents={agents}
          isSimple={isSimple}
          name={name}
          setName={setName}
          picked={picked}
          toggleFreeMember={toggleFreeMember}
          err={err}
          createError={createError}
          creating={creating}
          wsStatus={wsStatus}
          canCreateFree={canCreateFree}
          clearErrors={clearErrors}
          onClose={onClose}
          onSubmit={handleSubmitFree}
        />
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2" role="tablist">
            <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('组队方式：', 'Setup:')}</span>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'template'}
              data-testid="workflow-source-template"
              onClick={() => {
                setSourceTab('template');
                clearErrors();
              }}
              className={`h-8 cursor-pointer rounded-full px-3 text-xs font-semibold transition ${
                sourceTab === 'template'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/30 dark:text-[#60a5fa]'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {pick('成品短流程 3', 'Workflow Templates (3)')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'custom'}
              data-testid="workflow-source-custom"
              onClick={() => {
                setSourceTab('custom');
                clearErrors();
              }}
              className={`h-8 cursor-pointer rounded-full px-3 text-xs font-semibold transition ${
                sourceTab === 'custom'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/30 dark:text-[#60a5fa]'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {pick('自选员工排班', 'Custom Lineup')}
            </button>
          </div>

          {sourceTab === 'template' ? (
            <AutomatedWorkflowTemplateTab
              agents={agents}
              selectedTemplateId={selectedTemplateId}
              onSelectTemplate={(tplId) => {
                clearErrors();
                setSelectedTemplateId(tplId);
              }}
              missingAutoHireBlocked={missingAutoHireBlocked}
              isIsolatedTenant={isIsolatedTenant}
              onClose={onClose}
              onOpenEngines={isIsolatedTenant ? undefined : onOpenEngines}
            />
          ) : (
            <AutomatedWorkflowCustomTab
              agents={agents}
              isSimple={isSimple}
              maxSteps={MAX_CUSTOM_WORKFLOW_STEPS}
              customSteps={customSteps}
              reviewStepIdx={reviewStepIdx}
              agentByRawId={agentByRawId}
              onToggleMember={toggleCustomWorkflowMember}
              onChangeStepTitle={(idx, val) => {
                clearErrors();
                setCustomSteps((prev) => prev.map((item, i) => (i === idx ? { ...item, title: val, edited: true } : item)));
              }}
              onMoveStep={moveCustomStep}
              onToggleReviewStep={(idx) => {
                clearErrors();
                setReviewStepIdx((cur) => (cur === idx ? null : idx));
              }}
              onSwitchToTemplate={() => setSourceTab('template')}
              onClose={onClose}
              onOpenTalentStudio={onOpenTalentStudio}
            />
          )}

          <WorkflowCadenceFooter
            name={name}
            setName={setName}
            placeholder={
              sourceTab === 'template'
                ? isZh
                  ? selectedTemplate.nameZh
                  : selectedTemplate.nameEn
                : pick('例如：季度汇报交付组', 'e.g. Q3 Delivery Squad')
            }
            gateMode={gateMode}
            setGateMode={setGateMode}
            hasReviewStepInCurrent={hasReviewStepInCurrent}
            activeStepCount={activeStepCount}
            createError={createError}
            err={err}
            creating={creating}
            canCreateAutomated={canCreateAutomated}
            wsStatus={wsStatus}
            missingAutoHireCount={sourceTab === 'template' ? lineup.missingPresets.length : 0}
            clearErrors={clearErrors}
            onClose={onClose}
            onSubmit={handleSubmitAutomated}
          />
        </div>
      )}
    </ModalShell>
  );
}
