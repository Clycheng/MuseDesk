import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentMessageRow } from '@/features/chat/AgentMessageRow';
import { ChatMessageFeed } from '@/features/chat/ChatMessageFeed';
import { CommandPaletteRemoteSection } from '@/features/search/CommandPaletteRemoteSection';
import {
  extractCenteredSnippet,
  jumpToSearchedMessage,
  resolveFullThreadId,
  scheduleDebouncedWorkspaceSearch,
  searchMemberLocal,
  searchWorkspaceRemote,
  type WorkspaceDocHit,
  type WorkspaceMessageHit,
  type WorkspaceSearchResult,
} from '@/features/search/workspaceSearchClient';
import { CommandPalette, shouldRenderPaletteContent } from '@/features/sidebar/CommandPalette';
import { hostWS } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, ChatMessage, Host, SharedDoc, Thread, WorkspaceInfo, WsEnvelope } from '@/types/musedesk';

function createMockWindow() {
  const listeners = new Map<string, Set<EventListener>>();
  return {
    listeners,
    addEventListener(type: string, fn: EventListener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(fn);
    },
    removeEventListener(type: string, fn: EventListener) {
      listeners.get(type)?.delete(fn);
    },
    emitEnvelope(env: WsEnvelope) {
      const evt = { detail: env } as unknown as Event;
      for (const fn of listeners.get('musedesk:ws-envelope') ?? []) fn(evt);
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
}

const WORKSPACES: WorkspaceInfo[] = [
  { id: 'ws_alpha', name: 'Alpha 空间', rootPath: '/ws/alpha', sessionCount: 1, docCount: 1, lastActiveAt: 100 },
  { id: 'ws_beta', name: 'Beta 空间', rootPath: '/ws/beta', sessionCount: 1, docCount: 1, lastActiveAt: 100 },
];

const AGENT_A: Agent = {
  id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: '研发', role: '后端', engine: 'Claude',
  workspace: '/ws/alpha', grad: 1, status: 'idle',
};

const THREAD_ALPHA: Thread = {
  id: 'h1:grp_alpha', rawId: 'grp_alpha', hostId: 'h1', type: 'group', name: 'Alpha 预算群',
  agentId: '', members: ['h1:a1'], lead: 'h1:a1', workspace: '/ws/alpha', workspaceId: 'ws_alpha',
  writer: null, typing: [], changes: 0,
  messages: [
    { id: 'm_sys', dbId: 1, from: 'system', text: '系统提示：预算初始化', ts: 100 },
    { id: 'm_u1', dbId: 42, from: 'user', text: '请核对 Q3 预算方案\n<!--MUSEDESK_DETAILS-->\n详细科目表', ts: 200 },
    { id: 'm_a1', dbId: 43, from: 'h1:a1', text: '预算表已核对完成，无超支风险。', ts: 300 },
  ],
};

const THREAD_BETA: Thread = {
  id: 'h1:grp_beta', rawId: 'grp_beta', hostId: 'h1', type: 'group', name: 'Beta 群',
  agentId: '', members: [], lead: '', workspace: '/ws/beta', workspaceId: 'ws_beta',
  writer: null, typing: [], changes: 0,
  messages: [{ id: 'm_b1', dbId: 99, from: 'user', text: 'Beta 空间预算机密', ts: 400 }],
};

const DOCS: SharedDoc[] = [
  {
    id: 'doc_a', workspaceId: 'ws_alpha', sourceEngine: 'Claude', title: 'Alpha 预算白皮书',
    sourcePath: '/ws/alpha/budget.md', mirrorPath: '', pinned: false, summary: '2026 预算控制标准', updatedAt: 500,
  },
  {
    id: 'doc_b', workspaceId: 'ws_beta', sourceEngine: 'Codex', title: 'Beta 预算草稿',
    sourcePath: '/ws/beta/budget.md', mirrorPath: '', pinned: false, summary: 'Beta 机密预算', updatedAt: 600,
  },
];

describe('US-03K1 workspace search client, member isolation & jump highlight (AC-2, AC-3)', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true, writable: true });
  });

  it('keeps member-mode search 100% local with zero WS envelopes, strict workspace isolation, and marker stripping (AC-2)', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const localRes = searchMemberLocal([THREAD_ALPHA, THREAD_BETA], DOCS, '预算', 15, 'ws_alpha', WORKSPACES);

    expect(sendSpy).not.toHaveBeenCalled();
    expect(localRes.ok).toBe(true);
    expect(localRes.messages.map((m) => m.dbId)).toEqual([43, 42]);
    expect(localRes.messages.some((m) => m.messageId === 'm_sys')).toBe(false);
    expect(localRes.messages.some((m) => m.threadId === THREAD_BETA.id)).toBe(false);
    expect(localRes.messages[1].snippet).not.toContain('MUSEDESK_DETAILS');
    expect(localRes.docs.map((d) => d.id)).toEqual(['doc_a']);

    const memberHost: Host = {
      id: 'h1', name: 'Shared Mac', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online',
      accessRole: 'member', engines: {}, usage: {},
    };
    const memberHtml = renderToStaticMarkup(
      <CommandPalette
        open
        onOpenChange={() => {}}
        activeHost={memberHost}
        hostAgents={[AGENT_A]}
        hostThreads={[THREAD_ALPHA]}
        workspaces={WORKSPACES}
        selectedWorkspaceId="ws_alpha"
        activeThreadId={null}
        attentionByThreadId={{}}
        onSelectThread={() => {}}
      />,
    );
    expect(memberHtml).toContain('data-testid="command-palette-scope-badge"');
    expect(memberHtml).toMatch(/已授权范围|Authorized Scope/);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('debounces workspace.search by 200ms, sends once per burst, and drops stale requestId / workspace-switch responses (AC-3)', async () => {
    vi.useFakeTimers();
    const mockWin = createMockWindow();
    Object.defineProperty(globalThis, 'window', { value: mockWin, configurable: true, writable: true });

    const sent: Array<{ type: string; body: Record<string, unknown> }> = [];
    vi.spyOn(hostWS, 'send').mockImplementation((type, _t, _a, body) => {
      sent.push({ type, body: (body || {}) as Record<string, unknown> });
      return true;
    });

    let seq = 0;
    const received: WorkspaceSearchResult[] = [];
    const cancelFirst = scheduleDebouncedWorkspaceSearch({
      workspaceId: 'ws_alpha', query: '预', delayMs: 200,
      getSeq: () => seq, nextSeq: () => ++seq, onResult: (r) => received.push(r),
    });
    vi.advanceTimersByTime(100);
    cancelFirst(); // User typed next char before 200ms

    const cancelSecond = scheduleDebouncedWorkspaceSearch({
      workspaceId: 'ws_alpha', query: '预算', delayMs: 200,
      getSeq: () => seq, nextSeq: () => ++seq, onResult: (r) => received.push(r),
    });
    vi.advanceTimersByTime(199);
    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].type).toBe('workspace.search');
    expect(sent[0].body.workspaceId).toBe('ws_alpha');
    expect(sent[0].body.query).toBe('预算');
    const req1 = String(sent[0].body.requestId);

    // Stale/mismatched requestId envelope must be ignored
    mockWin.emitEnvelope({
      v: 1, type: 'workspace.search.result', hostId: 'h1',
      body: { ok: true, requestId: 'stale_other_req', workspaceId: 'ws_beta', query: '预算', messages: [], docs: [] },
    });
    await Promise.resolve();
    expect(received).toHaveLength(0);

    // Simulate switching workspace before response arrives: cancels in-flight search & bumps seq
    seq += 1;
    cancelSecond();
    expect(mockWin.listeners.get('musedesk:ws-envelope')?.size ?? 0).toBe(0);

    mockWin.emitEnvelope({
      v: 1, type: 'workspace.search.result', hostId: 'h1',
      body: { ok: true, requestId: req1, workspaceId: 'ws_alpha', query: '预算', messages: [{ messageId: 'm1', dbId: 10, threadId: 'grp_alpha', threadName: 'Alpha', threadType: 'group', sender: 'user', snippet: '预算', ts: 1 }], docs: [] },
    });
    await Promise.resolve();
    expect(received).toHaveLength(0);

    // Fresh direct remote call resolves exact payload cleanly
    const directPromise = searchWorkspaceRemote('ws_alpha', '预算', 'req_fresh_2', { limit: 15 });
    const req2 = String(sent[1].body.requestId);
    expect(req2).toBe('req_fresh_2');
    mockWin.emitEnvelope({
      v: 1, type: 'workspace.search.result', hostId: 'h1',
      body: {
        ok: true, requestId: 'req_fresh_2', workspaceId: 'ws_alpha', query: '预算',
        messages: [{ messageId: 'm_u1', dbId: 42, threadId: 'grp_alpha', threadName: 'Alpha 预算群', threadType: 'group', sender: 'user', snippet: '核对 Q3 预算方案', ts: 200 }],
        docs: [{ id: 'doc_a', title: 'Alpha 预算白皮书', summary: '2026 预算控制标准', sourceEngine: 'Claude', updatedAt: 500 }],
      },
    });
    const directRes = await directPromise;
    expect(directRes.ok).toBe(true);
    expect(directRes.messages).toHaveLength(1);
    expect(directRes.docs).toHaveLength(1);
    expect(mockWin.listeners.get('musedesk:ws-envelope')?.size ?? 0).toBe(0);
  });

  it('jumps to data-message-db-id DOM node, backfills up to 2 history pages if older, and applies 2s highlight ring (AC-3)', async () => {
    vi.useFakeTimers();
    const classSet = new Set<string>();
    const scrollIntoView = vi.fn();
    let domReady = false;
    const targetEl = {
      scrollIntoView,
      classList: {
        add: (...cls: string[]) => cls.forEach((c) => classSet.add(c)),
        remove: (...cls: string[]) => cls.forEach((c) => classSet.delete(c)),
      },
      getAttribute: (name: string) => (name === 'data-message-id' ? 'm_old' : null),
    };
    Object.defineProperty(globalThis, 'document', {
      value: {
        querySelector: (sel: string) => (domReady && sel === '[data-message-db-id="15"]' ? targetEl : null),
        querySelectorAll: () => (domReady ? [targetEl] : []),
      },
      configurable: true,
      writable: true,
    });

    const fetchSpy = vi.fn(() => {
      domReady = true;
      return true;
    });
    vi.spyOn(useWorkspaceStore, 'getState').mockReturnValue({
      ...useWorkspaceStore.getState(),
      threads: [{ ...THREAD_ALPHA, hasMoreBefore: true, messages: [{ id: 'm_u1', dbId: 42, from: 'user', text: 'new', ts: 200 }] }],
      loadingOlderByThread: {},
      fetchThreadMessages: fetchSpy,
    });

    const jumpPromise = jumpToSearchedMessage('h1', 'grp_alpha', 'm_old', 15, { maxWaitMs: 600, pollMs: 50, highlightMs: 2000 });
    await vi.advanceTimersByTimeAsync(120);
    const jumped = await jumpPromise;

    expect(jumped).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith('h1:grp_alpha', { beforeId: 42, limit: 30 });
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    expect(classSet.has('ring-2')).toBe(true);

    vi.advanceTimersByTime(2000);
    expect(classSet.has('ring-2')).toBe(false);
    expect(resolveFullThreadId('h1', 'grp_alpha')).toBe('h1:grp_alpha');
    expect(extractCenteredSnippet('前缀<!--MUSEDESK_DETAILS-->中间命中预算关键词后缀', '预算', 20)).not.toContain('MUSEDESK_DETAILS');
  });

  it('renders message/doc search sections, inline doc preview, and DOM message ID anchors on user & agent bubbles (AC-3)', () => {
    const msgHit: WorkspaceMessageHit = {
      messageId: 'm_u1', dbId: 42, threadId: 'grp_alpha', threadName: 'Alpha 预算群',
      threadType: 'group', sender: 'user', snippet: '请核对 Q3 预算方案', ts: 200,
    };
    const docHit: WorkspaceDocHit = {
      id: 'doc_a', title: 'Alpha 预算白皮书', summary: '2026 预算控制标准', sourceEngine: 'Claude', updatedAt: 500,
    };
    const noop = () => {};

    const listHtml = renderToStaticMarkup(
      <CommandPaletteRemoteSection
        query="预算" loading={false} error={null} messages={[msgHit]} docs={[docHit]}
        activeDoc={null} isMemberScope={false} onSelectMessage={noop} onSelectDoc={noop} onCloseDoc={noop}
      />,
    );
    expect(listHtml).toContain('data-testid="palette-messages-section"');
    expect(listHtml).toContain('data-testid="palette-message-hit"');
    expect(listHtml).toContain('data-message-db-id="42"');
    expect(listHtml).toContain('data-testid="palette-docs-section"');
    expect(listHtml).toContain('data-testid="palette-doc-hit"');
    expect(listHtml).toContain('<mark');

    const previewHtml = renderToStaticMarkup(
      <CommandPaletteRemoteSection
        query="预算" loading={false} error={null} messages={[msgHit]} docs={[docHit]}
        activeDoc={docHit} isMemberScope={false} onSelectMessage={noop} onSelectDoc={noop} onCloseDoc={noop}
      />,
    );
    expect(previewHtml).toContain('data-testid="palette-doc-preview"');
    expect(previewHtml).toContain('data-testid="palette-doc-preview-back"');
    expect(previewHtml).toContain('data-testid="palette-doc-preview-copy"');
    expect(previewHtml).toContain('2026');

    const ownerHost: Host = {
      id: 'h1', name: 'Dev Mac', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online',
      accessRole: 'owner', engines: {}, usage: {},
    };
    const userMsg: ChatMessage = { id: 'm_u1', dbId: 42, from: 'user', text: '预算核对', ts: 200 };
    const agentMsg: ChatMessage = { id: 'm_a1', dbId: 43, from: 'h1:a1', text: '已完成预算审核', ts: 300 };

    const feedHtml = renderToStaticMarkup(
      <ChatMessageFeed
        activeHost={ownerHost}
        activeThread={{ ...THREAD_ALPHA, messages: [userMsg] }}
        agents={[AGENT_A]} hostAgents={[AGENT_A]} threads={[THREAD_ALPHA]}
        uiMode="simple" isSimple sessionDividerAnchor={null} highlightedStepId={null}
        expandedApprovals={{}} setExpandedApprovals={noop}
        attachmentCache={{}} attachmentTextCache={{}} attachmentLoading={{}}
        agentById={() => AGENT_A} isHiddenCompletedApproval={() => false}
        onRequestAttachmentPreview={noop} onOpenLightbox={noop} onOpenInlineFilePreview={noop}
        onOpenLocalImage={noop} onOpenLocalFile={noop} onDownloadLocalFile={noop}
        onOpenMemory={noop} onPinConstraint={noop} onJumpThread={noop} onJumpToAttentionThread={noop}
        onSwitchToGeek={noop} onAnswerPermission={noop} onWorkflowAction={noop}
        onSetWorkflowPromptMode={noop} onRelayCheckpointAction={noop}
      />,
    );
    expect(feedHtml).toContain('data-message-id="m_u1"');
    expect(feedHtml).toContain('data-message-db-id="42"');

    const agentHtml = renderToStaticMarkup(
      <AgentMessageRow
        message={agentMsg} origIdx={1} cont={false} sender={AGENT_A}
        activeHost={ownerHost} activeThread={THREAD_ALPHA} hostAgentNames={['研发']}
        threads={[THREAD_ALPHA]} uiMode="simple" isSimple isApprovalExpanded={false}
        attachmentCache={{}} attachmentTextCache={{}} attachmentLoading={{}}
        onToggleApprovalExpand={noop} onRequestAttachmentPreview={noop} onOpenLightbox={noop}
        onOpenInlineFilePreview={noop} onOpenLocalImage={noop} onOpenLocalFile={noop}
        onPinConstraint={noop} onJumpThread={noop} onJumpToAttentionThread={noop}
        onSwitchToGeek={noop} onAnswerPermission={noop}
      />,
    );
    expect(agentHtml).toContain('data-message-id="m_a1"');
    expect(agentHtml).toContain('data-message-db-id="43"');
  });

  it('keeps remote error banner visible when local and remote hit counts are zero (Wave 6C CR P2-1 / AC-4)', () => {
    expect(shouldRenderPaletteContent(0, false, null)).toBe(false);
    expect(shouldRenderPaletteContent(0, false, '')).toBe(false);
    expect(shouldRenderPaletteContent(0, true, null)).toBe(true);
    expect(shouldRenderPaletteContent(2, false, null)).toBe(true);
    expect(shouldRenderPaletteContent(0, false, '宿主机离线')).toBe(true);
    expect(shouldRenderPaletteContent(0, false, '搜索失败')).toBe(true);

    const noop = () => {};
    const errHtml = renderToStaticMarkup(
      <CommandPaletteRemoteSection
        query="预算" loading={false} error="宿主机离线" messages={[]} docs={[]}
        activeDoc={null} isMemberScope={false} onSelectMessage={noop} onSelectDoc={noop} onCloseDoc={noop}
      />,
    );
    expect(errHtml).toContain('data-testid="palette-remote-error"');
    expect(errHtml).toContain('宿主机离线');

    const offlineHtml = renderToStaticMarkup(
      <CommandPaletteRemoteSection
        query="预算" loading={false} error="offline" messages={[]} docs={[]}
        activeDoc={null} isMemberScope={false} onSelectMessage={noop} onSelectDoc={noop} onCloseDoc={noop}
      />,
    );
    expect(offlineHtml).toContain('data-testid="palette-remote-error"');
  });
});
