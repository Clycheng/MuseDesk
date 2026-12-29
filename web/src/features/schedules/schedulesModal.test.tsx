import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';

const mockStoreState = vi.hoisted(() => ({
  activeHostId: 'h1',
  selectedWorkspaceId: 'ws_alpha',
  activeThreadId: 'h1:dm-a1' as string | null,
  workspaces: [] as WorkspaceInfo[],
  hosts: [] as Host[],
}));

vi.mock('@/stores/useWorkspaceStore', () => ({
  useWorkspaceStore: (selector: (s: typeof mockStoreState) => unknown) => selector(mockStoreState),
}));

import { canDispatchScheduleRunNow, SchedulesModal } from '@/components/SchedulesModal';
import { hostWS } from '@/lib/ws';
import { ScheduleCard } from './ScheduleCard';
import { ScheduleEditorForm } from './ScheduleEditorForm';
import {
  filterSchedulesByWorkspace,
  filterThreadsByWorkspace,
  formatScheduleCountdown,
  type ScheduleItem,
  validateClientCronMinInterval,
} from './scheduleHelpers';

function makeHost(accessRole: 'owner' | 'member' = 'owner'): Host {
  return {
    id: 'h1',
    name: 'Dev Mac',
    kind: 'mac',
    os: 'darwin',
    arch: 'arm64',
    status: 'online',
    accessRole,
    engines: { Claude: { installed: true, logged: true, account: 'owner' } },
    usage: {},
  };
}

const WORKSPACES: WorkspaceInfo[] = [
  { id: 'ws_alpha', name: 'Alpha 空间', rootPath: '/ws/alpha', accentColor: '#10b981', sessionCount: 1, docCount: 0, lastActiveAt: 1 },
  { id: 'ws_beta', name: 'Beta 空间', rootPath: '/ws/beta', accentColor: '#f59e0b', sessionCount: 1, docCount: 0, lastActiveAt: 1 },
];

const THREADS: Thread[] = [
  {
    id: 'h1:dm-a1', rawId: 'dm-a1', hostId: 'h1', type: 'dm', name: 'Alpha 巡检员',
    agentId: 'a1', members: ['a1'], lead: '', workspace: '/ws/alpha', workspaceId: 'ws_alpha',
    writer: null, typing: [], messages: [], changes: 0,
  },
  {
    id: 'h1:grp_beta', rawId: 'grp_beta', hostId: 'h1', type: 'group', name: 'Beta 交付群',
    agentId: '', members: ['a2'], lead: 'a2', workspace: '/ws/beta', workspaceId: 'ws_beta',
    writer: null, typing: [], messages: [], changes: 0,
  },
];

const AGENTS: Agent[] = [
  { id: 'a1', rawId: 'a1', hostId: 'h1', name: 'Alpha 巡检员', role: '运维', engine: 'Claude', workspace: '/ws/alpha', grad: 0, status: 'idle', permissionMode: 'ask' },
  { id: 'a2', rawId: 'a2', hostId: 'h1', name: 'Beta 研发', role: '研发', engine: 'Claude', workspace: '/ws/beta', grad: 1, status: 'idle', permissionMode: 'ask' },
];

function makeSchedule(overrides: Partial<ScheduleItem>): ScheduleItem {
  return {
    id: 'sch_1', name: '巡检', threadId: 'dm-a1', workspaceId: 'ws_alpha', prompt: 'check',
    kind: 'cron', cronExpr: '*/15 * * * *', runAtMs: 0, enabled: true, fallbackEngine: true,
    notifyChannels: true, nextRunMs: Date.now() + 12 * 60_000, lastRunMs: Date.now() - 60_000,
    lastStatus: 'ok', lastSummary: '服务健康', runCount: 3, createdAt: 1, updatedAt: 1,
    ...overrides,
  };
}

describe('US-03N4 workspace-isolated schedules, >=5m cron guard & member isolation (AC-2)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockStoreState.activeHostId = 'h1';
    mockStoreState.selectedWorkspaceId = 'ws_alpha';
    mockStoreState.activeThreadId = 'h1:dm-a1';
    mockStoreState.workspaces = WORKSPACES;
    mockStoreState.hosts = [makeHost('owner')];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('strictly isolates schedules and target thread dropdown to the current workspace', () => {
    const schAlpha = makeSchedule({ id: 'sch_a', name: 'Alpha 早报', threadId: 'dm-a1', workspaceId: 'ws_alpha' });
    const schBeta = makeSchedule({ id: 'sch_b', name: 'Beta 巡检', threadId: 'grp_beta', workspaceId: 'ws_beta' });
    const schFallback = makeSchedule({ id: 'sch_fb', name: '无WS标签回退', threadId: 'dm-a1', workspaceId: undefined });

    const visibleAlpha = filterSchedulesByWorkspace([schAlpha, schBeta, schFallback], 'ws_alpha', THREADS, WORKSPACES);
    expect(visibleAlpha.map((s) => s.id)).toEqual(['sch_a', 'sch_fb']);

    const visibleBeta = filterSchedulesByWorkspace([schAlpha, schBeta, schFallback], 'ws_beta', THREADS, WORKSPACES);
    expect(visibleBeta.map((s) => s.id)).toEqual(['sch_b']);

    const alphaThreads = filterThreadsByWorkspace(THREADS, 'ws_alpha', WORKSPACES);
    expect(alphaThreads.map((t) => t.rawId)).toEqual(['dm-a1']);
  });

  it('validates >= 5m cron interval in real time, aligns Vixie OR + 4y leap-day rules, disables Save on */2, and enables Save on */15', () => {
    expect(validateClientCronMinInterval('* * * * *').ok).toBe(false);
    expect(validateClientCronMinInterval('*/2 * * * *').ok).toBe(false);
    expect(validateClientCronMinInterval('*/4 * * * *').ok).toBe(false);
    expect(validateClientCronMinInterval('0,59 * * * *').ok).toBe(false);
    expect(validateClientCronMinInterval('*/5 * * * *').ok).toBe(true);
    expect(validateClientCronMinInterval('*/15 * * * *').ok).toBe(true);
    // Wave 6B P2-2: Vixie OR semantics (1st of month OR Monday) + 4-year leap-day window (Feb 29)
    expect(validateClientCronMinInterval('0 9 1 * 1').ok).toBe(true);
    expect(validateClientCronMinInterval('*/2 * 1 * 1').ok).toBe(false);
    expect(validateClientCronMinInterval('0 9 29 2 *').ok).toBe(true);
    expect(validateClientCronMinInterval('0 9 31 2 *').ok).toBe(false);

    const noop = () => {};
    const badHtml = renderToStaticMarkup(
      <ScheduleEditorForm
        editId="" name="高频测试" threadId="dm-a1" kind="cron" cronExpr="*/2 * * * *" runAtStr=""
        prompt="巡检" enabled fallbackEngine notifyChannels saving={false}
        scopedThreads={filterThreadsByWorkspace(THREADS, 'ws_alpha', WORKSPACES)} agents={AGENTS}
        onNameChange={noop} onThreadIdChange={noop} onKindChange={noop} onCronExprChange={noop}
        onRunAtStrChange={noop} onPromptChange={noop} onFallbackEngineChange={noop}
        onNotifyChannelsChange={noop} onApplyTemplate={noop} onCancel={noop} onSubmit={noop}
      />,
    );
    expect(badHtml).toContain('data-testid="schedule-cron-error"');
    expect(badHtml).toContain('disabled=""');
    expect(badHtml).toContain('Alpha 巡检员');
    expect(badHtml).not.toContain('Beta 交付群');

    const okHtml = renderToStaticMarkup(
      <ScheduleEditorForm
        editId="" name="正常任务" threadId="dm-a1" kind="cron" cronExpr="*/15 * * * *" runAtStr=""
        prompt="巡检" enabled fallbackEngine notifyChannels saving={false}
        scopedThreads={filterThreadsByWorkspace(THREADS, 'ws_alpha', WORKSPACES)} agents={AGENTS}
        onNameChange={noop} onThreadIdChange={noop} onKindChange={noop} onCronExprChange={noop}
        onRunAtStrChange={noop} onPromptChange={noop} onFallbackEngineChange={noop}
        onNotifyChannelsChange={noop} onApplyTemplate={noop} onCancel={noop} onSubmit={noop}
      />,
    );
    expect(okHtml).not.toContain('data-testid="schedule-cron-error"');
    expect(okHtml).not.toContain('disabled=""');
  });

  it('renders countdown on ScheduleCard and blocks duplicate runNow clicks when pending or running', () => {
    const now = Date.UTC(2026, 11, 29, 10, 0, 0);
    const item = makeSchedule({ id: 'sch_cd', nextRunMs: now + 12 * 60_000, lastStatus: 'ok' });
    expect(formatScheduleCountdown(item.nextRunMs, now, true)).toContain('12 分钟后');

    expect(canDispatchScheduleRunNow(item, new Set())).toBe(true);
    expect(canDispatchScheduleRunNow(item, new Set(['sch_cd']))).toBe(false);
    expect(canDispatchScheduleRunNow({ ...item, lastStatus: 'running' }, new Set())).toBe(false);

    const noop = () => {};
    const lockedHtml = renderToStaticMarkup(
      <ScheduleCard item={item} targetLabel="Alpha 巡检员" isPendingRun nowMs={now} onRunNow={noop} onEdit={noop} onToggle={noop} onDelete={noop} />,
    );
    expect(lockedHtml).toContain('data-testid="schedule-countdown-sch_cd"');
    expect(lockedHtml).toContain('disabled=""');
  });

  it('hides SchedulesModal completely for member hosts with zero schedules.list requests and avoids pick dependency loop', async () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);

    // Owner host renders modal with current workspace badge
    const ownerHtml = renderToStaticMarkup(
      <SchedulesModal open onClose={() => {}} threads={THREADS} agents={AGENTS} />,
    );
    expect(ownerHtml).toContain('data-testid="schedules-modal"');
    expect(ownerHtml).toContain('Alpha 空间');

    // Member host renders empty string with zero schedules.list requests
    mockStoreState.hosts = [makeHost('member')];
    const memberHtml = renderToStaticMarkup(
      <SchedulesModal open onClose={() => {}} threads={THREADS} agents={AGENTS} />,
    );
    expect(memberHtml).toBe('');
    expect(sendSpy).not.toHaveBeenCalled();

    // Verify SchedulesModal main WS useEffect no longer depends on unstable `pick` reference
    const fs = await import('node:fs');
    const path = await import('node:path');
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/components/SchedulesModal.tsx'), 'utf8');
    expect(src).toContain('pickRef.current = pick');
    expect(src).toContain('}, [open]);');
    expect(src).not.toContain('}, [open, pick]);');
  });
});
