import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { ThreadAttentionInfo } from '@musedesk/core';
import type { Agent, Host, Thread } from '@/types/musedesk';
import {
  SidebarGeekLists,
  type GeekAgentSidebarItem,
  type SidebarGeekListsProps,
} from './SidebarGeekLists';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

const HOST: Host = {
  id: 'h1',
  name: 'Dev Mac',
  kind: 'mac',
  os: 'macOS 15',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  engines: {
    Claude: { logged: true, installed: true, version: '1.0', account: 'dev@musedesk.cc' },
  },
  usage: {},
};

function makeAgent(id: string, name: string, extra: Partial<Agent> = {}): Agent {
  return {
    id,
    rawId: id,
    hostId: HOST.id,
    name,
    role: '工程师',
    engine: 'Claude',
    status: 'idle',
    grad: 0,
    workspace: '/tmp/ws',
    ...extra,
  };
}

function makeDm(id: string, agentId: string, name: string): Thread {
  return {
    id,
    rawId: id,
    hostId: HOST.id,
    type: 'dm',
    name,
    agentId,
    members: [agentId],
    lead: '',
    workspace: '/tmp/ws',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
  };
}

function makeGroup(id: string, name: string, members: string[]): Thread {
  return {
    id,
    rawId: id,
    hostId: HOST.id,
    type: 'group',
    name,
    agentId: '',
    members,
    lead: members[0] ?? '',
    workspace: '/tmp/ws',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
  };
}

function renderLists(overrides: Partial<SidebarGeekListsProps> = {}): string {
  const props: SidebarGeekListsProps = {
    activeHost: HOST,
    activeThreadId: null,
    sidebarFilter: 'all',
    scopedNeedsMeStats: { count: 0, hasTier1: false, unreadCount: 0, unreadThreadIds: [] },
    sortedGeekGroups: [],
    sortedGeekAgents: [],
    attentionByThreadId: {},
    pinnedIds: [],
    pinnedSet: new Set<string>(),
    dismissedPinIds: [],
    search: '',
    agentById: () => undefined,
    dmOf: () => undefined,
    lastText: () => '最近消息',
    dmPreviewText: () => '预览摘要',
    onSelectThread: NOOP,
    onTogglePin: NOOP,
    onCloseSidebar: NOOP,
    onChangeFilter: NOOP,
    onMarkThreadRead: NOOP,
    onMarkThreadsRead: () => 0,
    onFlash: NOOP,
    ...overrides,
  };
  return renderToStaticMarkup(<SidebarGeekLists {...props} />);
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8D: SidebarGeekLists decomposition & pure-Node rendering', () => {
  it('renders pinned section with default secretary pin, group row, and agent row test anchors', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const secretary = makeAgent('a_sec', '平台秘书', { isPlatformAdmin: true, role: '总控调度' });
    const dev = makeAgent('a_dev', '前端工程师', { role: 'React / Vite' });
    const secDm = makeDm('t_sec', secretary.id, secretary.name);
    const devDm = makeDm('t_dev', dev.id, dev.name);
    const group = makeGroup('g_core', '核心研发群', [secretary.id, dev.id]);
    const agentMap = new Map<string, Agent>([
      [secretary.id, secretary],
      [dev.id, dev],
    ]);
    const approvalInfo: ThreadAttentionInfo = {
      threadId: group.id,
      threadType: 'group',
      workspaceId: 'ws_1',
      tier: 1,
      kind: 'approval',
      urgentRed: true,
      tier1Count: 1,
      unreadCount: 2,
      firstUnreadMessageIndex: 0,
      firstUnreadMessageId: 'm1',
      lastActivityTs: 1000,
      latestSenderId: dev.id,
    };

    const html = renderLists({
      activeThreadId: devDm.id,
      sortedGeekGroups: [group],
      sortedGeekAgents: [
        { a: secretary, dm: secDm, order: 0, info: undefined },
        { a: dev, dm: devDm, order: 1, info: undefined },
      ],
      attentionByThreadId: { [group.id]: approvalInfo },
      agentById: (id) => agentMap.get(id),
    });

    expect(html).toContain('data-testid="sidebar-pinned-section"');
    expect(html).toContain(`data-thread-id="${secDm.id}"`);
    expect(html).toContain(`data-thread-id="${group.id}"`);
    expect(html).toContain(`data-thread-id="${devDm.id}"`);
    expect(html).toContain('核心研发群');
    expect(html).toContain('前端工程师');
    expect(html).toContain('待确认');
  });

  it('renders SidebarNeedsMeEmpty when needs_me filter has no matching items', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderLists({
      sidebarFilter: 'needs_me',
      scopedNeedsMeStats: { count: 0, hasTier1: false, unreadCount: 3, unreadThreadIds: ['t1'] },
    });

    expect(html).not.toContain('data-testid="sidebar-pinned-section"');
    expect(html).toContain('全部');
  });

  it('folds regular agents beyond 8 items and renders fold toggle button', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const items: GeekAgentSidebarItem[] = Array.from({ length: 10 }, (_, idx) => {
      const a = makeAgent(`a_${idx}`, `成员${idx}`);
      return { a, dm: makeDm(`t_${idx}`, a.id, a.name), order: idx, info: undefined };
    });

    const html = renderLists({ sortedGeekAgents: items });

    expect(html).toContain('data-thread-id="t_0"');
    expect(html).toContain('data-thread-id="t_7"');
    expect(html).not.toContain('data-thread-id="t_9"');
    expect(html).toContain('展开其余');
  });
});
