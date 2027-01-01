import { describe, expect, it } from 'vitest';
import type { Agent, ArchivedSession, WorkflowState } from '@/types/musedesk';
import {
  clampMentionIndex,
  formatArchiveEngineLabel,
  resolveWorkflowPromptBannerText,
  toggleCitedSession,
} from './composerPopoversLogic';

const pickZh = (zh: string, _en: string) => zh;
const pickEn = (_zh: string, en: string) => en;

const makeSession = (id: string): ArchivedSession => ({
  id, workspaceId: 'ws_1', workspacePath: '/ws', sourceEngine: 'claude',
  nativeSessionId: `ns_${id}`, sourceFile: `/ws/${id}.jsonl`, title: `Session ${id}`,
  preview: 'preview', messageCount: 2, lastActiveAt: 100,
});

const makeAgent = (id: string, name: string): Agent => ({
  id, rawId: id, hostId: 'h1', name, role: 'Dev', engine: 'Claude', workspace: '/ws', grad: 1, status: 'idle',
});

describe('composerPopoversLogic (pure Node)', () => {
  it('clamps mention index with and without mention-all and handles empty/out-of-bounds cases', () => {
    expect(clampMentionIndex(5, 2, true)).toEqual({ mentionOffset: 1, totalMentionCount: 3, clampedIndex: 2 });
    expect(clampMentionIndex(5, 2, false)).toEqual({ mentionOffset: 0, totalMentionCount: 2, clampedIndex: 1 });
    expect(clampMentionIndex(-3, 2, false)).toEqual({ mentionOffset: 0, totalMentionCount: 2, clampedIndex: 0 });
    expect(clampMentionIndex(2, 0, false)).toEqual({ mentionOffset: 0, totalMentionCount: 0, clampedIndex: 0 });
    expect(clampMentionIndex(2, 0, true)).toEqual({ mentionOffset: 1, totalMentionCount: 1, clampedIndex: 0 });
  });

  it('toggles cited sessions immutably and enforces the 3-item cap', () => {
    const s1 = makeSession('1');
    const s2 = makeSession('2');
    const s3 = makeSession('3');
    const s4 = makeSession('4');
    const list1 = toggleCitedSession([], s1);
    expect(list1.map((s) => s.id)).toEqual(['1']);
    expect(toggleCitedSession(list1, s1)).toEqual([]);
    const capped = toggleCitedSession([s1, s2, s3], s4);
    expect(capped.map((s) => s.id)).toEqual(['1', '2', '3']);
  });

  it('formats archive source engine labels', () => {
    expect(formatArchiveEngineLabel('claude')).toBe('Claude');
    expect(formatArchiveEngineLabel('codex')).toBe('Codex');
    expect(formatArchiveEngineLabel('antigravity')).toBe('Antigravity');
    expect(formatArchiveEngineLabel('other')).toBe('Antigravity');
  });

  it('resolves workflow prompt banner text for revise and supplement (explicit & fallback reject target)', () => {
    const agents = new Map([['dev', makeAgent('dev', '开发')], ['cr', makeAgent('cr', '审查')]]);
    const agentById = (id?: string) => (id ? agents.get(id) : undefined);

    const wfExplicit: WorkflowState = {
      gateMode: 'auto', status: 'running', currentStepIndex: 2, maxBounces: 3, activeRound: 1, updatedAt: 100,
      steps: [
        { stepId: 's0', title: '需求', agentId: 'pm', status: 'done', isReviewStep: false, bounceCount: 0, deliverables: [] },
        { stepId: 's1', title: '开发实现', agentId: 'dev', status: 'done', isReviewStep: false, bounceCount: 0, deliverables: [] },
        { stepId: 's2', title: '代码审查', agentId: 'cr', status: 'running', isReviewStep: true, rejectTargetStepIndex: 0, bounceCount: 1, deliverables: [] },
      ],
    };
    expect(resolveWorkflowPromptBannerText(wfExplicit, 'revise', agentById, pickZh)).toBe('正在给 审查 提修改意见，发送后重做「代码审查」');
    expect(resolveWorkflowPromptBannerText(wfExplicit, 'supplement', agentById, pickEn)).toContain('Member');

    const wfFallback: WorkflowState = {
      ...wfExplicit,
      steps: wfExplicit.steps.map((s, idx) => (idx === 2 ? { ...s, rejectTargetStepIndex: undefined } : s)),
    };
    expect(resolveWorkflowPromptBannerText(wfFallback, 'supplement', agentById, pickZh)).toContain('开发');
  });
});
