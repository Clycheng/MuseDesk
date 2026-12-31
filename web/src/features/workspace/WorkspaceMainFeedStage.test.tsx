import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import type { Agent, Host, Thread } from '@/types/musedesk';
import type { ChatFeedScrollAndJumpState } from './useChatFeedScrollAndJump';
import type { WorkspaceChatActionsState } from './useWorkspaceChatActions';
import type { WorkspaceModalsAndNavState } from './useWorkspaceModalsAndNav';
import { resolveWorkspaceFeedView, START_CMD, WorkspaceMainFeedStage } from './WorkspaceMainFeedStage';

const mockStore: Record<string, unknown> = {
  user: null, agents: [], threads: [], skills: [], wsStatus: 'connected', probingEngines: false,
  creatingGroup: false, createGroupError: null, archiveStats: null, attachmentCache: {},
  localImageCache: {}, attachmentTextCache: {}, attachmentLoading: {},
  syncServer: vi.fn(), selectThread: vi.fn(), flash: vi.fn(), sendMessage: vi.fn(),
  createAgent: vi.fn(), createGroup: vi.fn(), clearCreateGroupError: vi.fn(),
  sendRelayCheckpointAction: vi.fn(), requestAttachmentPreview: vi.fn(), openLocalImage: vi.fn(),
  openLocalFile: vi.fn(), downloadLocalFile: vi.fn(), openInlineFilePreview: vi.fn(),
  fetchThreadMemory: vi.fn(), triggerNodeUpgrade: vi.fn(), startGenesis: vi.fn(),
  confirmGenesis: vi.fn(), cancelGenesis: vi.fn(), setGenesisMinimized: vi.fn(),
};

vi.mock('@/stores/useWorkspaceStore', () => ({
  useWorkspaceStore: (selector?: (s: Record<string, unknown>) => unknown) => (selector ? selector(mockStore) : mockStore),
}));

const HOST_ONLINE: Host = {
  id: 'h1', name: 'MacBook Pro', kind: 'mac', status: 'online', os: 'darwin', arch: 'arm64', engines: {}, usage: {},
};
const HOST_OFFLINE: Host = { ...HOST_ONLINE, status: 'offline' };
const AGENT_A: Agent = {
  id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: '小研', role: '研究员', engine: 'Antigravity',
  grad: 0, status: 'idle', workspace: '/ws',
};
const DM_EMPTY: Thread = {
  id: 'h1:dm1', rawId: 'dm1', hostId: 'h1', type: 'dm', name: '小研', agentId: 'h1:a1',
  workspace: '/ws', members: ['h1:a1'], lead: 'h1:a1', changes: 0, writer: null, typing: [], messages: [],
};
const WF_GROUP_EMPTY: Thread = {
  id: 'h1:g1', rawId: 'g1', hostId: 'h1', type: 'group', name: '研报流水线', agentId: '',
  workspace: '/ws', members: ['h1:a1'], lead: 'h1:a1', changes: 0, writer: null, typing: [], messages: [],
  workflow: {
    status: 'idle', gateMode: 'checkpoint', currentStepIndex: 0, maxBounces: 3, activeRound: 1, updatedAt: 1000,
    steps: [{ stepId: 's1', title: '竞品调研', agentId: 'h1:a1', isReviewStep: false, status: 'pending', bounceCount: 0, deliverables: [] }],
  },
};
const THREAD_WITH_MSG: Thread = {
  ...DM_EMPTY,
  messages: [{ id: 'm1', from: 'user', text: 'hello', ts: 1 }],
};

describe('WorkspaceMainFeedStage & resolveWorkspaceFeedView (pure Node SSR)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => {
    setSsrLocaleOverride(null);
    mockStore.user = null;
    mockStore.agents = [];
    mockStore.threads = [];
  });

  it('resolves all 7 feed view branches deterministically', () => {
    const user = { id: 'u1', email: 'a@b.c' };
    expect(resolveWorkspaceFeedView({ user: null, activeHost: HOST_ONLINE, activeThread: null })).toBe('anonymous');
    expect(resolveWorkspaceFeedView({ user, activeHost: null, activeThread: null })).toBe('onboarding');
    expect(resolveWorkspaceFeedView({ user, activeHost: HOST_OFFLINE, activeThread: null })).toBe('offline-host');
    expect(resolveWorkspaceFeedView({ user, activeHost: HOST_ONLINE, activeThread: null })).toBe('online-empty-host');
    expect(resolveWorkspaceFeedView({ user, activeHost: HOST_ONLINE, activeThread: DM_EMPTY, activeDmAgent: AGENT_A })).toBe('empty-dm');
    expect(resolveWorkspaceFeedView({ user, activeHost: HOST_ONLINE, activeThread: WF_GROUP_EMPTY })).toBe('empty-workflow-group');
    expect(resolveWorkspaceFeedView({ user, activeHost: HOST_ONLINE, activeThread: THREAD_WITH_MSG, activeDmAgent: AGENT_A })).toBe('message-feed');
  });

  it('renders offline start command and empty workflow welcome via SSR', () => {
    mockStore.user = { id: 'u1', email: 'owner@musedesk.cc', displayName: 'Owner' };
    mockStore.agents = [AGENT_A];
    mockStore.threads = [WF_GROUP_EMPTY];
    const scroll = {} as unknown as ChatFeedScrollAndJumpState;
    const chat = { setInput: vi.fn(), textareaRef: { current: null } } as unknown as WorkspaceChatActionsState;

    const offlineNav = {
      activeHost: HOST_OFFLINE, activeThread: null, activeDmAgent: undefined,
      uiMode: 'geek', isSimple: false, copiedStart: false, setHostModal: vi.fn(),
    } as unknown as WorkspaceModalsAndNavState;
    const offlineHtml = renderToStaticMarkup(
      <WorkspaceMainFeedStage nav={offlineNav} scroll={scroll} chat={chat} onChangeUIMode={vi.fn()} onCopyStart={vi.fn()} />,
    );
    expect(offlineHtml).toContain(START_CMD);

    const wfNav = {
      activeHost: HOST_ONLINE, activeThread: WF_GROUP_EMPTY, activeDmAgent: undefined,
      uiMode: 'geek', isSimple: false,
    } as unknown as WorkspaceModalsAndNavState;
    const wfHtml = renderToStaticMarkup(
      <WorkspaceMainFeedStage nav={wfNav} scroll={scroll} chat={chat} onChangeUIMode={vi.fn()} onCopyStart={vi.fn()} />,
    );
    expect(wfHtml).toContain('研报流水线');
    expect(wfHtml).toContain('竞品调研');
  });
});
