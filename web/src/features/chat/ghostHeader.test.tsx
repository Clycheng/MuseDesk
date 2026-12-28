import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { AgentMessageRow, hasVisibleAgentMessageContent } from '@/features/chat/AgentMessageRow';
import { ChatFeedTrailingCards, shouldSuppressTypingIndicator } from '@/features/chat/ChatFeedTrailingCards';
import { clearAllCompletionTimers, streamingMsgId } from '@/stores/slices/storeHelpers';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, ChatMessage, Host, Thread } from '@/types/musedesk';

const mockHost: Host = {
  id: 'h1',
  name: 'Mac Mini',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {
    claude: { installed: true, logged: true, account: 'dev@musedesk.cc' },
  },
  usage: {},
};

const agentA: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: '顾言',
  role: '毒舌主编',
  engine: 'Claude Code',
  grad: 2,
  workspace: '/code/app',
  status: 'working',
};

const agentB: Agent = {
  id: 'h1:a2',
  rawId: 'a2',
  hostId: 'h1',
  name: '周航',
  role: '全栈开发',
  engine: 'Codex',
  grad: 4,
  workspace: '/code/app',
  status: 'working',
};

const mockGroup: Thread = {
  id: 'h1:g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: 'MuseDesk项目',
  agentId: '',
  members: [agentA.id, agentB.id],
  lead: agentA.id,
  workspace: '/code/app',
  workspaceId: 'ws_app',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

describe('US-03F5 ghost header & duplicate typing indicator fix', () => {
  beforeEach(() => {
    clearAllCompletionTimers();
    for (const k of Object.keys(streamingMsgId)) delete streamingMsgId[k];
    useWorkspaceStore.setState({
      hosts: [mockHost],
      activeHostId: mockHost.id,
      agents: [agentA, agentB],
      threads: [{ ...mockGroup, typing: [], messages: [] }],
      activeThreadId: mockGroup.id,
      runtimeRecoveryByThread: {},
    });
  });

  const sendEnv = (env: { type: string; hostId?: string; threadId?: string; agentId?: string; body?: Record<string, unknown> }) =>
    useWorkspaceStore.getState().handleEnvelope({ v: 1, ...env });

  it('ignores empty memory.retrieved citations and leading whitespace-only thought.delta', () => {
    sendEnv({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'g1',
      agentId: 'a1',
      body: { kind: 'turn.started', engine: 'claude' },
    });
    expect(useWorkspaceStore.getState().threads[0].typing).toEqual(['h1:a1']);

    // Empty memory.retrieved must NOT insert a ghost empty message
    sendEnv({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'g1',
      agentId: 'a1',
      body: { kind: 'memory.retrieved', citations: [] },
    });
    expect(useWorkspaceStore.getState().threads[0].messages).toHaveLength(0);
    expect(useWorkspaceStore.getState().threads[0].typing).toEqual(['h1:a1']);

    // Leading whitespace-only thought.delta must NOT create a ghost empty message
    sendEnv({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'g1',
      agentId: 'a1',
      body: { kind: 'thought.delta', delta: '   \n\t  ' },
    });
    expect(useWorkspaceStore.getState().threads[0].messages).toHaveLength(0);
    expect(useWorkspaceStore.getState().threads[0].typing).toEqual(['h1:a1']);

    // Non-empty thought.delta creates the message and clears typing; subsequent whitespace appends normally
    sendEnv({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'g1',
      agentId: 'a1',
      body: { kind: 'thought.delta', delta: '先排查根因' },
    });
    sendEnv({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'g1',
      agentId: 'a1',
      body: { kind: 'thought.delta', delta: '\n' },
    });
    expect(useWorkspaceStore.getState().threads[0].messages).toHaveLength(1);
    expect(useWorkspaceStore.getState().threads[0].messages[0].thought).toBe('先排查根因\n');
    expect(useWorkspaceStore.getState().threads[0].typing).toEqual([]);

    // Non-empty memory.retrieved attaches citations to the streaming message
    sendEnv({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'g1',
      agentId: 'a1',
      body: {
        kind: 'memory.retrieved',
        citations: [{ kind: 'doc', id: 'd1', title: '架构文档' }],
      },
    });
    expect(useWorkspaceStore.getState().threads[0].messages[0].citations).toHaveLength(1);
  });

  it('returns null from AgentMessageRow when a message has zero visible content', () => {
    const emptyVariants: ChatMessage[] = [
      { id: 'e1', from: agentA.id, text: '', ts: 1 },
      { id: 'e2', from: agentA.id, text: '   \n  ', citations: [], thought: '  ', workLog: [], ts: 2 },
      {
        id: 'e3',
        from: agentA.id,
        text: '',
        approval: { kind: 'command', cmd: 'npm test', done: true, decision: 'approved' },
        ts: 3,
      },
    ];

    for (const m of emptyVariants) {
      expect(hasVisibleAgentMessageContent(m)).toBe(false);
      const html = renderToStaticMarkup(
        <AgentMessageRow
          message={m}
          origIdx={0}
          cont={false}
          sender={agentA}
          activeHost={mockHost}
          activeThread={mockGroup}
          hostAgentNames={[agentA.name]}
          threads={[mockGroup]}
          uiMode="simple"
          isSimple
          isApprovalExpanded={false}
          attachmentCache={{}}
          attachmentTextCache={{}}
          attachmentLoading={{}}
          onToggleApprovalExpand={() => {}}
          onRequestAttachmentPreview={() => {}}
          onOpenLightbox={() => {}}
          onOpenInlineFilePreview={() => {}}
          onOpenLocalImage={() => {}}
          onOpenLocalFile={() => {}}
          onPinConstraint={() => {}}
          onJumpThread={() => {}}
          onJumpToAttentionThread={() => {}}
          onSwitchToGeek={() => {}}
          onAnswerPermission={() => {}}
        />,
      );
      expect(html).toBe('');
    }

    // Valid visible payloads still render
    expect(hasVisibleAgentMessageContent({ id: 'v1', from: agentA.id, text: '已修复', ts: 4 })).toBe(true);
    expect(
      hasVisibleAgentMessageContent({
        id: 'v2',
        from: agentA.id,
        text: '',
        citations: [{ kind: 'skill', id: 's1', title: 'review' }],
        ts: 5,
      }),
    ).toBe(true);
    expect(
      hasVisibleAgentMessageContent({
        id: 'v3',
        from: agentA.id,
        text: '',
        workLog: [{ id: 'w1', name: 'Read', summary: 'Reading file', status: 'running', ts: 6 }],
        ts: 6,
      }),
    ).toBe(true);
    expect(
      hasVisibleAgentMessageContent({
        id: 'v4',
        from: agentA.id,
        text: '',
        approval: { kind: 'command', cmd: 'npm test', done: false },
        ts: 7,
      }),
    ).toBe(true);
  });

  it('suppresses duplicate typing bubble when the agent already has a visible trailing streaming message', () => {
    const visibleStreamingA: ChatMessage = {
      id: 'st_a',
      from: agentA.id,
      text: '正在输出结论…',
      streaming: true,
      ts: 10,
    };
    const completedA: ChatMessage = {
      id: 'done_a',
      from: agentA.id,
      text: '上一轮已完成',
      streaming: false,
      ts: 5,
    };
    const ghostStreamingA: ChatMessage = {
      id: 'ghost_a',
      from: agentA.id,
      text: '',
      streaming: true,
      ts: 11,
    };

    // Visible trailing streaming message suppresses duplicate typing bubble for A, but keeps B
    expect(shouldSuppressTypingIndicator([completedA, visibleStreamingA], agentA.id)).toBe(true);
    expect(shouldSuppressTypingIndicator([completedA, visibleStreamingA], agentB.id)).toBe(false);

    // Completed message or invisible ghost streaming message does NOT suppress typing feedback
    expect(shouldSuppressTypingIndicator([completedA], agentA.id)).toBe(false);
    expect(shouldSuppressTypingIndicator([completedA, ghostStreamingA], agentA.id)).toBe(false);

    const threadWithDupTyping: Thread = {
      ...mockGroup,
      typing: [agentA.id, agentB.id],
      messages: [completedA, visibleStreamingA],
    };
    const agentsById = new Map([
      [agentA.id, agentA],
      [agentB.id, agentB],
    ]);
    const html = renderToStaticMarkup(
      <ChatFeedTrailingCards
        activeHost={mockHost}
        activeThread={threadWithDupTyping}
        agents={[agentA, agentB]}
        isSimple
        highlightedStepId={null}
        renderedDeliverableIds={new Set()}
        renderedApproval={false}
        agentById={(id) => (id ? agentsById.get(id) : undefined)}
        onOpenLocalFile={() => {}}
        onDownloadLocalFile={() => {}}
        onWorkflowAction={() => {}}
        onSetWorkflowPromptMode={() => {}}
        onRelayCheckpointAction={() => {}}
      />,
    );

    expect(html).not.toContain(`data-typing-agent-id="${agentA.id}"`);
    expect(html).toContain(`data-typing-agent-id="${agentB.id}"`);
  });
});
