import {
  compareThreadsForSidebar,
  computeHostAttentionSummary,
  computeOtherWorkspacesAttention,
  computeThreadAttention,
  extractRelayMaxTurnsFromWire,
  formatBadgeCount,
  hasActiveThreadTurn,
  mapDiagnosticsReportFromWire,
  mergeCommittedAttachments,
  reconcileCommittedUserMessages,
  resolveThreadWorkspaceId,
  shouldEnqueueThreadMessage,
  shouldShowComposerStop,
  type Thread,
  type WorkspaceInfo,
} from '@musedesk/core';
import { describe, expect, it } from 'vitest';

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: 'dm-a1',
    rawId: 'dm-a1',
    hostId: 'h1',
    type: 'dm',
    name: '助手 A',
    agentId: 'a1',
    members: [],
    lead: '',
    workspace: '/tmp/proj-a',
    workspaceId: 'ws_a',
    changes: 0,
    writer: null,
    messages: [],
    typing: [],
    ...overrides,
  };
}

describe('core wireMappers contracts', () => {
  it('maps Go DiagnosticsReport payload without losing runtime or error fields', () => {
    const mapped = mapDiagnosticsReportFromWire({
      schemaVersion: 1,
      generatedAt: '2026-12-27T16:00:00Z',
      source: 'node_live',
      nodeVersion: '0.6.6',
      os: 'darwin',
      arch: 'arm64',
      goVersion: 'go1.24.5',
      uptimeSec: 120,
      serverHost: 'musedesk.cc',
      engines: [
        {
          id: 'claude',
          displayName: 'Claude Code',
          kind: 'builtin_cli',
          installed: true,
          ready: true,
          enabled: true,
          version: '1.0.50',
        },
      ],
      runtime: {
        agentCount: 4,
        threadCount: 8,
        activeSessionCount: 2,
        evictedIdleSessions: 3,
        activeWorkflowCount: 1,
        pausedRelayCheckpoints: 1,
        sqliteSizeBytes: 65536,
        sqliteWritable: true,
      },
      recentErrors: [
        {
          ts: 1766842200000,
          component: 'orchestrator',
          code: 'timeout',
          message: 'turn timed out',
        },
      ],
    });
    expect(mapped).not.toBeNull();
    expect(mapped?.runtime.evictedIdleSessions).toBe(3);
    expect(mapped?.runtime.sqliteWritable).toBe(true);
    expect(mapped?.recentErrors).toHaveLength(1);
    expect(mapped?.recentErrors[0]?.code).toBe('timeout');
  });

  it('extracts relayMaxTurns including unlimited (-1) and ignores 0 or invalid values', () => {
    expect(extractRelayMaxTurnsFromWire({ relayMaxTurns: 15 })).toBe(15);
    expect(extractRelayMaxTurnsFromWire({ relayMaxTurns: 30 })).toBe(30);
    expect(extractRelayMaxTurnsFromWire({ relayMaxTurns: -1 })).toBe(-1);
    expect(extractRelayMaxTurnsFromWire({ maxTurns: 6 })).toBe(6);
    expect(extractRelayMaxTurnsFromWire({ relayMaxTurns: 0 })).toBeUndefined();
    expect(extractRelayMaxTurnsFromWire({ relayMaxTurns: -2 })).toBeUndefined();
    expect(extractRelayMaxTurnsFromWire({})).toBeUndefined();
  });
});

describe('core threadAttention regressions', () => {
  const workspaces: WorkspaceInfo[] = [
    { id: 'ws_a', name: '空间 A', rootPath: '/tmp/proj-a', sessionCount: 2, docCount: 1, lastActiveAt: 100 },
    { id: 'ws_b', name: '空间 B', rootPath: '/tmp/proj-b', sessionCount: 1, docCount: 0, lastActiveAt: 200 },
  ];

  it('resolves thread workspaceId by explicit id or longest matching rootPath', () => {
    expect(resolveThreadWorkspaceId(makeThread({ workspaceId: 'ws_b', workspace: '/tmp/proj-a' }), workspaces)).toBe(
      'ws_b',
    );
    expect(resolveThreadWorkspaceId(makeThread({ workspaceId: undefined, workspace: '/tmp/proj-b/sub' }), workspaces)).toBe(
      'ws_b',
    );
  });

  it('prioritizes Tier 1 pending approvals above normal unread threads and computes cross-workspace badges', () => {
    const approvalThread = makeThread({
      id: 'dm-a1',
      rawId: 'dm-a1',
      workspaceId: 'ws_a',
      messages: [
        {
          id: 'm1',
          from: 'a1',
          text: '请求执行命令',
          ts: 1000,
          approval: { reqId: 'req_1', cmd: 'git status', done: false, kind: 'command' },
        },
      ],
    });
    const unreadOtherWS = makeThread({
      id: 'dm-b1',
      rawId: 'dm-b1',
      agentId: 'b1',
      workspace: '/tmp/proj-b',
      workspaceId: 'ws_b',
      messages: [
        { id: 'm2_u', from: 'user', text: '帮我整理下周计划', ts: 1500 },
        { id: 'm2', from: 'b1', text: '已完成任务汇总', ts: 2000 },
      ],
    });

    const summary = computeHostAttentionSummary(
      [unreadOtherWS, approvalThread],
      { 'dm-b1': { countableCount: 0, lastTs: 0, updatedAt: 1 } },
      workspaces,
    );
    expect(summary.tier1Total).toBe(1);
    expect(summary.tier1Items[0]?.threadId).toBe('dm-a1');

    const sorted = [unreadOtherWS, approvalThread].sort((a, b) =>
      compareThreadsForSidebar(summary.byThreadId[a.id], summary.byThreadId[b.id], 0, 1, 'needs_me'),
    );
    expect(sorted[0]?.id).toBe('dm-a1');

    const otherAtt = computeOtherWorkspacesAttention(summary, 'ws_a');
    expect(otherAtt.count).toBeGreaterThan(0);
    expect(formatBadgeCount(120)).toBe('99+');
  });
});

describe('core threadMessageSync regressions', () => {
  it('distinguishes active turns, FIFO queue enqueue, and workflow bypass', () => {
    const idleDM = makeThread();
    const busyDM = makeThread({ typing: ['a1'] });
    const workflowGroup = makeThread({
      id: 'g_1',
      rawId: 'g_1',
      type: 'group',
      typing: ['a1'],
      workflow: {
        goal: '上线',
        gateMode: 'checkpoint',
        status: 'running',
        currentStepIndex: 0,
        maxBounces: 3,
        activeRound: 1,
        steps: [],
        updatedAt: 1,
      },
    });

    expect(hasActiveThreadTurn(idleDM)).toBe(false);
    expect(shouldEnqueueThreadMessage(idleDM, 0)).toBe(false);
    expect(shouldEnqueueThreadMessage(busyDM, 0)).toBe(true);
    expect(shouldEnqueueThreadMessage(workflowGroup, 0)).toBe(false);
    expect(shouldShowComposerStop(workflowGroup)).toBe(true);
  });

  it('reconciles committed user messages in place while preserving local previewUrl', () => {
    const merged = mergeCommittedAttachments(
      [{ id: 'att_local', name: 'shot.png', mimeType: 'image/png', previewUrl: 'blob:local-1' }],
      [{ id: 'att_srv', name: 'shot.png', mimeType: 'image/png', path: '/tmp/shot.png' }],
    );
    expect(merged?.[0]?.previewUrl).toBe('blob:local-1');
    expect(merged?.[0]?.path).toBe('/tmp/shot.png');

    const res = reconcileCommittedUserMessages(
      [
        {
          id: 'local_1',
          clientMsgId: 'cm_100',
          from: 'user',
          text: 'hello',
          ts: 100,
          attachments: [{ id: 'att_local', name: 'shot.png', mimeType: 'image/png', previewUrl: 'blob:local-1' }],
        },
      ],
      [{ clientMsgId: 'cm_100', text: 'hello' }],
      [
        {
          clientMsgId: 'cm_100',
          text: 'hello',
          ts: 500,
          attachments: [{ id: 'att_srv', name: 'shot.png', mimeType: 'image/png', path: '/tmp/shot.png' }],
        },
      ],
      600,
    );
    expect(res.nextQueue).toHaveLength(0);
    expect(res.nextMessages).toHaveLength(1);
    expect(res.nextMessages[0]?.id).toBe('local_1');
    expect(res.nextMessages[0]?.ts).toBe(500);
    expect(res.nextMessages[0]?.attachments?.[0]?.previewUrl).toBe('blob:local-1');
  });

  it('elevates awaiting_approval and stalled runStatus to Tier 1 and clears immediately on running (US-03F12)', () => {
    const awaiting = makeThread({ id: 'g_1', type: 'group', runStatus: 'awaiting_approval' });
    const awaitingInfo = computeThreadAttention(awaiting, undefined, workspaces);
    expect(awaitingInfo.tier).toBe(1);
    expect(awaitingInfo.kind).toBe('approval');

    const stalled = makeThread({ id: 'g_2', type: 'group', runStatus: 'stalled' });
    const stalledInfo = computeThreadAttention(stalled, undefined, workspaces);
    expect(stalledInfo.tier).toBe(1);
    expect(stalledInfo.kind).toBe('relay_paused');
    expect(stalledInfo.urgentRed).toBe(true);

    const resumed = makeThread({ id: 'g_1', type: 'group', runStatus: 'running' });
    const resumedInfo = computeThreadAttention(resumed, undefined, workspaces);
    expect(resumedInfo.tier).toBe(4);
    expect(resumedInfo.kind).toBe('none');
  });
});
