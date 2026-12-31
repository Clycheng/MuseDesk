import { describe, expect, it } from 'vitest';
import * as mainMappers from './wireMappers';
import * as relayWorkflowMappers from './wireRelayAndWorkflowMappers';

describe('Wave 8G: wireRelayAndWorkflowMappers decomposition & pure-Node regression', () => {
  it('re-exports all 7 relay and workflow mappers identically from wireMappers.ts', () => {
    expect(mainMappers.mapRelayMetaFromWire).toBe(relayWorkflowMappers.mapRelayMetaFromWire);
    expect(mainMappers.mapRelayReceiptFromWire).toBe(relayWorkflowMappers.mapRelayReceiptFromWire);
    expect(mainMappers.mapRelayReceiptsFromWire).toBe(relayWorkflowMappers.mapRelayReceiptsFromWire);
    expect(mainMappers.mapWorkflowMetaFromWire).toBe(relayWorkflowMappers.mapWorkflowMetaFromWire);
    expect(mainMappers.mapWorkflowFromWire).toBe(relayWorkflowMappers.mapWorkflowFromWire);
    expect(mainMappers.mapRelayPreviewFromWire).toBe(relayWorkflowMappers.mapRelayPreviewFromWire);
    expect(mainMappers.mapRelayCheckpointFromWire).toBe(relayWorkflowMappers.mapRelayCheckpointFromWire);
  });

  it('maps workflow deliverables, step statuses, bounceCount, and defaults cleanly', () => {
    expect(relayWorkflowMappers.mapWorkflowFromWire('h1', { steps: [] })).toBeUndefined();

    const wf = relayWorkflowMappers.mapWorkflowFromWire('h1', {
      templateId: 'tpl_dev',
      gateMode: 'auto',
      status: 'waiting_approval',
      goal: 'Ship v0.6.83',
      currentStepIndex: 1,
      maxBounces: 3,
      activeRound: 2,
      steps: [
        {
          stepId: 's1',
          title: 'Build',
          agentId: 'a_fe',
          status: 'done',
          bounceCount: 1,
          lastRejectReason: 'fix lint',
          deliverables: [
            { id: 'd1', agentId: 'a_fe', agentName: 'FE', title: 'Diff', summary: 'ok', content: 'body', filePath: 'a.ts', fileName: 'a.ts', fileSize: 512, round: 2, ts: 1000 },
          ],
        },
        { stepId: 's2', title: 'Review', agentId: 'a_cr', isReviewStep: true, rejectTargetStepIndex: 0, status: 'unknown_status' },
      ],
    });

    expect(wf).toBeDefined();
    expect(wf?.gateMode).toBe('auto');
    expect(wf?.status).toBe('waiting_approval');
    expect(wf?.steps[0].agentId).toBe('h1:a_fe');
    expect(wf?.steps[0].bounceCount).toBe(1);
    expect(wf?.steps[0].lastRejectReason).toBe('fix lint');
    expect(wf?.steps[0].deliverables[0]).toMatchObject({ id: 'd1', agentId: 'h1:a_fe', filePath: 'a.ts', fileName: 'a.ts', fileSize: 512 });
    expect(wf?.steps[1].status).toBe('pending');
    expect(wf?.steps[1].isReviewStep).toBe(true);
    expect(wf?.steps[1].rejectTargetStepIndex).toBe(0);
  });

  it('maps relay checkpoints for null, non-paused, and paused with 5-item truncation', () => {
    expect(relayWorkflowMappers.mapRelayCheckpointFromWire(null)).toBeNull();
    expect(relayWorkflowMappers.mapRelayCheckpointFromWire(undefined)).toBeUndefined();
    expect(relayWorkflowMappers.mapRelayCheckpointFromWire({ status: 'active' })).toBeNull();

    const items = Array.from({ length: 7 }, (_, i) => ({ agentId: `a${i}`, agentName: `Agent ${i}`, excerpt: `msg ${i}` }));
    const cp = relayWorkflowMappers.mapRelayCheckpointFromWire({
      status: 'paused',
      roundLimit: 10,
      executedTurns: 6,
      nextContinueBonus: 8,
      pendingAgentNames: ['QA', ''],
      summaryItems: [{ agentId: '', agentName: '', excerpt: '' }, ...items],
      pausedAt: 9999,
    });

    expect(cp).toMatchObject({
      status: 'paused',
      roundLimit: 10,
      executedTurns: 6,
      nextContinueBonus: 8,
      pendingAgentNames: ['QA'],
      pausedAt: 9999,
    });
    expect(cp?.summaryItems).toHaveLength(5);
    expect(cp?.summaryItems?.[0].agentName).toBe('Agent 0');
  });

  it('maps relay approval previews with crossWorkspace and senderReadonly flags', () => {
    expect(relayWorkflowMappers.mapRelayPreviewFromWire('h1', { targetThreadId: ' ' })).toBeUndefined();

    const preview = relayWorkflowMappers.mapRelayPreviewFromWire('h1', {
      targetThreadId: 'grp-1',
      targetName: 'Release Group',
      targetType: 'group',
      crossWorkspace: true,
      targetWorkspaceName: 'Work',
      summary: 'handoff summary',
      fullContent: 'full body',
      artifactCount: 2,
      senderReadonly: true,
    });

    expect(preview).toEqual({
      targetThreadId: 'h1:grp-1',
      targetName: 'Release Group',
      targetType: 'group',
      crossWorkspace: true,
      targetWorkspaceName: 'Work',
      summary: 'handoff summary',
      fullContent: 'full body',
      artifactCount: 2,
      senderReadonly: true,
    });
  });
});
