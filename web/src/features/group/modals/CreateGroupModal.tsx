import type { IntentWorkflowDraft } from '@musedesk/core';
import { useEffect, useState } from 'react';
import { Layers, Users } from 'lucide-react';
import { IntentWorkflowPanel } from '@/components/IntentWorkflowPanel';
import { getFirstReadyEngine } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { WsConnectionStatus } from '@/lib/ws';
import { resolveTemplateLineup, WORKFLOW_TEMPLATES } from '@/lib/workflowTemplates';
import { ModalShell } from '@/components/ModalShell';
import { FreeGroupForm } from '@/features/group/modals/FreeGroupForm';
import { AutomatedWorkflowTemplateTab } from '@/features/group/modals/AutomatedWorkflowTemplateTab';
import {
  AutomatedWorkflowCustomTab,
  type CustomWorkflowStepDraft,
} from '@/features/group/modals/AutomatedWorkflowCustomTab';
import { WorkflowCadenceFooter } from '@/features/group/modals/WorkflowCadenceFooter';
import {
  buildCustomStepsFromIntentDraft,
  buildCustomWorkflowPayload,
  buildTemplateWorkflowPayload,
  moveCustomWorkflowStep,
  toggleCustomWorkflowStep,
} from '@/features/group/modals/groupWorkflowHelpers';
import type {
  Agent,
  GroupWorkflowCreateInput,
  Host,
  WorkflowAutoHirePreset,
  WorkflowGateMode,
} from '@/types/musedesk';

const MAX_CUSTOM_WORKFLOW_STEPS = 5;

export function CreateGroupModal({
  open,
  onClose,
  agents,
  host = null,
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
  const hasReadyEngine = Boolean(getFirstReadyEngine(host));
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
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          {groupMode === 'automated' ? <Layers size={24} /> : <Users size={24} />}
        </span>
        <h2 className="mt-2.5 text-[20px] font-bold tracking-tight">
          {groupMode === 'automated' ? pick('发起项目群', 'New Group') : pick('发起群聊', 'New Group Chat')}
        </h2>
        <p className="mt-1 text-[13px] text-[var(--ink-2)]">
          {groupMode === 'automated'
            ? pick(
                '选一套现成短流程，或排班你的 AI 员工，发一句话自动协作交成品。',
                'Pick a short workflow template or order your AI employees to collaborate from one prompt.',
              )
            : isSimple
              ? pick('拉几位成员进群，共享资料与对话记录，自由协作推进。', 'Bring team members together to share context and collaborate.')
              : pick('群里成员共用同一个项目目录和对话记录，可以互相接力推进。', 'Group members share the same workspace and conversation history to collaborate.')}
        </p>
      </div>

      <IntentWorkflowPanel agents={agents} onApply={handleApplyIntentDraft} />

      <div
        data-testid="group-mode-tabs"
        role="tablist"
        aria-label={pick('建群模式', 'Group mode')}
        className="mt-4 grid grid-cols-2 gap-1 rounded-full bg-[var(--fill)] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={groupMode === 'automated'}
          data-testid="group-mode-automated"
          onClick={() => {
            setGroupMode('automated');
            clearErrors();
          }}
          className={`h-9 cursor-pointer rounded-full text-xs font-semibold transition ${
            groupMode === 'automated' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          {pick('自动化项目群', 'Automated Project Group')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={groupMode === 'free'}
          data-testid="group-mode-free"
          onClick={() => {
            setGroupMode('free');
            clearErrors();
          }}
          className={`h-9 cursor-pointer rounded-full text-xs font-semibold transition ${
            groupMode === 'free' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          {pick('自由协作群', 'Free Group Chat')}
        </button>
      </div>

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
              onClose={onClose}
              onOpenEngines={onOpenEngines}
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
