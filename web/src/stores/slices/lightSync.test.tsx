import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeThreadAttention } from '@musedesk/core';
import { hostWS, clearDebouncedHostSync } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { clearAllCompletionTimers, streamingMsgId } from '@/stores/slices/storeHelpers';
import { messageLazyKey } from '@/stores/slices/wsDispatchMessagesPage';
import { ChatMessageFeed } from '@/features/chat/ChatMessageFeed';
import { AgentMessageRow } from '@/features/chat/AgentMessageRow';
import { isEmptyDmConversation, threadLastTs } from '@/features/chat/workspaceHelpers';
import { SidebarGeekLists } from '@/features/sidebar/SidebarGeekLists';
import { SidebarSimpleLists, type SimpleMixedChatEntry } from '@/features/sidebar/SidebarSimpleLists';
import type { Agent, ChatMessage, Host, Thread } from '@/types/musedesk';

function makeHost(id = 'h1'): Host {
  return {
    id,
    name: 'Mac Studio',
    os: 'macOS',
    arch: 'arm64',
    kind: 'mac',
    status: 'online',
    usage: {},
    engines: {
      Claude: { logged: true, installed: true, account: 'dev@example.com' },
    },
  };
}

function makeAgent(rawId: string, name: string): Agent {
  return {
    id: `h1:${rawId}`,
    rawId,
    hostId: 'h1',
    name,
    role: '全栈工程师',
    engine: 'Claude',
    grad: 2,
    workspace: '/code/app',
    status: 'idle',
  };
}

function makeThread(
  rawId: string,
  type: 'dm' | 'group',
  name: string,
  overrides: Partial<Thread> = {},
): Thread {
  return {
    id: `h1:${rawId}`,
    rawId,
    hostId: 'h1',
    type,
    name,
    agentId: type === 'dm' ? 'h1:a1' : '',
    members: ['h1:a1'],
    lead: 'h1:a1',
    workspace: '/code/app',
    workspaceId: 'ws_app',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
    ...overrides,
  };
}

describe('US-03R2 paged_history_v1 light sync & lazy hydration', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    vi.useFakeTimers();
    clearAllCompletionTimers();
    clearDebouncedHostSync();
    for (const k of Object.keys(streamingMsgId)) delete streamingMsgId[k];
    if (typeof globalThis.window === 'undefined') {
      Object.defineProperty(globalThis, 'window', {
        value: {
          setTimeout: globalThis.setTimeout.bind(globalThis),
          clearTimeout: globalThis.clearTimeout.bind(globalThis),
          dispatchEvent: () => true,
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        configurable: true,
        writable: true,
      });
    }
    useWorkspaceStore.setState({
      hosts: [makeHost('h1')],
      activeHostId: 'h1',
      agents: [],
      threads: [],
      activeThreadId: null,
      workspaces: [],
      selectedWorkspaceId: 'all',
      queuedMessages: {},
      readState: {},
      readStateHydratedHostKey: null,
      loadingOlderByThread: {},
      loadingStepsByMsg: {},
      loadingBodyByMsg: {},
      flashText: null,
    });
  });

  afterEach(() => {
    clearDebouncedHostSync();
    clearAllCompletionTimers();
    vi.restoreAllMocks();
    vi.useRealTimers();
    if (originalWindow === undefined) {
      Object.defineProperty(globalThis, 'window', {
        value: undefined,
        configurable: true,
        writable: true,
      });
    }
  });

  const sendEnv = (env: {
    type: string;
    hostId?: string;
    threadId?: string;
    agentId?: string;
    body?: Record<string, unknown>;
  }) => useWorkspaceStore.getState().handleEnvelope({ v: 1, ...env });

  it('advertises capabilities: ["paged_history_v1"] on host.sync and eliminates redundant sync abuses', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);

    // 1. host.status online sends host.sync with paged_history_v1 capability
    sendEnv({ type: 'host.status', hostId: 'h1', body: { online: true } });
    expect(sendSpy).toHaveBeenCalledWith('host.sync', '', '', {
      capabilities: ['paged_history_v1'],
    });
    sendSpy.mockClear();

    // Seed agent & thread
    useWorkspaceStore.setState({
      agents: [makeAgent('a1', 'Alice')],
      threads: [makeThread('dm-a1', 'dm', 'Alice', { historyPaged: true, totalMessages: 5 })],
      activeThreadId: 'h1:dm-a1',
    });

    // 2. agent.updated with agent payload updates store incrementally and NEVER fires host.sync
    sendEnv({
      type: 'agent.updated',
      hostId: 'h1',
      agentId: 'a1',
      body: { agent: { id: 'a1', name: 'Alice Pro', role: '架构师' } },
    });
    expect(useWorkspaceStore.getState().agents[0].name).toBe('Alice Pro');
    expect(useWorkspaceStore.getState().threads[0].name).toBe('Alice Pro');
    expect(sendSpy).not.toHaveBeenCalledWith('host.sync', expect.anything(), expect.anything(), expect.anything());

    // 3. thread.cleared updates store incrementally and NEVER fires host.sync
    sendEnv({ type: 'thread.cleared', hostId: 'h1', threadId: 'dm-a1', body: { threadId: 'dm-a1' } });
    expect(useWorkspaceStore.getState().threads[0].totalMessages).toBe(0);
    expect(sendSpy).not.toHaveBeenCalledWith('host.sync', expect.anything(), expect.anything(), expect.anything());

    // 4. Burst agent.created + agent.genesis.confirmed coalesce into ONE debounced (>=800ms) host.sync with capabilities
    sendSpy.mockClear();
    sendEnv({ type: 'agent.created', hostId: 'h1', threadId: 'dm-a2', body: { source: 'platform_admin' } });
    sendEnv({ type: 'agent.genesis.confirmed', hostId: 'h1', threadId: 'dm-a3', body: { ok: true } });
    expect(sendSpy).not.toHaveBeenCalledWith('host.sync', expect.anything(), expect.anything(), expect.anything());

    vi.advanceTimersByTime(799);
    expect(sendSpy).not.toHaveBeenCalledWith('host.sync', expect.anything(), expect.anything(), expect.anything());

    vi.advanceTimersByTime(1);
    const syncCalls = sendSpy.mock.calls.filter((c) => c[0] === 'host.sync');
    expect(syncCalls).toHaveLength(1);
    expect(syncCalls[0][3]).toEqual({ capabilities: ['paged_history_v1'] });
  });

  it('preserves cached messages on paged host.state, uses real dbId keys, and triggers initial/afterId/selectThread fetches', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);

    // First host.state with historyPaged: true & messages: [] for 2 threads
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        agents: [
          { id: 'a1', name: 'Alice', role: 'Dev', engine: 'claude', status: 'idle' },
          { id: 'a2', name: 'Bob', role: 'QA', engine: 'claude', status: 'idle' },
        ],
        threads: [
          {
            id: 'dm-a1',
            type: 'dm',
            name: 'Alice',
            agentId: 'a1',
            members: ['a1'],
            historyPaged: true,
            totalMessages: 40,
            hasMoreBefore: true,
            lastMessageId: 120,
            lastMessageFrom: 'a1',
            lastMessagePreview: '已完成构建验证',
            lastMessageAt: 1700000002000,
            messages: [],
          },
          {
            id: 'dm-a2',
            type: 'dm',
            name: 'Bob',
            agentId: 'a2',
            members: ['a2'],
            historyPaged: true,
            totalMessages: 12,
            hasMoreBefore: true,
            lastMessageId: 88,
            lastMessageFrom: 'a2',
            lastMessagePreview: '回归测试准备就绪',
            lastMessageAt: 1700000001000,
            messages: [],
          },
        ],
      },
    });

    // Active thread (h1:dm-a1) automatically triggered initial fetch (limit: 30)
    expect(useWorkspaceStore.getState().activeThreadId).toBe('h1:dm-a1');
    expect(sendSpy).toHaveBeenCalledWith('thread.messages.fetch', 'dm-a1', '', {
      threadId: 'dm-a1',
      limit: 30,
    });
    // Non-active thread (h1:dm-a2) was NOT fetched eagerly
    expect(sendSpy).not.toHaveBeenCalledWith('thread.messages.fetch', 'dm-a2', '', expect.anything());

    // Deliver initial page for dm-a1 with real numeric SQLite IDs
    sendEnv({
      type: 'thread.messages.page',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: {
        threadId: 'dm-a1',
        mode: 'initial',
        hasMoreBefore: true,
        totalMessages: 40,
        messages: [
          { id: 119, from: 'user', text: '开始验证', ts: 1700000001000 },
          { id: 120, from: 'a1', text: '已完成构建验证', stepCount: 5, textTruncated: true, ts: 1700000002000 },
        ],
      },
    });

    const th1 = useWorkspaceStore.getState().threads.find((t) => t.id === 'h1:dm-a1')!;
    expect(th1.messages.map((m) => [m.id, m.dbId])).toEqual([
      ['dm-a1_db_119', 119],
      ['dm-a1_db_120', 120],
    ]);
    expect(th1.messages[1].stepCount).toBe(5);
    expect(th1.messages[1].textTruncated).toBe(true);

    // Reconnect host.state arrives with historyPaged: true & messages: [] -> MUST preserve cached messages & fetch afterId=120!
    sendSpy.mockClear();
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        agents: [
          { id: 'a1', name: 'Alice', role: 'Dev', engine: 'claude', status: 'idle' },
          { id: 'a2', name: 'Bob', role: 'QA', engine: 'claude', status: 'idle' },
        ],
        threads: [
          {
            id: 'dm-a1',
            type: 'dm',
            name: 'Alice',
            agentId: 'a1',
            members: ['a1'],
            historyPaged: true,
            totalMessages: 41,
            hasMoreBefore: true,
            lastMessageId: 121,
            lastMessageFrom: 'a1',
            lastMessagePreview: '新增一条同步消息',
            lastMessageAt: 1700000003000,
            messages: [],
          },
          {
            id: 'dm-a2',
            type: 'dm',
            name: 'Bob',
            agentId: 'a2',
            members: ['a2'],
            historyPaged: true,
            totalMessages: 12,
            hasMoreBefore: true,
            lastMessageId: 88,
            lastMessageFrom: 'a2',
            lastMessagePreview: '回归测试准备就绪',
            lastMessageAt: 1700000001000,
            messages: [],
          },
        ],
      },
    });

    const preserved = useWorkspaceStore.getState().threads.find((t) => t.id === 'h1:dm-a1')!;
    expect(preserved.messages.map((m) => m.id)).toEqual(['dm-a1_db_119', 'dm-a1_db_120']);
    expect(sendSpy).toHaveBeenCalledWith('thread.messages.fetch', 'dm-a1', '', {
      threadId: 'dm-a1',
      afterId: 120,
      limit: 50,
    });

    // Switching to dm-a2 via selectThread triggers lazy initial fetch
    sendSpy.mockClear();
    useWorkspaceStore.getState().selectThread('h1:dm-a2');
    expect(sendSpy).toHaveBeenCalledWith('thread.messages.fetch', 'dm-a2', '', {
      threadId: 'dm-a2',
      limit: 30,
    });
  });

  it('merges thread.messages.page initial / older (deduped prepend) / after (deduped append + clientMsgId reconcile)', () => {
    vi.spyOn(hostWS, 'send').mockReturnValue(true);

    useWorkspaceStore.setState({
      agents: [makeAgent('a1', 'Alice')],
      threads: [
        makeThread('dm-a1', 'dm', 'Alice', {
          historyPaged: true,
          hasMoreBefore: true,
          totalMessages: 5,
          messages: [
            {
              id: 'perm_live_1',
              from: 'h1:a1',
              text: '需要确认',
              approval: { reqId: 'req_1', kind: 'command', cmd: 'npm test', done: false },
              ts: 4000,
            },
            { id: 'st_live_1', from: 'h1:a1', text: '正在流式回复…', streaming: true, ts: 5000 },
          ],
        }),
      ],
      activeThreadId: 'h1:dm-a1',
    });

    // 1. initial replaces non-streaming while keeping live streaming & active approval card
    sendEnv({
      type: 'thread.messages.page',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: {
        threadId: 'dm-a1',
        mode: 'initial',
        hasMoreBefore: true,
        totalMessages: 5,
        messages: [
          { id: 10, from: 'user', text: 'Msg 10', ts: 1000 },
          { id: 11, from: 'a1', text: 'Msg 11', ts: 2000 },
        ],
      },
    });
    let msgs = useWorkspaceStore.getState().threads[0].messages;
    expect(msgs.map((m) => m.id)).toEqual(['dm-a1_db_10', 'dm-a1_db_11', 'perm_live_1', 'st_live_1']);

    // 2. canonical Go wire mode 'before' prepends older messages without wiping newer ones, deduplicates dbId=10, and compensates read cursor (CR P0-1)
    useWorkspaceStore.setState({
      readState: {
        'h1:dm-a1': { countableCount: 2, lastTs: 2000, updatedAt: 2000 },
      },
    });
    useWorkspaceStore.getState().fetchThreadMessages('h1:dm-a1', { beforeId: 10, limit: 30 });
    expect(useWorkspaceStore.getState().loadingOlderByThread['h1:dm-a1']).toBe(true);

    sendEnv({
      type: 'thread.messages.page',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: {
        threadId: 'dm-a1',
        mode: 'before',
        hasMoreBefore: false,
        totalMessages: 5,
        messages: [
          { id: 8, from: 'user', text: 'Msg 8', ts: 800 },
          { id: 9, from: 'a1', text: 'Msg 9', ts: 900 },
          { id: 10, from: 'user', text: 'Msg 10 dup', ts: 1000 },
        ],
      },
    });
    expect(useWorkspaceStore.getState().loadingOlderByThread['h1:dm-a1']).toBeUndefined();
    expect(useWorkspaceStore.getState().threads[0].hasMoreBefore).toBe(false);
    // Only Msg 9 (from: 'a1') is a countable unread message; Msg 8 (from: 'user') is excluded -> 2 + 1 = 3.
    expect(useWorkspaceStore.getState().readState['h1:dm-a1']?.countableCount).toBe(3);
    msgs = useWorkspaceStore.getState().threads[0].messages;
    expect(msgs.map((m) => m.id)).toEqual([
      'dm-a1_db_8',
      'dm-a1_db_9',
      'dm-a1_db_10',
      'dm-a1_db_11',
      'perm_live_1',
      'st_live_1',
    ]);

    // 3. after appends deduplicating dbId & reconciling optimistic clientMsgId before trailing streaming
    useWorkspaceStore.setState((s) => ({
      threads: s.threads.map((t) => ({
        ...t,
        messages: [
          ...t.messages.filter((m) => !m.streaming),
          { id: 'u_local_1', from: 'user', text: '本地乐观消息', clientMsgId: 'cm_opt_1', ts: 3000 },
          ...t.messages.filter((m) => m.streaming),
        ],
      })),
    }));

    sendEnv({
      type: 'thread.messages.page',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: {
        threadId: 'dm-a1',
        mode: 'after',
        totalMessages: 7,
        messages: [
          { id: 11, from: 'a1', text: 'Msg 11 dup', ts: 2000 },
          { id: 12, from: 'user', text: '本地乐观消息', clientMsgId: 'cm_opt_1', ts: 3005 },
          { id: 13, from: 'a1', text: 'Msg 13', ts: 3500 },
        ],
      },
    });

    const finalThread = useWorkspaceStore.getState().threads[0];
    expect(finalThread.totalMessages).toBe(7);
    expect(finalThread.messages.map((m) => [m.id, m.dbId])).toEqual([
      ['dm-a1_db_8', 8],
      ['dm-a1_db_9', 9],
      ['dm-a1_db_10', 10],
      ['dm-a1_db_11', 11],
      ['perm_live_1', undefined],
      ['u_local_1', 12],
      ['dm-a1_db_13', 13],
      ['st_live_1', undefined],
    ]);
  });

  it('lazily hydrates message.steps.result and message.body.result onto matching dbId', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);

    useWorkspaceStore.setState({
      agents: [makeAgent('a1', 'Alice')],
      threads: [
        makeThread('dm-a1', 'dm', 'Alice', {
          historyPaged: true,
          messages: [
            {
              id: 'dm-a1_db_42',
              dbId: 42,
              from: 'h1:a1',
              text: '长文截断预览…',
              stepCount: 3,
              textTruncated: true,
              ts: 2000,
            },
          ],
        }),
      ],
      activeThreadId: 'h1:dm-a1',
    });

    const key = messageLazyKey('h1:dm-a1', 42);
    expect(useWorkspaceStore.getState().fetchMessageSteps('h1:dm-a1', 42)).toBe(true);
    expect(useWorkspaceStore.getState().loadingStepsByMsg[key]).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith('message.steps.fetch', 'dm-a1', '', {
      threadId: 'dm-a1',
      messageId: 42,
    });

    const stepsJson = JSON.stringify([
      { id: 's1', name: 'ReadFile', summary: 'web/src/lib/ws.ts', status: 'done' },
      { id: 's2', name: 'RunTests', summary: 'npm test', status: 'done' },
      { id: 's3', name: 'EditFile', summary: 'patched', status: 'done' },
    ]);
    sendEnv({
      type: 'message.steps.result',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: { threadId: 'dm-a1', messageId: 42, steps: stepsJson },
    });
    expect(useWorkspaceStore.getState().loadingStepsByMsg[key]).toBeUndefined();
    expect(useWorkspaceStore.getState().threads[0].messages[0].steps).toBe(stepsJson);

    expect(useWorkspaceStore.getState().fetchMessageBody('h1:dm-a1', 42)).toBe(true);
    expect(useWorkspaceStore.getState().loadingBodyByMsg[key]).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith('message.body.fetch', 'dm-a1', '', {
      threadId: 'dm-a1',
      messageId: 42,
    });

    sendEnv({
      type: 'message.body.result',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: { threadId: 'dm-a1', messageId: 42, text: '这是完整的 100KB 长文内容正文。' },
    });
    expect(useWorkspaceStore.getState().loadingBodyByMsg[key]).toBeUndefined();
    expect(useWorkspaceStore.getState().threads[0].messages[0].text).toBe('这是完整的 100KB 长文内容正文。');
    expect(useWorkspaceStore.getState().threads[0].messages[0].textTruncated).toBe(false);
  });

  it('renders load-older-messages-btn, lazy-steps-btn, lazy-body-btn, and sidebar lastMessagePreview fallback via SSR', () => {
    const host = makeHost('h1');
    const alice = makeAgent('a1', 'Alice');
    const lazyMsg: ChatMessage = {
      id: 'dm-a1_db_55',
      dbId: 55,
      from: 'h1:a1',
      engine: 'Claude',
      text: '这是一段截断后的正文预览…',
      stepCount: 5,
      textTruncated: true,
      ts: 1700000005000,
    };
    const activeThread = makeThread('dm-a1', 'dm', 'Alice', {
      historyPaged: true,
      hasMoreBefore: true,
      totalMessages: 40,
      messages: [lazyMsg],
    });

    const noop = () => {};
    const feedHtml = renderToStaticMarkup(
      <ChatMessageFeed
        activeHost={host}
        activeThread={activeThread}
        agents={[alice]}
        hostAgents={[alice]}
        threads={[activeThread]}
        uiMode="geek"
        isSimple={false}
        sessionDividerAnchor={null}
        highlightedStepId={null}
        expandedApprovals={{}}
        setExpandedApprovals={noop}
        attachmentCache={{}}
        attachmentTextCache={{}}
        attachmentLoading={{}}
        agentById={(id) => (id === alice.id ? alice : undefined)}
        isHiddenCompletedApproval={() => false}
        onRequestAttachmentPreview={noop}
        onOpenLightbox={noop}
        onOpenInlineFilePreview={noop}
        onOpenLocalImage={noop}
        onOpenLocalFile={noop}
        onDownloadLocalFile={noop}
        onOpenMemory={noop}
        onPinConstraint={noop}
        onJumpThread={noop}
        onJumpToAttentionThread={noop}
        onSwitchToGeek={noop}
        onAnswerPermission={noop}
        onWorkflowAction={noop}
        onSetWorkflowPromptMode={noop}
        onRelayCheckpointAction={noop}
      />,
    );

    expect(feedHtml).toContain('data-testid="load-older-messages-btn"');
    expect(feedHtml).toMatch(/加载更早消息|Load older messages/);
    expect(feedHtml).toContain('data-testid="lazy-steps-btn"');
    expect(feedHtml).toMatch(/已完成 5 个步骤|Completed 5 steps/);
    expect(feedHtml).toContain('data-testid="lazy-body-btn"');
    expect(feedHtml).toMatch(/查看完整长文|View full message/);

    // Hydrated row replaces lazy-steps-btn & hides lazy-body-btn
    const hydratedRowHtml = renderToStaticMarkup(
      <AgentMessageRow
        message={{
          ...lazyMsg,
          steps: JSON.stringify([{ id: 's1', name: 'ReadFile', summary: 'a.ts', status: 'done' }]),
          text: '完整长文',
          textTruncated: false,
        }}
        origIdx={0}
        cont={false}
        sender={alice}
        activeHost={host}
        activeThread={activeThread}
        hostAgentNames={['Alice']}
        threads={[activeThread]}
        uiMode="geek"
        isSimple={false}
        isApprovalExpanded={false}
        attachmentCache={{}}
        attachmentTextCache={{}}
        attachmentLoading={{}}
        onToggleApprovalExpand={noop}
        onRequestAttachmentPreview={noop}
        onOpenLightbox={noop}
        onOpenInlineFilePreview={noop}
        onOpenLocalImage={noop}
        onOpenLocalFile={noop}
        onPinConstraint={noop}
        onJumpThread={noop}
        onJumpToAttentionThread={noop}
        onSwitchToGeek={noop}
        onAnswerPermission={noop}
      />,
    );
    expect(hydratedRowHtml).not.toContain('data-testid="lazy-steps-btn"');
    expect(hydratedRowHtml).not.toContain('data-testid="lazy-body-btn"');
    expect(hydratedRowHtml).toContain('完整长文');

    // Sidebar preview + timestamp + empty-DM guard in metadata-only paged_history_v1 mode (messages: [])
    const pagedGroup = makeThread('g1', 'group', 'P0 攻关群', {
      historyPaged: true,
      totalMessages: 80,
      lastMessageFrom: 'a1',
      lastMessagePreview: '群里最新进展预览',
      lastMessageAt: 1700000010000,
      messages: [],
    });
    const pagedDm = makeThread('dm-a1', 'dm', 'Alice', {
      historyPaged: true,
      totalMessages: 12,
      lastMessageFrom: 'a1',
      lastMessagePreview: '私聊最新进展预览',
      lastMessageAt: 1700000020000,
      messages: [],
    });

    expect(isEmptyDmConversation(pagedDm)).toBe(false);
    expect(threadLastTs(pagedDm)).toBe(1700000020000);
    expect(computeThreadAttention(pagedDm, undefined, []).lastActivityTs).toBe(1700000020000);

    const geekHtml = renderToStaticMarkup(
      <SidebarGeekLists
        activeHost={host}
        activeThreadId={null}
        sidebarFilter="all"
        scopedNeedsMeStats={{
          count: 0,
          hasTier1: false,
          unreadCount: 0,
          unreadThreadIds: [],
        }}
        sortedGeekGroups={[pagedGroup]}
        sortedGeekAgents={[{ a: alice, dm: pagedDm, order: 0, info: undefined }]}
        attentionByThreadId={{}}
        pinnedIds={[]}
        pinnedSet={new Set()}
        search=""
        agentById={(id) => (id === alice.id ? alice : undefined)}
        dmOf={() => pagedDm}
        lastText={() => '暂无消息'}
        dmPreviewText={() => ''}
        onSelectThread={noop}
        onTogglePin={noop}
        onCloseSidebar={noop}
        onChangeFilter={noop}
        onMarkThreadRead={noop}
        onMarkThreadsRead={() => 0}
        onFlash={noop}
      />,
    );
    expect(geekHtml).toContain('Alice：群里最新进展预览');
    expect(geekHtml).toContain('私聊最新进展预览');

    const mixed: SimpleMixedChatEntry[] = [
      { kind: 'group', thread: pagedGroup, lastTs: 0, busy: false, order: 0 },
      { kind: 'dm', thread: pagedDm, agent: alice, lastTs: 0, busy: false, order: 1 },
    ];
    const simpleHtml = renderToStaticMarkup(
      <SidebarSimpleLists
        simpleTab="chats"
        sidebarFilter="all"
        scopedNeedsMeStats={{
          count: 0,
          hasTier1: false,
          unreadCount: 0,
          unreadThreadIds: [],
        }}
        simpleMixedChats={mixed}
        hostGroups={[pagedGroup]}
        filteredAgents={[alice]}
        activeThreadId={null}
        pinnedIds={[]}
        pinnedSet={new Set()}
        search=""
        enabledSkillsCount={0}
        agentById={(id) => (id === alice.id ? alice : undefined)}
        dmOf={() => pagedDm}
        lastText={() => '暂无消息'}
        dmPreviewText={() => ''}
        formatShortTime={(ts) => (ts > 0 ? `TS_${ts}` : '')}
        onSelectThread={noop}
        onTogglePin={noop}
        onSetSimpleTab={noop}
        onCloseSidebar={noop}
        onChangeFilter={noop}
        onMarkThreadRead={noop}
        onMarkThreadsRead={() => 0}
        onFlash={noop}
        onOpenHireFlow={noop}
        onOpenGroupModal={noop}
        onOpenSkillsModal={noop}
        onOpenAgentProfile={noop}
      />,
    );
    expect(simpleHtml).toContain('Alice：群里最新进展预览');
    expect(simpleHtml).toContain('私聊最新进展预览');
    expect(simpleHtml).toContain('TS_1700000010000');
    expect(simpleHtml).toContain('TS_1700000020000');
  });

  it('reconciles live-completed agent messages without dbId on afterId catch-up and message.persisted without duplicate bubbles (CR P1-1)', () => {
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        historyPaged: true,
        agents: [{ id: 'a1', name: 'Alice', role: 'Dev', engine: 'antigravity', status: 'idle' }],
        threads: [
          {
            id: 'dm-a1',
            type: 'dm',
            name: 'Alice',
            agentIds: ['a1'],
            historyPaged: true,
            totalMessages: 1,
            hasMoreBefore: true,
            messages: [],
          },
        ],
      },
    });

    sendEnv({
      type: 'thread.messages.page',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: {
        threadId: 'dm-a1',
        mode: 'initial',
        hasMoreBefore: false,
        totalMessages: 1,
        messages: [{ id: 100, from: 'user', text: '查一下状态', ts: 10_000 }],
      },
    });

    // Simulate a live agent message completed locally without dbId yet (e.g. before reconnect).
    useWorkspaceStore.setState((s) => ({
      threads: s.threads.map((t) => ({
        ...t,
        messages: [
          ...t.messages,
          { id: 'live_dm-a1_1', from: 'h1:a1', text: '已核实全部正常。', streaming: false, ts: 11_000 },
        ],
      })),
    }));

    // afterId catch-up brings persisted dbId=101 -> must backfill in-place, zero duplicate bubbles.
    sendEnv({
      type: 'thread.messages.page',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: {
        threadId: 'dm-a1',
        mode: 'after',
        totalMessages: 2,
        messages: [{ id: 101, from: 'a1', text: '已核实全部正常。', stepCount: 3, ts: 11_050 }],
      },
    });

    let msgs = useWorkspaceStore.getState().threads[0].messages;
    expect(msgs).toHaveLength(2);
    expect(msgs[1].id).toBe('dm-a1_db_101');
    expect(msgs[1].dbId).toBe(101);
    expect(msgs[1].stepCount).toBe(3);

    // Also verify message.persisted backfills a newly finished local agent reply immediately.
    useWorkspaceStore.setState((s) => ({
      threads: s.threads.map((t) => ({
        ...t,
        messages: [
          ...t.messages,
          { id: 'live_dm-a1_2', from: 'h1:a1', text: '第二条实时回复', streaming: false, ts: 12_000 },
        ],
      })),
    }));
    sendEnv({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'dm-a1',
      agentId: 'a1',
      body: { kind: 'message.persisted', messageId: 102, ts: 12_010 },
    });
    msgs = useWorkspaceStore.getState().threads[0].messages;
    expect(msgs).toHaveLength(3);
    expect(msgs[2].id).toBe('dm-a1_db_102');
    expect(msgs[2].dbId).toBe(102);
  });

  it('clears in-flight loading locks on host offline so buttons re-enable after reconnect (CR P1-2) and chains hasMoreAfter (CR P2-2)', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        historyPaged: true,
        agents: [{ id: 'a1', name: 'Alice', role: 'Dev', engine: 'antigravity', status: 'idle' }],
        threads: [
          {
            id: 'dm-a1',
            type: 'dm',
            name: 'Alice',
            agentIds: ['a1'],
            historyPaged: true,
            totalMessages: 10,
            hasMoreBefore: true,
            messages: [],
          },
        ],
      },
    });
    useWorkspaceStore.getState().fetchThreadMessages('h1:dm-a1', { beforeId: 50, limit: 30 });
    useWorkspaceStore.getState().fetchMessageSteps('h1:dm-a1', 50);
    useWorkspaceStore.getState().fetchMessageBody('h1:dm-a1', 50);
    expect(useWorkspaceStore.getState().loadingOlderByThread['h1:dm-a1']).toBe(true);
    expect(useWorkspaceStore.getState().loadingStepsByMsg['h1:dm-a1:50']).toBe(true);
    expect(useWorkspaceStore.getState().loadingBodyByMsg['h1:dm-a1:50']).toBe(true);

    // Host goes offline -> all 3 loading maps for h1 must be cleared.
    sendEnv({
      type: 'host.status',
      hostId: 'h1',
      body: { online: false },
    });
    expect(useWorkspaceStore.getState().loadingOlderByThread['h1:dm-a1']).toBeUndefined();
    expect(useWorkspaceStore.getState().loadingStepsByMsg['h1:dm-a1:50']).toBeUndefined();
    expect(useWorkspaceStore.getState().loadingBodyByMsg['h1:dm-a1:50']).toBeUndefined();

    // User can immediately re-click after reconnect.
    sendSpy.mockClear();
    expect(useWorkspaceStore.getState().fetchThreadMessages('h1:dm-a1', { beforeId: 50, limit: 30 })).toBe(true);

    // P2-2: hasMoreAfter=true chains follow-up afterId fetch bounded at most 5 times.
    sendSpy.mockClear();
    for (let i = 0; i < 6; i += 1) {
      sendEnv({
        type: 'thread.messages.page',
        hostId: 'h1',
        threadId: 'dm-a1',
        body: {
          threadId: 'dm-a1',
          mode: 'after',
          hasMoreAfter: true,
          newestId: 200 + i,
          totalMessages: 300,
          messages: [{ id: 200 + i, from: 'a1', text: `Catchup ${i}`, ts: 20_000 + i }],
        },
      });
    }
    const afterFetches = sendSpy.mock.calls.filter(
      (call) =>
        call[0] === 'thread.messages.fetch' &&
        typeof (call[3] as Record<string, unknown> | undefined)?.afterId === 'number',
    );
    expect(afterFetches).toHaveLength(5);
    expect((afterFetches[0][3] as Record<string, unknown>).afterId).toBe(200);
    expect((afterFetches[4][3] as Record<string, unknown>).afterId).toBe(204);
  });
});
