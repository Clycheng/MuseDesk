import { describe, expect, it } from 'vitest';
import type { Agent, DraftPlanItem, Thread, WorkspaceInfo } from '@/types/musedesk';
import { deriveLivePulseSummary } from './livePulse';
import { clip, extractDraftMeta, extractStepLabel, latestTs, matchesScope, resolveWsLabel } from './livePulseTypes';

const WORKSPACES: WorkspaceInfo[] = [
  { id: 'ws_alpha', name: 'Alpha 项目', rootPath: '/code/alpha', allowedRoots: ['/code/alpha'], defaultEngine: 'Claude', gitAuthorName: '', gitAuthorEmail: '', accentColor: '#007aff', sessionCount: 1, docCount: 0, lastActiveAt: 1 },
];

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: 'h1:t1', rawId: 't1', hostId: 'h1', type: 'dm', name: '研发助手', agentId: 'h1:a1',
    members: ['h1:a1'], lead: 'h1:a1', workspace: '/code/alpha', workspaceId: 'ws_alpha',
    changes: 0, writer: null, typing: [], messages: [], ...overrides,
  };
}

describe('livePulseTypes & deriveLivePulseSummary helpers', () => {
  it('enforces workspace isolation in matchesScope and resolves workspace labels', () => {
    expect(matchesScope('all', undefined, '/code/x', 'ws_x')).toBe(true);
    expect(matchesScope('ws_general', undefined, undefined, '')).toBe(true);
    expect(matchesScope('ws_general', undefined, undefined, 'ws_alpha')).toBe(false);
    expect(matchesScope('ws_alpha', undefined, undefined, 'ws_alpha')).toBe(true);
    expect(matchesScope('ws_alpha', WORKSPACES, '/code/alpha/sub', undefined)).toBe(true);
    expect(matchesScope('ws_alpha', WORKSPACES, '/code/beta', 'ws_beta')).toBe(false);

    expect(resolveWsLabel('', WORKSPACES)).toBe('');
    expect(resolveWsLabel('ws_alpha', WORKSPACES)).toBe('Alpha 项目');
    expect(resolveWsLabel('ws_general', WORKSPACES)).toBe('通用空间');
    expect(resolveWsLabel('ws_custom', WORKSPACES)).toBe('ws_custom');
    expect(clip('  hello   world  ', 8)).toBe('hello w…');
  });

  it('extracts destructive delete counts and falls back safely on invalid draft JSON', () => {
    expect(extractDraftMeta({ title: '默认草案', payloadJson: '{bad' })).toEqual({ summary: '默认草案', deleteCount: 0 });
    expect(
      extractDraftMeta({
        title: '旧标题',
        payloadJson: JSON.stringify({
          summary: '清理过期员工和群',
          deleteAgents: [{ id: 'a1' }],
          deleteAgentIds: ['a1', 'a2'],
          deleteGroups: [{ id: 'g1' }, { id: 'g2' }],
          deleteGroupIds: ['g1'],
        }),
      }),
    ).toEqual({ summary: '清理过期员工和群', deleteCount: 4 });
  });

  it('extracts step labels with workLog > steps > workflow priority and falls back in latestTs', () => {
    const ids = new Set(['h1:a1']);
    const tWorkLog = makeThread({
      messages: [{ id: 'm1', from: 'h1:a1', text: '', streaming: true, workLog: [{ id: 'w1', name: 'Read', summary: '读取配置', status: 'done', ts: 1 }, { id: 'w2', name: 'Test', summary: '执行回归测试', status: 'running', ts: 2 }] }],
    });
    expect(extractStepLabel(tWorkLog, ids)).toBe('执行回归测试');

    const tSteps = makeThread({
      messages: [{ id: 'm2', from: 'h1:a1', text: '', streaming: true, steps: '步骤一\n步骤二：生成报告' }],
    });
    expect(extractStepLabel(tSteps, ids)).toBe('步骤二：生成报告');

    const tWorkflow = makeThread({
      workflow: { gateMode: 'auto', status: 'running', currentStepIndex: 0, maxBounces: 3, activeRound: 1, steps: [{ stepId: 's1', title: '代码审查阶段', agentId: 'h1:a1', status: 'running', isReviewStep: false, bounceCount: 0, deliverables: [] }], updatedAt: 555 },
    });
    expect(extractStepLabel(tWorkflow, ids)).toBe('代码审查阶段');
    expect(latestTs(tWorkflow)).toBe(555);
    expect(latestTs(makeThread({ relayCheckpoint: { status: 'paused', executedTurns: 3, roundLimit: 6, nextContinueBonus: 3, pausedAt: 777 } }))).toBe(777);
  });

  it('isolates hosts, marks destructive drafts as rose, and formats zh/en headlines', () => {
    const agents: Agent[] = [
      { id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: '前端', role: 'UI', engine: 'Claude', grad: 1, workspace: '/code/alpha', status: 'working' },
      { id: 'h2:a2', rawId: 'a2', hostId: 'h2', name: '异机助手', role: 'Ops', engine: 'Codex', grad: 2, workspace: '/code/alpha', status: 'working' },
    ];
    const drafts: DraftPlanItem[] = [
      { id: 'd1', hostId: 'h1', title: '删人草案', status: 'pending', workspaceId: 'ws_alpha', payloadJson: JSON.stringify({ deleteAgentIds: ['a9'] }), createdAt: 100 } as DraftPlanItem,
      { id: 'd2', hostId: 'h2', title: '异机草案', status: 'pending', workspaceId: 'ws_alpha', payloadJson: '{}', createdAt: 200 } as DraftPlanItem,
    ];
    const zh = deriveLivePulseSummary({ threads: [makeThread()], agents, pendingDrafts: drafts, hostId: 'h1', workspaces: WORKSPACES, locale: 'zh-CN' });
    expect(zh.workingAgents).toHaveLength(1);
    expect(zh.proposalItems).toHaveLength(1);
    expect(zh.proposalItems[0].tone).toBe('rose');
    expect(zh.hasUrgentDecision).toBe(true);
    expect(zh.headlineStatus).toBe('1 位员工协同中 · 1 项待拍板');

    const en = deriveLivePulseSummary({ threads: [makeThread()], agents, pendingDrafts: drafts, hostId: 'h1', workspaces: WORKSPACES, locale: 'en-US' });
    expect(en.headlineStatus).toBe('1 active · 1 awaiting decision');
  });
});
