import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN' as const,
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: (props: Record<string, unknown>) => ({ $$typeof: Symbol.for('react.transitional.element'), type: 'div', key: null, props }),
  },
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()],
    useRef: (initial: unknown) => ({ current: initial }),
    useMemo: <T,>(fn: () => T) => fn(),
    useCallback: <T,>(fn: T) => fn,
    useEffect: () => {},
  };
});

const mockStoreState = {
  loadingOlderByThread: {} as Record<string, boolean>,
  fetchThreadMessages: vi.fn(),
  runtimeRecoveryByThread: {} as Record<string, unknown>,
  sendRuntimeResume: vi.fn(),
  clearRuntimeStall: vi.fn(),
  switchGroupToExecutionAndContinue: vi.fn(),
  pendingDraftsByHost: {} as Record<string, unknown[]>,
  draftActionBusyById: {} as Record<string, boolean>,
  approveDraftPlan: vi.fn(),
  rejectDraftPlan: vi.fn(),
};

vi.mock('@/stores/useWorkspaceStore', () => ({
  useWorkspaceStore: <T,>(selector: (s: typeof mockStoreState) => T) => selector(mockStoreState),
}));

import { ChatMessageFeed, type ChatMessageFeedProps } from '@/features/chat/ChatMessageFeed';
import type { Agent, ChatMessage, Host, Thread, WorkflowState } from '@/types/musedesk';

type AnyEl = ReactElement<Record<string, unknown>>;

function expand(node: ReactNode): ReactNode {
  if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return node;
  if (Array.isArray(node)) return node.map(expand);
  if (!isValidElement(node)) return node;
  const el = node as AnyEl;
  if (typeof el.type === 'function') {
    const rendered = (el.type as (p: Record<string, unknown>) => ReactNode)(el.props);
    return expand(rendered);
  }
  const children = el.props?.children as ReactNode;
  return children !== undefined ? { ...el, props: { ...el.props, children: expand(children) } } : el;
}

function findAll(node: ReactNode, pred: (el: AnyEl) => boolean): AnyEl[] {
  const out: AnyEl[] = [];
  const walk = (n: ReactNode) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    if (isValidElement(n)) {
      const el = n as AnyEl;
      if (pred(el)) out.push(el);
      if (el.props?.children !== undefined) walk(el.props.children as ReactNode);
    }
  };
  walk(node);
  return out;
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node as AnyEl).props?.children as ReactNode);
  return '';
}

const OWNER_HOST: Host = {
  id: 'h1',
  name: 'Dev Mac',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  engines: {},
  usage: {},
};

const SHARED_HOST: Host = { ...OWNER_HOST, id: 'h2', accessRole: 'member' };

const AGENT_A: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: '前端工程师',
  role: 'Frontend',
  engine: 'codex',
  grad: 0,
  status: 'idle',
  workspace: '/tmp/ws',
};

function makeThread(messages: ChatMessage[], extra: Partial<Thread> = {}): Thread {
  return {
    id: 'h1:g1',
    rawId: 'g1',
    hostId: 'h1',
    type: 'group',
    name: '项目群',
    agentId: '',
    members: [AGENT_A.id],
    lead: AGENT_A.id,
    workspace: '/tmp/ws',
    changes: 0,
    writer: null,
    typing: [],
    messages,
    ...extra,
  };
}

function makeBaseProps(overrides: Partial<ChatMessageFeedProps> = {}): ChatMessageFeedProps {
  const activeThread = overrides.activeThread ?? makeThread([]);
  return {
    activeHost: OWNER_HOST,
    activeThread,
    agents: [AGENT_A],
    hostAgents: [AGENT_A],
    threads: [activeThread],
    uiMode: 'geek',
    isSimple: false,
    sessionDividerAnchor: null,
    highlightedStepId: null,
    expandedApprovals: {},
    setExpandedApprovals: vi.fn(),
    attachmentCache: {},
    attachmentTextCache: {},
    attachmentLoading: {},
    agentById: (id) => (id === AGENT_A.id ? AGENT_A : undefined),
    isHiddenCompletedApproval: () => false,
    onRequestAttachmentPreview: vi.fn(),
    onOpenLightbox: vi.fn(),
    onOpenInlineFilePreview: vi.fn(),
    onOpenLocalImage: vi.fn(),
    onOpenLocalFile: vi.fn(),
    onDownloadLocalFile: vi.fn(),
    onOpenMemory: vi.fn(),
    onPinConstraint: vi.fn(),
    onJumpThread: vi.fn(),
    onJumpToAttentionThread: vi.fn(),
    onSwitchToGeek: vi.fn(),
    onAnswerPermission: vi.fn(),
    onWorkflowAction: vi.fn(),
    onSetWorkflowPromptMode: vi.fn(),
    onRelayCheckpointAction: vi.fn(),
    ...overrides,
  };
}

function renderFeed(props: ChatMessageFeedProps): ReactNode {
  return expand(<ChatMessageFeed {...props} />);
}

describe('ChatMessageFeed (pure Node Vitest)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    mockStoreState.loadingOlderByThread = {};
    mockStoreState.fetchThreadMessages = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    mockStoreState.loadingOlderByThread = {};
  });

  it('renders all 6 data-testids, routes file-ref clicks, handles pin-constraint visibility, and loads older messages by oldestDbId', () => {
    const fetchSpy = vi.fn();
    mockStoreState.fetchThreadMessages = fetchSpy;

    const onOpenLocalImage = vi.fn();
    const onOpenLocalFile = vi.fn();
    const onPinConstraint = vi.fn();

    const messages: ChatMessage[] = [
      { id: 'sys_tools', dbId: 101, from: 'system', text: '当前模型不支持工具调用，已降级为纯文本模式', ts: 1000 },
      {
        id: 'u_msg_1',
        dbId: 102,
        from: 'user',
        senderRole: 'member',
        senderName: '小明',
        clientMsgId: 'cid-99',
        text: '[引用本机文件]\n- design.png (`/tmp/design.png`)\n- spec.md (`/tmp/spec.md`)\n\n请 @前端工程师 核对',
        ts: 2000,
      },
    ];

    const autoFollowRef = { current: true };
    const props = makeBaseProps({
      activeThread: makeThread(messages, { hasMoreBefore: true }),
      sessionDividerAnchor: { threadId: 'h1:g1', firstUnreadMsgId: 'u_msg_1' },
      autoFollowRef,
      onOpenLocalImage,
      onOpenLocalFile,
      onPinConstraint,
    });

    const tree = renderFeed(props);
    const byTestId = (id: string) => findAll(tree, (el) => el.props['data-testid'] === id);

    expect(byTestId('load-older-messages-btn')).toHaveLength(1);
    expect(byTestId('tools-degraded-notice')).toHaveLength(1);
    expect(byTestId('new-messages-divider')).toHaveLength(1);
    expect(byTestId('user-sender-badge')).toHaveLength(1);

    const userRow = byTestId('chat-user-message')[0];
    expect(userRow).toBeDefined();
    expect(userRow.props['data-message-id']).toBe('u_msg_1');
    expect(userRow.props['data-message-db-id']).toBe(102);
    expect(userRow.props['data-sender-role']).toBe('member');
    expect(userRow.props['data-client-msg-id']).toBe('cid-99');

    const pills = byTestId('message-file-ref-pill');
    expect(pills).toHaveLength(2);
    (pills[0].props.onClick as () => void)();
    (pills[1].props.onClick as () => void)();
    expect(onOpenLocalImage).toHaveBeenCalledWith('/tmp/design.png');
    expect(onOpenLocalFile).toHaveBeenCalledWith('/tmp/spec.md');

    const pinBtn = findAll(tree, (el) => el.type === 'button' && textOf(el).includes('固定记忆'))[0];
    expect(pinBtn).toBeDefined();
    (pinBtn.props.onClick as () => void)();
    expect(onPinConstraint).toHaveBeenCalledWith('请 @前端工程师 核对');

    (byTestId('load-older-messages-btn')[0].props.onClick as () => void)();
    expect(autoFollowRef.current).toBe(false);
    expect(fetchSpy).toHaveBeenCalledWith('h1:g1', { beforeId: 101, limit: 10 });

    // Without dbId (oldestDbId === 0), clicking load-older twice must NOT lock inFlightServerRef for 8s (P1-2)
    const noDbTree = renderFeed(
      makeBaseProps({
        activeThread: makeThread([{ id: 'local_1', from: 'user', text: 'hi', ts: 1 }], { hasMoreBefore: true }),
        autoFollowRef: { current: true },
      }),
    );
    const noDbBtn = findAll(noDbTree, (el) => el.props['data-testid'] === 'load-older-messages-btn')[0];
    (noDbBtn.props.onClick as () => void)();
    (noDbBtn.props.onClick as () => void)();
    expect(fetchSpy).toHaveBeenCalledWith('h1:g1', { limit: 10 });

    const simpleTree = renderFeed({ ...props, isSimple: true, uiMode: 'simple' });
    expect(findAll(simpleTree, (el) => el.type === 'button' && textOf(el).includes('固定记忆'))).toHaveLength(0);

    const sharedTree = renderFeed({ ...props, activeHost: SHARED_HOST, isSimple: false, uiMode: 'geek' });
    expect(findAll(sharedTree, (el) => el.type === 'button' && textOf(el).includes('固定记忆'))).toHaveLength(0);
  });

  it('marks trailing relay-paused pill as active red and clears red state after a follow-up user message', () => {
    const relayPauseMsg: ChatMessage = {
      id: 'sys_pause_1',
      from: 'system',
      errorCode: 'relay_limit_reached',
      text: '群聊协作已达本段上限并暂停，等待确认',
      ts: 1000,
    };

    const redTree = renderFeed(makeBaseProps({ activeThread: makeThread([relayPauseMsg]) }));
    expect(findAll(redTree, (el) => el.props['data-relay-paused-card'] === 'true')).toHaveLength(1);

    const followUpUser: ChatMessage = { id: 'u_after', from: 'user', text: '继续执行', ts: 2000 };
    const clearedTree = renderFeed(makeBaseProps({ activeThread: makeThread([relayPauseMsg, followUpUser]) }));
    expect(findAll(clearedTree, (el) => el.props['data-relay-paused-card'] === 'true')).toHaveLength(0);
  });

  it('folds consecutive workflow process messages with in-batch unread divider and wires deliverable approval actions', () => {
    const onWorkflowAction = vi.fn();
    const onSetWorkflowPromptMode = vi.fn();

    const workflow: WorkflowState = {
      gateMode: 'checkpoint',
      goal: '发布新版本',
      status: 'waiting_approval',
      currentStepIndex: 0,
      maxBounces: 3,
      activeRound: 1,
      updatedAt: 2000,
      steps: [
        {
          stepId: 'step1',
          title: '需求确认',
          agentId: AGENT_A.id,
          isReviewStep: false,
          status: 'waiting_approval',
          bounceCount: 0,
          deliverables: [
            {
              id: 'deliv1',
              stepId: 'step1',
              stepIndex: 0,
              agentId: AGENT_A.id,
              agentName: AGENT_A.name,
              title: 'PRD 终稿',
              summary: '已完成核心需求拆解',
              content: '完整方案内容',
              round: 1,
              ts: 1500,
            },
          ],
        },
      ],
    };

    const messages: ChatMessage[] = [
      { id: 'p1', from: AGENT_A.id, text: '步骤一进行中', ts: 1100, workflowMeta: { kind: 'process', stepId: 'step1', runRound: 1, stepIndex: 0, stepTitle: '需求确认' } },
      { id: 'p2', from: AGENT_A.id, text: '补充修订', ts: 1200, workflowMeta: { kind: 'review_reject', stepId: 'step1', runRound: 1, stepIndex: 0, stepTitle: '需求确认' } },
      { id: 'd1', from: AGENT_A.id, text: '交付物已提交', ts: 1500, workflowMeta: { kind: 'deliverable', stepId: 'step1', deliverableId: 'deliv1', runRound: 1, stepIndex: 0, stepTitle: '需求确认' } },
    ];

    const tree = renderFeed(
      makeBaseProps({
        activeThread: makeThread(messages, { workflow }),
        isSimple: true,
        uiMode: 'simple',
        sessionDividerAnchor: { threadId: 'h1:g1', firstUnreadMsgId: 'p2' },
        onWorkflowAction,
        onSetWorkflowPromptMode,
      }),
    );

    expect(findAll(tree, (el) => el.props['data-testid'] === 'new-messages-divider')).toHaveLength(1);
    expect(textOf(tree)).toContain('PRD 终稿');

    const approveBtn = findAll(tree, (el) => el.props['data-testid'] === 'workflow-approve-btn')[0];
    const reviseBtn = findAll(tree, (el) => el.props['data-testid'] === 'workflow-revise-btn')[0];
    expect(approveBtn).toBeDefined();
    expect(reviseBtn).toBeDefined();

    (reviseBtn.props.onClick as () => void)();
    expect(onSetWorkflowPromptMode).toHaveBeenCalledWith('revise');

    (approveBtn.props.onClick as () => void)();
    expect(onSetWorkflowPromptMode).toHaveBeenCalledWith(null);
    expect(onWorkflowAction).toHaveBeenCalledWith('h1:g1', 'approve');
  });
});
