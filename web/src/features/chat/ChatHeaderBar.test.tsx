import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { ThreadAttentionInfo } from '@musedesk/core';
import type { Agent, Host, Thread, User } from '@/types/musedesk';
import { ChatHeaderBar, type ChatHeaderBarProps } from './ChatHeaderBar';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

const USER: User = { id: 'u1', email: 'owner@musedesk.cc', displayName: 'Owner' };
const HOST: Host = {
  id: 'h1',
  name: 'Studio Mac',
  kind: 'mac',
  os: 'macOS 15',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  engines: {
    Claude: { logged: true, installed: true, version: '1.0', account: 'owner@musedesk.cc' },
    Codex: { logged: false, installed: true, version: '0.9', account: '' },
  },
  engineCatalog: [
    { engine: 'claude', installed: true, loggedIn: true, version: '1.0' },
    { engine: 'codex', installed: true, loggedIn: false, version: '0.9' },
  ],
  usage: {},
};

const SECRETARY: Agent = {
  id: 'a_sec',
  rawId: 'a_sec',
  hostId: HOST.id,
  name: '平台秘书',
  role: '总控调度',
  engine: 'Claude',
  status: 'idle',
  grad: 0,
  workspace: '/tmp/ws',
  isPlatformAdmin: true,
};

const GROUP_THREAD: Thread = {
  id: 'g_exec',
  rawId: 'g_exec',
  hostId: HOST.id,
  type: 'group',
  name: '发布执行群',
  agentId: '',
  members: [SECRETARY.id],
  lead: SECRETARY.id,
  workspace: '/tmp/ws',
  changes: 0,
  writer: null,
  runMode: 'execution',
  typing: [],
  messages: [],
};

const DM_THREAD: Thread = {
  id: 't_sec',
  rawId: 't_sec',
  hostId: HOST.id,
  type: 'dm',
  name: SECRETARY.name,
  agentId: SECRETARY.id,
  members: [SECRETARY.id],
  lead: '',
  workspace: '/tmp/ws',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

const TIER1_ITEM: ThreadAttentionInfo = {
  threadId: GROUP_THREAD.id,
  threadType: 'group',
  workspaceId: 'ws_1',
  tier: 1,
  kind: 'approval',
  urgentRed: true,
  tier1Count: 1,
  unreadCount: 1,
  firstUnreadMessageIndex: 0,
  firstUnreadMessageId: 'm1',
  lastActivityTs: 1000,
  latestSenderId: SECRETARY.id,
};

function renderHeader(overrides: Partial<ChatHeaderBarProps> = {}): string {
  const props: ChatHeaderBarProps = {
    user: USER,
    activeHost: HOST,
    activeThread: null,
    agents: [SECRETARY],
    threads: [GROUP_THREAD, DM_THREAD],
    workspaces: [],
    topbarWorkspace: null,
    activeMemory: undefined,
    activeHandoffLoading: false,
    activeGenesis: undefined,
    showGenesisFloatingPill: false,
    flashText: null,
    wsStatus: 'connected',
    probingEngines: false,
    uiMode: 'geek',
    isSimple: false,
    notifyLevel: 'all',
    attentionSummary: {
      aggregateBadgeCount: 0,
      tier1Total: 0,
      tier1Items: [],
      unreadTotal: 0,
      replyNeededCount: 0,
    },
    hostBadgeLevel: 'none',
    aggregateBadgeToneClass: 'bg-red-500 text-white',
    visibleDocsCount: 0,
    showGitDiffEntry: false,
    memPct: 20,
    memBadgeClass: '',
    mobileMoreOpen: false,
    setMobileMoreOpen: NOOP,
    agentById: (id) => (id === SECRETARY.id ? SECRETARY : undefined),
    onOpenSidebar: NOOP,
    onOpenSettingsDrawer: NOOP,
    onOpenSettingsOrHost: NOOP,
    onJumpToAttention: NOOP,
    onOpenWizard: NOOP,
    onOpenHostDetail: NOOP,
    onOpenEngines: NOOP,
    onRefreshQuota: NOOP,
    onSelectThread: NOOP,
    onFlashOfflineSimple: NOOP,
    onChangeUIMode: NOOP,
    onChangeNotifyLevel: NOOP,
    onMarkAllRead: NOOP,
    onOpenGenesis: NOOP,
    onUpdateWorkspace: NOOP,
    onCreateWorkspace: NOOP,
    onCopyWorkspaceStyle: NOOP,
    onOpenMemory: NOOP,
    onQuickHandoff: NOOP,
    onOpenFiles: NOOP,
    onOpenDocs: NOOP,
    onOpenDiff: NOOP,
    ...overrides,
  };
  return renderToStaticMarkup(
    <MemoryRouter>
      <ChatHeaderBar {...props} />
    </MemoryRouter>,
  );
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8D: ChatHeaderBar decomposition & identity/status slot regression', () => {
  it('renders unauthenticated identity without mobile sidebar badge', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderHeader({ user: null, activeHost: null });

    expect(html).toContain('data-testid="mobile-sidebar-menu-btn"');
    expect(html).not.toContain('data-testid="mobile-sidebar-badge"');
    expect(html).toContain('远程 AI 协同工作台');
  });

  it('renders host-only identity with ready engine count, mobile badge, and geek attention pill', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderHeader({
      activeThread: null,
      hostBadgeLevel: 'tier1',
      attentionSummary: {
        aggregateBadgeCount: 3,
        tier1Total: 1,
        tier1Items: [TIER1_ITEM],
        unreadTotal: 2,
        replyNeededCount: 0,
      },
    });

    expect(html).toContain('Studio Mac');
    expect(html).toContain('已识别 1 个就绪引擎');
    expect(html).toContain('data-testid="mobile-sidebar-badge"');
    expect(html).toContain('data-badge-level="tier1"');
    expect(html).toContain('data-testid="geek-attention-pill"');
    expect(html).toContain('data-attention-kind="approval"');
  });

  it('renders group thread identity with Continuous Execution indicator', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderHeader({ activeThread: GROUP_THREAD });

    expect(html).toContain('发布执行群');
    expect(html).toContain('1 位成员 · 共用工作目录');
    expect(html).toContain('持续执行');
  });

  it('renders DM platform-admin badge and switches status slot to SimpleStatusPill in simple mode', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderHeader({
      activeThread: DM_THREAD,
      uiMode: 'simple',
      isSimple: true,
      attentionSummary: {
        aggregateBadgeCount: 1,
        tier1Total: 1,
        tier1Items: [TIER1_ITEM],
        unreadTotal: 0,
        replyNeededCount: 0,
      },
    });

    expect(html).toContain('data-testid="header-platform-admin-badge"');
    expect(html).toContain('平台总管');
    expect(html).not.toContain('平台秘书 · Admin');
    expect(html).not.toContain('data-testid="geek-attention-pill"');
  });

  it('Wave 12A P0-3: deduplicates role pill, removes Chinese-English mix, and folds language & team triggers cleanly', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderHeader({
      activeThread: { ...DM_THREAD, runStatus: 'running' },
      uiMode: 'geek',
      isSimple: false,
      mobileMoreOpen: true,
    });

    expect(html).toContain('平台总管');
    expect(html).not.toContain('平台秘书 · Admin');
    expect(html).toContain('运行中');
    expect(html).not.toContain('>Running<');
    // Role appears only in title attr + responsive subtitles, never duplicated as a title-row pill span
    expect(html).not.toContain('>总控调度</span>');
    expect(html.match(/总控调度/g)?.length).toBe(3);
    expect(html).not.toContain('data-testid="topbar-team-center-btn"');
    expect(html).toContain('data-testid="topbar-workspace-tools-btn"');
    expect(html).toContain('团队与空间');
    expect(html).toContain('data-testid="chat-header-overflow-btn"');
    expect(html).toContain('data-testid="chat-header-overflow-menu"');
    expect(html).toContain('语言');
  });
});
