// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatMessageFeed, type ChatMessageFeedProps } from '@/features/chat/ChatMessageFeed';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, ChatMessage, Host, Thread, WorkflowState } from '@/types/musedesk';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const SHARED_HOST: Host = {
  ...OWNER_HOST,
  id: 'h2',
  accessRole: 'member',
};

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

describe('ChatMessageFeed', () => {
  let container: HTMLDivElement;
  let root: Root;
  let origFetchThreadMessages: ReturnType<typeof useWorkspaceStore.getState>['fetchThreadMessages'];

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    origFetchThreadMessages = useWorkspaceStore.getState().fetchThreadMessages;
    useWorkspaceStore.setState({ loadingOlderByThread: {} });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    useWorkspaceStore.setState({ fetchThreadMessages: origFetchThreadMessages, loadingOlderByThread: {} });
  });

  it('renders all 6 data-testids, routes file-ref clicks, handles pin-constraint visibility, and loads older messages by oldestDbId', () => {
    const fetchSpy = vi.fn();
    useWorkspaceStore.setState({ fetchThreadMessages: fetchSpy });

    const onOpenLocalImage = vi.fn();
    const onOpenLocalFile = vi.fn();
    const onPinConstraint = vi.fn();

    const messages: ChatMessage[] = [
      {
        id: 'sys_tools',
        dbId: 101,
        from: 'system',
        text: '当前模型不支持工具调用，已降级为纯文本模式',
        ts: 1000,
      },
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

    const props = makeBaseProps({
      activeThread: makeThread(messages, { hasMoreBefore: true }),
      sessionDividerAnchor: { threadId: 'h1:g1', firstUnreadMsgId: 'u_msg_1' },
      onOpenLocalImage,
      onOpenLocalFile,
      onPinConstraint,
    });

    act(() => {
      root.render(<ChatMessageFeed {...props} />);
    });

    expect(container.querySelector('[data-testid="load-older-messages-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="tools-degraded-notice"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="new-messages-divider"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="user-sender-badge"]')).not.toBeNull();

    const userRow = container.querySelector('[data-testid="chat-user-message"]') as HTMLElement | null;
    expect(userRow).not.toBeNull();
    expect(userRow?.getAttribute('data-message-id')).toBe('u_msg_1');
    expect(userRow?.getAttribute('data-message-db-id')).toBe('102');
    expect(userRow?.getAttribute('data-sender-role')).toBe('member');
    expect(userRow?.getAttribute('data-client-msg-id')).toBe('cid-99');

    const pills = Array.from(container.querySelectorAll('[data-testid="message-file-ref-pill"]')) as HTMLButtonElement[];
    expect(pills).toHaveLength(2);
    act(() => {
      pills[0].click();
      pills[1].click();
    });
    expect(onOpenLocalImage).toHaveBeenCalledWith('/tmp/design.png');
    expect(onOpenLocalFile).toHaveBeenCalledWith('/tmp/spec.md');

    const pinBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('固定记忆'));
    expect(pinBtn).toBeDefined();
    act(() => {
      pinBtn?.click();
    });
    expect(onPinConstraint).toHaveBeenCalledWith('请 @前端工程师 核对');

    const loadOlderBtn = container.querySelector('[data-testid="load-older-messages-btn"]') as HTMLButtonElement;
    act(() => {
      loadOlderBtn.click();
    });
    expect(fetchSpy).toHaveBeenCalledWith('h1:g1', { beforeId: 101, limit: 30 });

    // isSimple hides pin button
    act(() => {
      root.render(<ChatMessageFeed {...props} isSimple uiMode="simple" />);
    });
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent?.includes('固定记忆'))).toBe(false);

    // isSharedMemberHost also hides pin button in geek mode
    act(() => {
      root.render(<ChatMessageFeed {...props} activeHost={SHARED_HOST} isSimple={false} uiMode="geek" />);
    });
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent?.includes('固定记忆'))).toBe(false);
  });

  it('marks trailing relay-paused pill as active red and clears red state after a follow-up user message', () => {
    const relayPauseMsg: ChatMessage = {
      id: 'sys_pause_1',
      from: 'system',
      errorCode: 'relay_limit_reached',
      text: '群聊协作已达本段上限并暂停，等待确认',
      ts: 1000,
    };

    act(() => {
      root.render(<ChatMessageFeed {...makeBaseProps({ activeThread: makeThread([relayPauseMsg]) })} />);
    });
    expect(container.querySelector('[data-relay-paused-card="true"]')).not.toBeNull();

    const followUpUser: ChatMessage = { id: 'u_after', from: 'user', text: '继续执行', ts: 2000 };
    act(() => {
      root.render(
        <ChatMessageFeed {...makeBaseProps({ activeThread: makeThread([relayPauseMsg, followUpUser]) })} />,
      );
    });
    expect(container.querySelector('[data-relay-paused-card="true"]')).toBeNull();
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
      {
        id: 'd1',
        from: AGENT_A.id,
        text: '交付物已提交',
        ts: 1500,
        workflowMeta: { kind: 'deliverable', stepId: 'step1', deliverableId: 'deliv1', runRound: 1, stepIndex: 0, stepTitle: '需求确认' },
      },
    ];

    act(() => {
      root.render(
        <ChatMessageFeed
          {...makeBaseProps({
            activeThread: makeThread(messages, { workflow }),
            isSimple: true,
            uiMode: 'simple',
            sessionDividerAnchor: { threadId: 'h1:g1', firstUnreadMsgId: 'p2' },
            onWorkflowAction,
            onSetWorkflowPromptMode,
          })}
        />,
      );
    });

    // Unread divider surfaced right before the folded process batch
    expect(container.querySelector('[data-testid="new-messages-divider"]')).not.toBeNull();
    // Deliverable card rendered with approval card actions
    expect(container.textContent).toContain('PRD 终稿');

    const approveBtn = container.querySelector('[data-testid="workflow-approve-btn"]') as HTMLButtonElement | null;
    const reviseBtn = container.querySelector('[data-testid="workflow-revise-btn"]') as HTMLButtonElement | null;
    expect(approveBtn).not.toBeNull();
    expect(reviseBtn).not.toBeNull();

    act(() => {
      reviseBtn?.click();
    });
    expect(onSetWorkflowPromptMode).toHaveBeenCalledWith('revise');

    act(() => {
      approveBtn?.click();
    });
    expect(onSetWorkflowPromptMode).toHaveBeenCalledWith(null);
    expect(onWorkflowAction).toHaveBeenCalledWith('h1:g1', 'approve');
  });
});
