import { describe, expect, it } from 'vitest';
import {
  buildCustomWorkflowPayload,
  buildTemplateWorkflowPayload,
  moveCustomWorkflowStep,
  toggleCustomWorkflowStep,
} from '@/features/group/modals/groupWorkflowHelpers';
import { WORKFLOW_TEMPLATES } from '@/lib/workflowTemplates';
import type { Agent } from '@/types/musedesk';

const agents: Agent[] = [
  { id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: 'PM', role: 'PM', engine: 'claude', workspace: '/app', grad: 0, status: 'idle' },
  { id: 'h1:a2', rawId: 'a2', hostId: 'h1', name: 'Dev', role: 'Dev', engine: 'codex', workspace: '/app', grad: 1, status: 'idle' },
  { id: 'h1:a3', rawId: 'a3', hostId: 'h1', name: 'QA', role: 'QA', engine: 'claude', workspace: '/app', grad: 2, status: 'idle' },
];

describe('groupWorkflowHelpers', () => {
  it('toggles, caps, and reorders custom workflow steps while keeping review index valid', () => {
    const s1 = toggleCustomWorkflowStep([], 'a1', 2, 'zh-CN', null);
    expect(s1.steps).toHaveLength(1);
    const s2 = toggleCustomWorkflowStep(s1.steps, 'a2', 2, 'zh-CN', null);
    expect(s2.steps).toHaveLength(2);
    // Max steps cap = 2
    const capped = toggleCustomWorkflowStep(s2.steps, 'a3', 2, 'zh-CN', 1);
    expect(capped.steps).toHaveLength(2);

    // Moving review step index 1 -> index 0 clears review index (step 0 cannot be a review step)
    const moved = moveCustomWorkflowStep(s2.steps, 1, -1, 1);
    expect(moved.steps.map((s) => s.agentRawId)).toEqual(['a2', 'a1']);
    expect(moved.nextReviewStepIdx).toBeNull();
  });

  it('builds custom and template workflow payloads with proper review reject target', () => {
    const byRaw = new Map(agents.map((a) => [a.rawId, a]));
    const custom = buildCustomWorkflowPayload({
      name: '',
      customSteps: [
        { agentRawId: 'a1', title: 'Write Spec', edited: true },
        { agentRawId: 'a2', title: 'Review Spec', edited: true },
      ],
      reviewStepIdx: 1,
      gateMode: 'checkpoint',
      agentByRawId: byRaw,
      locale: 'zh-CN',
      pick: (zh) => zh,
    });
    expect(custom.finalName).toBe('PM·Dev项目组');
    expect(custom.memberRawIds).toEqual(['a1', 'a2']);
    expect(custom.workflow.steps[1]).toMatchObject({
      isReviewStep: true,
      rejectTargetStepIndex: 0,
    });

    const tpl = WORKFLOW_TEMPLATES[0];
    const templateRes = buildTemplateWorkflowPayload({
      name: '',
      template: tpl,
      resolvedSteps: tpl.steps.map((step, i) => ({ step, title: step.titleZh, agent: agents[i] })),
      gateMode: 'auto',
      isZh: true,
    });
    expect(templateRes.finalName).toBe(tpl.nameZh);
    expect(templateRes.workflow.gateMode).toBe('auto');
    expect(templateRes.workflow.steps).toHaveLength(tpl.steps.length);
  });
});
