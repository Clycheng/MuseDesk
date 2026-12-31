import type { IntentWorkflowDraft } from '@musedesk/core';
import { useEffect, useState } from 'react';
import type { CustomWorkflowStepDraft } from '@/features/group/modals/AutomatedWorkflowCustomTab';
import {
  buildCustomStepsFromIntentDraft,
  buildCustomWorkflowPayload,
  buildTemplateWorkflowPayload,
  moveCustomWorkflowStep,
  toggleCustomWorkflowStep,
} from '@/features/group/modals/groupWorkflowHelpers';
import { isIsolatedTenantHost } from '@/features/team/teamApi';
import { getCustomApiEngines, getFirstReadyEngine, isEngineReady } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { resolveTemplateLineup, WORKFLOW_TEMPLATES } from '@/lib/workflowTemplates';
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import type { Agent, GroupWorkflowCreateInput, Host, WorkflowAutoHirePreset, WorkflowGateMode } from '@/types/musedesk';

export const MAX_CUSTOM_WORKFLOW_STEPS = 5;

export interface CreateGroupModalProps {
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
}

export function useCreateGroupState(props: CreateGroupModalProps) {
  const {
    open, onClose, agents, host = null, wsStatus = 'connected', creating = false,
    createError = null, onClearCreateError, uiMode = 'geek', onCreate,
  } = props;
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

  const clearErrors = () => { setErr(''); onClearCreateError?.(); };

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

  const selectedTemplate = WORKFLOW_TEMPLATES.find((t) => t.templateId === selectedTemplateId) || WORKFLOW_TEMPLATES[0];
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
    wsStatus === 'connected' && !creating && !missingAutoHireBlocked &&
    (sourceTab === 'template' ? true : customSteps.length >= 2 && customSteps.length <= MAX_CUSTOM_WORKFLOW_STEPS);

  const toggleFreeMember = (rawId: string) => {
    clearErrors();
    setPicked((prev) => (prev.includes(rawId) ? prev.filter((x) => x !== rawId) : [...prev, rawId]));
  };

  const toggleCustomWorkflowMember = (rawId: string) => {
    clearErrors();
    const { steps, nextReviewStepIdx } = toggleCustomWorkflowStep(customSteps, rawId, MAX_CUSTOM_WORKFLOW_STEPS, locale, reviewStepIdx);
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

  const handleApplyIntentDraft = (draft: IntentWorkflowDraft) => {
    clearErrors();
    setName(draft.groupName);
    const { customSteps: nextSteps, reviewStepIdx: nextReviewIdx, matchedRawIds } = buildCustomStepsFromIntentDraft(draft, MAX_CUSTOM_WORKFLOW_STEPS);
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
      setErr(isSimple ? pick('至少选 2 位成员才能发起群聊', 'Select at least 2 members to create a group') : pick('至少选 2 个 Agent 才能拉群', 'Select at least 2 Agents to create a group'));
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
      const { finalName, memberRawIds, workflow } = buildTemplateWorkflowPayload({ name, template: selectedTemplate, resolvedSteps: lineup.resolvedSteps, gateMode, isZh });
      const ok = onCreate(finalName, memberRawIds, memberRawIds[0] || '', workflow, lineup.missingPresets);
      if (ok === true) setSubmitted(true);
      else if (ok === undefined) onClose();
      return;
    }
    if (customSteps.length < 2) {
      setErr(pick('自选排班至少需要选择 2 位成员', 'Select at least 2 members for a custom workflow'));
      return;
    }
    const { finalName, memberRawIds, workflow } = buildCustomWorkflowPayload({ name, customSteps, reviewStepIdx, gateMode, agentByRawId, locale, pick });
    const ok = onCreate(finalName, memberRawIds, memberRawIds[0], workflow);
    if (ok === true) setSubmitted(true);
    else if (ok === undefined) onClose();
  };

  return {
    pick, isZh, isSimple, groupMode, setGroupMode, sourceTab, setSourceTab,
    selectedTemplateId, setSelectedTemplateId, selectedTemplate, gateMode, setGateMode,
    name, setName, picked, customSteps, setCustomSteps, reviewStepIdx, setReviewStepIdx,
    err, lineup, isIsolatedTenant, missingAutoHireBlocked, hasReviewStepInCurrent,
    activeStepCount, canCreateFree, canCreateAutomated, agentByRawId, clearErrors,
    toggleFreeMember, toggleCustomWorkflowMember, moveCustomStep,
    handleApplyIntentDraft, handleSubmitFree, handleSubmitAutomated,
  };
}
