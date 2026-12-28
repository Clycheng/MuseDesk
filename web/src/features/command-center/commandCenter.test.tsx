import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { DynamicIsland } from '@/components/DynamicIsland';
import { WorkflowPipelineBar } from '@/components/WorkflowPipelineBar';
import { CommandCenterPopover, DynamicIslandDecisionBadge } from '@/features/command-center/CommandCenterPopover';
import { deriveLivePulseSummary } from '@/features/command-center/livePulse';
import { useI18nStore } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, DraftPlanItem, Host, Thread, WorkflowState } from '@/types/musedesk';

function makeHost(id = 'h1'): Host {
  return {
    id,
    name: 'Mac Studio',
    kind: 'mac',
    os: 'macOS',
    arch: 'arm64',
    status: 'online',
    engines: {
      Claude: { logged: true, installed: true, account: 'ceo@musedesk.ai' },
    },
    usage: {
      Claude: { plan: 'Max', used: 20, reset: '2h', today: 14 },
    },
  };
}

function makeAgent(partial: Partial<Agent> & { id: string; rawId: string; name: string }): Agent {
  return {
    hostId: 'h1',
    role: 'Engineer',
    engine: 'Claude',
    grad: 0,
    workspace: '/repo/alpha',
    status: 'idle',
    ...partial,
  };
}

function makeThread(partial: Partial<Thread> & { id: string; rawId: string; name: string }): Thread {
  return {
    hostId: 'h1',
    type: 'dm',
    agentId: 'h1:a1',
    members: ['h1:a1'],
    lead: '',
    workspaceId: 'ws_alpha',
    workspace: '/repo/alpha',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
    ...partial,
  };
}

function makeDraft(partial: Partial<DraftPlanItem> & { id: string; title: string }): DraftPlanItem {
  return {
    hostId: 'h1',
    workspaceId: 'ws_alpha',
    sourceThreadId: 'dm-sec',
    payloadJson: JSON.stringify({ summary: '新建核心研发 3 人攻坚群' }),
    payloadHash: 'sha256_demo',
    status: 'pending',
    createdAt: 1700000100000,
    ...partial,
  };
}

describe('US-03M1-Web: 0-Token Live Pulse & 30s CEO Command Center', () => {
  const agentPM = makeAgent({ id: 'h1:a_pm', rawId: 'a_pm', name: '产品经理' });
  const agentDev = makeAgent({ id: 'h1:a_dev', rawId: 'a_dev', name: '后端研发', status: 'working' });
  const agentQa = makeAgent({ id: 'h1:a_qa', rawId: 'a_qa', name: '测试工程师' });

  beforeEach(() => {
    useI18nStore.setState({ locale: 'zh-CN' });
    useWorkspaceStore.setState({
      hosts: [makeHost('h1')],
      activeHostId: 'h1',
      agents: [agentPM, agentDev, agentQa],
      threads: [],
      workspaces: [{ id: 'ws_alpha', name: 'MuseDesk', rootPath: '/repo/alpha', sessionCount: 2, docCount: 1, lastActiveAt: 1 }],
      selectedWorkspaceId: 'all',
      pendingDraftsByHost: {},
      runtimeRecoveryByThread: {},
      draftActionBusyById: {},
    });
  });

  it('derives working agents with live streaming step labels and fallback cleanly (0-token)', () => {
    const dmWithWorkLog = makeThread({
      id: 'h1:dm-a_dev',
      rawId: 'dm-a_dev',
      name: '后端研发',
      agentId: 'h1:a_dev',
      typing: ['h1:a_dev'],
      messages: [
        {
          id: 'm1',
          from: 'h1:a_dev',
          text: '',
          streaming: true,
          workLog: [
            { id: 'w1', name: 'read_file', summary: '读取 router.go', status: 'done' },
            { id: 'w2', name: 'run_test', summary: '运行 go test -race', status: 'running' },
          ],
        },
      ],
    });
    const dmWithFallback = makeThread({
      id: 'h1:dm-a_qa',
      rawId: 'dm-a_qa',
      name: '测试工程师',
      agentId: 'h1:a_qa',
      typing: ['h1:a_qa'],
      messages: [],
    });

    const summary = deriveLivePulseSummary({
      threads: [dmWithWorkLog, dmWithFallback],
      agents: [agentPM, agentDev, agentQa],
      pendingDrafts: [],
      activeWorkspaceId: 'all',
    });

    expect(summary.workingAgents).toHaveLength(2);
    expect(summary.workingAgents[0]).toMatchObject({
      agentId: 'h1:a_dev',
      agentName: '后端研发',
      stepLabel: '运行 go test -race',
      threadId: 'h1:dm-a_dev',
    });
    expect(summary.workingAgents[1]).toMatchObject({
      agentId: 'h1:a_qa',
      stepLabel: '处理中',
      stepLabelEn: 'Working',
    });
    expect(summary.headlineStatus).toBe('2 位员工协同中');
  });

  it('detects both workflow and group relay handoff edges without duplicates', () => {
    const wf: WorkflowState = {
      gateMode: 'checkpoint',
      status: 'running',
      currentStepIndex: 1,
      maxBounces: 2,
      activeRound: 1,
      updatedAt: 1700000200000,
      steps: [
        { stepId: 's1', title: 'PRD 梳理', agentId: 'h1:a_pm', isReviewStep: false, status: 'done', bounceCount: 0, deliverables: [] },
        { stepId: 's2', title: '后端实现', agentId: 'h1:a_dev', isReviewStep: false, status: 'running', bounceCount: 0, deliverables: [] },
        { stepId: 's3', title: '回归测试', agentId: 'h1:a_qa', isReviewStep: true, status: 'pending', bounceCount: 0, deliverables: [] },
      ],
    };
    const wfGroup = makeThread({
      id: 'h1:g_wf',
      rawId: 'g_wf',
      type: 'group',
      name: '发布流水线群',
      members: ['h1:a_pm', 'h1:a_dev', 'h1:a_qa'],
      typing: ['h1:a_dev'],
      workflow: wf,
      messages: [{ id: 'm1', from: 'h1:a_pm', text: 'PRD 已完成，请研发接力' }],
    });

    const relayGroup = makeThread({
      id: 'h1:g_relay',
      rawId: 'g_relay',
      type: 'group',
      name: '排障接力群',
      members: ['h1:a_dev', 'h1:a_qa'],
      typing: ['h1:a_qa'],
      messages: [
        { id: 'm1', from: 'user', text: '查一下超时问题' },
        { id: 'm2', from: 'h1:a_dev', text: '已定位到锁竞争，@测试工程师 帮忙复现验证' },
      ],
    });

    const summary = deriveLivePulseSummary({
      threads: [wfGroup, relayGroup],
      agents: [agentPM, agentDev, agentQa],
      pendingDrafts: [],
    });

    expect(summary.handoffEdges).toHaveLength(2);
    expect(summary.handoffEdges[0]).toMatchObject({
      kind: 'workflow',
      fromAgentName: '产品经理',
      toAgentName: '后端研发',
      label: '后端实现',
    });
    expect(summary.handoffEdges[1]).toMatchObject({
      kind: 'group_relay',
      fromAgentName: '后端研发',
      toAgentName: '测试工程师',
    });
  });

  it('sorts proposalItems across pendingDrafts, permission approvals, awaiting_approval, stalled, and relayCheckpoint, honoring workspace isolation', () => {
    const secDm = makeThread({
      id: 'h1:dm-sec',
      rawId: 'dm-sec',
      name: '全局秘书',
      workspaceId: 'ws_alpha',
      messages: [
        {
          id: 'm_perm',
          from: 'h1:a_dev',
          text: '需要执行构建',
          ts: 1700000150000,
          approval: { kind: 'command', cmd: 'npm run deploy', done: false },
        },
      ],
    });
    const awaitGroup = makeThread({
      id: 'h1:g_await',
      rawId: 'g_await',
      type: 'group',
      name: '发版评审群',
      workspaceId: 'ws_alpha',
      runStatus: 'awaiting_approval',
      runPausedReason: '设计稿已就绪，等你拍板进入开发',
    });
    const stalledGroup = makeThread({
      id: 'h1:g_stall',
      rawId: 'g_stall',
      type: 'group',
      name: '压测攻坚群',
      workspaceId: 'ws_alpha',
      runStatus: 'stalled',
      runPausedReason: '连续两次测试失败，需调整方案',
    });
    const relayPausedGroup = makeThread({
      id: 'h1:g_pause',
      rawId: 'g_pause',
      type: 'group',
      name: '架构讨论群',
      workspaceId: 'ws_alpha',
      relayCheckpoint: {
        status: 'paused',
        roundLimit: 8,
        executedTurns: 8,
        nextContinueBonus: 8,
        pausedAt: 1700000180000,
      },
    });
    const otherWsGroup = makeThread({
      id: 'h1:g_other',
      rawId: 'g_other',
      type: 'group',
      name: '其他空间阻塞群',
      workspaceId: 'ws_beta',
      workspace: '/repo/beta',
      runStatus: 'stalled',
    });

    const olderDraft = makeDraft({ id: 'draft_old', title: '旧草案', createdAt: 1700000010000, workspaceId: 'ws_alpha' });
    const newerDraft = makeDraft({ id: 'draft_new', title: '新建增长小队草案', createdAt: 1700000090000, workspaceId: 'ws_alpha' });
    const otherWsDraft = makeDraft({ id: 'draft_beta', title: 'Beta 空间草案', createdAt: 1700000200000, workspaceId: 'ws_beta' });

    const summary = deriveLivePulseSummary({
      threads: [secDm, awaitGroup, stalledGroup, relayPausedGroup, otherWsGroup],
      agents: [agentPM, agentDev, agentQa],
      pendingDrafts: [olderDraft, newerDraft, otherWsDraft],
      activeWorkspaceId: 'ws_alpha',
    });

    expect(summary.proposalItems.map((i) => i.id)).toEqual([
      'draft:draft_new',
      'draft:draft_old',
      'perm:h1:dm-sec:m_perm',
      'await:h1:g_await',
      'stall:h1:g_stall',
      'relay:h1:g_pause',
    ]);
    expect(summary.hasUrgentDecision).toBe(true);
    expect(summary.headlineStatus).toContain('6 项待拍板');
  });

  it('renders CommandCenterPopover via SSR for active pulse, draft 1-click actions, busy lock, and empty state', () => {
    const draft = makeDraft({ id: 'd_ui_1', title: '创建上线突击群' });
    const summary = deriveLivePulseSummary({
      threads: [
        makeThread({
          id: 'h1:g_live',
          rawId: 'g_live',
          type: 'group',
          name: '上线突击群',
          typing: ['h1:a_dev'],
          runStatus: 'stalled',
          runPausedReason: '等待确认数据库迁移脚本',
          messages: [{ id: 'm1', from: 'h1:a_pm', text: '需求已确认，请研发接力' }],
        }),
      ],
      agents: [agentPM, agentDev],
      pendingDrafts: [draft],
      activeWorkspaceId: 'all',
    });

    const html = renderToStaticMarkup(
      <CommandCenterPopover
        summary={summary}
        draftActionBusyById={{}}
        hostOffline={false}
        onSelectThread={() => {}}
        onApproveDraft={() => {}}
        onRejectDraft={() => {}}
      />,
    );
    expect(html).toContain('data-testid="ceo-command-center"');
    expect(html).toContain('data-testid="command-center-handoff-edge"');
    expect(html).toContain('data-testid="command-center-working-agent"');
    expect(html).toContain('data-testid="command-center-proposal-draft"');
    expect(html).toContain('data-testid="command-center-proposal-thread"');
    expect(html).toContain('创建上线突击群');
    expect(html).toMatch(/批准执行|Approve/);
    expect(html).toMatch(/驳回|Reject/);
    expect(html).toMatch(/查看对话|View thread/);
    expect(html).toMatch(/直达拍板|Decide/);

    const busyHtml = renderToStaticMarkup(
      <CommandCenterPopover
        summary={summary}
        draftActionBusyById={{ d_ui_1: 'approving' }}
        hostOffline={false}
        onSelectThread={() => {}}
        onApproveDraft={() => {}}
        onRejectDraft={() => {}}
      />,
    );
    expect(busyHtml).toMatch(/执行中|Applying/);
    expect(busyHtml).toContain('disabled=""');

    const emptySummary = deriveLivePulseSummary({ threads: [], agents: [], pendingDrafts: [] });
    const emptyHtml = renderToStaticMarkup(
      <CommandCenterPopover
        summary={emptySummary}
        draftActionBusyById={{}}
        hostOffline={false}
        onSelectThread={() => {}}
        onApproveDraft={() => {}}
        onRejectDraft={() => {}}
      />,
    );
    expect(emptySummary.headlineStatus).toBe('全部静默就绪');
    expect(emptyHtml).toContain('data-testid="command-center-empty-proposals"');
    expect(emptyHtml).toMatch(/当前无待拍板事项，团队运转平稳|No pending decisions/);
  });

  it('renders DynamicIsland, decision badge variants, and WorkflowPipelineBar handoff light-rail via SSR', () => {
    const amberBadgeHtml = renderToStaticMarkup(<DynamicIslandDecisionBadge count={2} urgent={false} />);
    expect(amberBadgeHtml).toContain('data-testid="dynamic-island-decision-badge"');
    expect(amberBadgeHtml).toContain('bg-amber-500/25');
    expect(amberBadgeHtml).toContain('>2</span>');

    const roseBadgeHtml = renderToStaticMarkup(<DynamicIslandDecisionBadge count={1} urgent />);
    expect(roseBadgeHtml).toContain('data-testid="dynamic-island-decision-badge"');
    expect(roseBadgeHtml).toContain('bg-rose-500/25');

    const emptyBadgeHtml = renderToStaticMarkup(<DynamicIslandDecisionBadge count={0} urgent={false} />);
    expect(emptyBadgeHtml).toBe('');

    const islandHtml = renderToStaticMarkup(
      <DynamicIsland authenticated host={makeHost('h1')} agents={[agentDev]} flashText={null} />,
    );
    expect(islandHtml).toContain('后端研发');

    const wf: WorkflowState = {
      gateMode: 'checkpoint',
      status: 'running',
      currentStepIndex: 1,
      maxBounces: 2,
      activeRound: 1,
      updatedAt: 1700000200000,
      steps: [
        { stepId: 's1', title: '设计', agentId: 'h1:a_pm', isReviewStep: false, status: 'done', bounceCount: 0, deliverables: [] },
        { stepId: 's2', title: '开发', agentId: 'h1:a_dev', isReviewStep: false, status: 'running', bounceCount: 0, deliverables: [] },
        { stepId: 's3', title: '验收', agentId: 'h1:a_qa', isReviewStep: true, status: 'pending', bounceCount: 0, deliverables: [] },
      ],
    };
    const barHtml = renderToStaticMarkup(
      <WorkflowPipelineBar workflow={wf} agents={[agentPM, agentDev, agentQa]} onJumpToStep={() => {}} onToggleGateMode={() => {}} />,
    );
    expect(barHtml).toContain('data-testid="workflow-handoff-rail"');
    expect(barHtml).toContain('data-handoff-state="running"');
    expect(barHtml).toContain('animate-beam-dash');
  });

  it('blocks 1-click green approval on drafts containing destructive deletions (CR P1-3)', () => {
    const deleteDraft: DraftPlanItem = {
      id: 'draft_del_1',
      hostId: 'h1',
      workspaceId: 'ws_a',
      sourceThreadId: 'dm-sec',
      title: '清理旧成员草案',
      status: 'pending',
      payloadHash: 'hash_del',
      payloadJson: JSON.stringify({
        summary: '整理团队配置',
        deleteAgentIds: ['a_old_1', 'a_old_2'],
        deleteGroupIds: ['g_old_1'],
      }),
      createdAt: 1700000500000,
    };
    const secThread = makeThread({ id: 'h1:dm-sec', rawId: 'dm-sec', type: 'dm', workspaceId: 'ws_a', name: '全局秘书' });
    const summary = deriveLivePulseSummary({
      threads: [secThread],
      agents: [agentDev],
      pendingDrafts: [deleteDraft],
      activeWorkspaceId: 'ws_a',
      workspaces: [{ id: 'ws_a', name: '空间 A', rootPath: '/tmp/ws-a', sessionCount: 1, docCount: 0, lastActiveAt: 1 }],
      hostId: 'h1',
      locale: 'zh-CN',
    });

    expect(summary.proposalItems).toHaveLength(1);
    expect(summary.proposalItems[0]?.hasDestructiveDelete).toBe(true);
    expect(summary.proposalItems[0]?.deleteCount).toBe(3);
    expect(summary.proposalItems[0]?.tone).toBe('rose');
    expect(summary.hasUrgentDecision).toBe(true);

    const html = renderToStaticMarkup(
      <CommandCenterPopover
        summary={summary}
        draftActionBusyById={{}}
        hostOffline={false}
        onSelectThread={() => {}}
        onApproveDraft={() => {}}
        onRejectDraft={() => {}}
      />,
    );
    expect(html).toContain('data-destructive-delete="true"');
    expect(html).toContain('data-testid="command-center-delete-warning"');
    expect(html).toContain('data-testid="command-center-review-delete-btn"');
    expect(html).not.toContain('bg-emerald-500');
    expect(html).not.toMatch(/批准执行|>Approve</);
  });
});
