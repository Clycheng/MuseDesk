import type { IntentWorkflowDraft } from '@musedesk/core';
import { defaultCustomStepTitle, type WORKFLOW_TEMPLATES } from '@/lib/workflowTemplates';
import type { Locale } from '@/lib/i18n';
import type { CustomWorkflowStepDraft } from '@/features/group/modals/AutomatedWorkflowCustomTab';
import type { Agent, GroupWorkflowCreateInput, WorkflowGateMode } from '@/types/musedesk';

type WorkflowTemplateItem = (typeof WORKFLOW_TEMPLATES)[number];

export function buildTemplateWorkflowPayload(params: {
  name: string;
  template: WorkflowTemplateItem;
  resolvedSteps: Array<{
    step: WorkflowTemplateItem['steps'][number];
    title: string;
    agent?: Agent;
  }>;
  gateMode: WorkflowGateMode;
  isZh: boolean;
}): {
  finalName: string;
  memberRawIds: string[];
  workflow: GroupWorkflowCreateInput;
} {
  const { name, template, resolvedSteps, gateMode, isZh } = params;
  const finalName = name.trim() || (isZh ? template.nameZh : template.nameEn);
  const workflow: GroupWorkflowCreateInput = {
    templateId: template.templateId,
    gateMode,
    maxBounces: template.maxBounces,
    steps: resolvedSteps.map((rs) => ({
      stepId: rs.step.stepId,
      title: rs.title,
      ...(rs.agent ? { agentId: rs.agent.rawId } : {}),
      presetId: rs.step.presetId,
      isReviewStep: rs.step.isReviewStep,
      ...(rs.step.rejectTargetStepIndex !== undefined ? { rejectTargetStepIndex: rs.step.rejectTargetStepIndex } : {}),
    })),
  };
  const memberRawIds = resolvedSteps.map((rs) => rs.agent?.rawId).filter((id): id is string => Boolean(id));
  return { finalName, memberRawIds, workflow };
}

export function buildCustomWorkflowPayload(params: {
  name: string;
  customSteps: CustomWorkflowStepDraft[];
  reviewStepIdx: number | null;
  gateMode: WorkflowGateMode;
  agentByRawId: Map<string, Agent>;
  locale: Locale;
  pick: (zh: string, en: string) => string;
}): {
  finalName: string;
  memberRawIds: string[];
  workflow: GroupWorkflowCreateInput;
} {
  const { name, customSteps, reviewStepIdx, gateMode, agentByRawId, locale, pick } = params;
  const memberRawIds = customSteps.map((s) => s.agentRawId);
  const defaultName = customSteps.map((s) => agentByRawId.get(s.agentRawId)?.name).filter(Boolean).join('·');
  const finalName =
    name.trim() || (defaultName ? `${defaultName}${pick('项目组', ' Squad')}` : pick('项目协作组', 'Project Squad'));
  const workflow: GroupWorkflowCreateInput = {
    templateId: 'custom',
    gateMode,
    maxBounces: 2,
    steps: customSteps.map((s, idx) => {
      const isRev = reviewStepIdx === idx && idx >= 1;
      return {
        stepId: `custom_step_${idx + 1}`,
        title: s.title.trim() || defaultCustomStepTitle(idx, customSteps.length, locale),
        agentId: s.agentRawId,
        isReviewStep: isRev,
        ...(isRev ? { rejectTargetStepIndex: idx - 1 } : {}),
      };
    }),
  };
  return { finalName, memberRawIds, workflow };
}

export function toggleCustomWorkflowStep(
  prev: CustomWorkflowStepDraft[],
  rawId: string,
  maxSteps: number,
  locale: Locale,
  reviewStepIdx: number | null,
): { steps: CustomWorkflowStepDraft[]; nextReviewStepIdx: number | null } {
  const exists = prev.some((s) => s.agentRawId === rawId);
  let next: CustomWorkflowStepDraft[];
  if (exists) {
    next = prev.filter((s) => s.agentRawId !== rawId);
  } else {
    if (prev.length >= maxSteps) return { steps: prev, nextReviewStepIdx: reviewStepIdx };
    next = [...prev, { agentRawId: rawId, title: '', edited: false }];
  }
  const total = next.length;
  const steps = next.map((s, idx) => ({
    agentRawId: s.agentRawId,
    edited: s.edited,
    title: s.edited && s.title.trim() ? s.title : defaultCustomStepTitle(idx, Math.max(total, 2), locale),
  }));
  const nextReviewStepIdx = reviewStepIdx !== null && reviewStepIdx >= 1 && reviewStepIdx < steps.length ? reviewStepIdx : null;
  return { steps, nextReviewStepIdx };
}

export function moveCustomWorkflowStep(
  prev: CustomWorkflowStepDraft[],
  idx: number,
  delta: -1 | 1,
  reviewStepIdx: number | null,
): { steps: CustomWorkflowStepDraft[]; nextReviewStepIdx: number | null } {
  const target = idx + delta;
  if (target < 0 || target >= prev.length) return { steps: prev, nextReviewStepIdx: reviewStepIdx };
  const steps = [...prev];
  const tmp = steps[idx];
  steps[idx] = steps[target];
  steps[target] = tmp;
  let nextReviewStepIdx = reviewStepIdx;
  if (reviewStepIdx === idx) nextReviewStepIdx = target >= 1 ? target : null;
  else if (reviewStepIdx === target) nextReviewStepIdx = idx >= 1 ? idx : null;
  return { steps, nextReviewStepIdx };
}

export function buildCustomStepsFromIntentDraft(
  draft: IntentWorkflowDraft,
  maxSteps: number,
): {
  customSteps: CustomWorkflowStepDraft[];
  reviewStepIdx: number | null;
  matchedRawIds: string[];
} {
  const customSteps: CustomWorkflowStepDraft[] = [];
  const seen = new Set<string>();
  let reviewStepIdx: number | null = null;

  for (const step of draft.steps) {
    if (!step.matchedAgentId || seen.has(step.matchedAgentId)) continue;
    if (customSteps.length >= maxSteps) break;
    seen.add(step.matchedAgentId);
    const idx = customSteps.length;
    customSteps.push({
      agentRawId: step.matchedAgentId,
      title: step.title.slice(0, 20),
      edited: true,
    });
    if (step.isReviewStep && idx >= 1) {
      reviewStepIdx = idx;
    }
  }

  return {
    customSteps,
    reviewStepIdx,
    matchedRawIds: customSteps.map((s) => s.agentRawId),
  };
}
