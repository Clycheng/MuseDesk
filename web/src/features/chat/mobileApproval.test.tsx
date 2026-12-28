import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ThreadAttentionInfo } from '@musedesk/core';
import { RuntimeRecoveryBanner } from '@/components/RuntimeRecoveryBanner';
import { WorkflowApprovalCard } from '@/components/WorkflowCards';
import { AgentMessageRow } from '@/features/chat/AgentMessageRow';
import { ApprovalMessageCard, createApprovalSubmitGuard } from '@/features/chat/ApprovalMessageCard';
import { MobileAttentionBar, resolveMobileAttentionTarget } from '@/features/chat/MobileAttentionBar';
import type { Agent, ChatMessage, Host, Thread, WorkflowState } from '@/types/musedesk';

const host: Host = {
  id: 'h1',
  name: 'Mac Mini',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {},
  usage: {},
};

const agent: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: '顾言',
  role: '毒舌主编',
  engine: 'Codex',
  grad: 2,
  workspace: '/code/app',
  status: 'idle',
};

const group: Thread = {
  id: 'h1:g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: '内容交付组',
  agentId: '',
  members: [agent.id],
  lead: agent.id,
  workspace: '/code/app',
  workspaceId: 'ws_app',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

function makeTier1(threadId: string, urgentRed = true): ThreadAttentionInfo {
  return {
    threadId,
    threadType: 'group',
    workspaceId: 'ws_app',
    tier: 1,
    tier1Count: 1,
    kind: 'approval',
    unreadCount: 1,
    urgentRed,
    lastActivityTs: 100,
    latestSenderId: agent.id,
    firstUnreadMessageIndex: 0,
    firstUnreadMessageId: 'm1',
  };
}

describe('Mobile one-hand approval cards, submit lock, attention bar, and bubble layout (AC-2)', () => {
  it('renders ApprovalMessageCard, WorkflowApprovalCard, and RuntimeRecoveryBanner with full-width 44px thumb-bottom primary actions', () => {
    const cmdMsg: ChatMessage = {
      id: 'm_cmd',
      from: agent.id,
      text: '',
      ts: 100,
      approval: { kind: 'command', cmd: 'npm test', done: false },
    };
    const geekHtml = renderToStaticMarkup(
      <ApprovalMessageCard message={cmdMsg} isSimple={false} isOpen={false} onToggleExpand={() => {}} onAnswer={() => {}} />,
    );
    expect(geekHtml).toContain('flex-col-reverse');
    expect(geekHtml).toContain('min-h-[44px]');
    expect(geekHtml).toContain('w-full');
    // Primary approve button precedes decline in DOM so flex-col-reverse places it at bottom thumb zone
    expect(geekHtml.indexOf('approval-approve-btn')).toBeLessThan(geekHtml.indexOf('approval-decline-btn'));

    const simpleHtml = renderToStaticMarkup(
      <ApprovalMessageCard message={cmdMsg} isSimple isOpen={false} onToggleExpand={() => {}} onAnswer={() => {}} />,
    );
    expect(simpleHtml).toContain('flex-col-reverse');
    expect(simpleHtml.indexOf('approval-approve-btn')).toBeLessThan(simpleHtml.indexOf('approval-decline-btn'));

    const relayMsg: ChatMessage = {
      id: 'm_relay',
      from: agent.id,
      text: '',
      ts: 101,
      approval: {
        kind: 'relay_handoff',
        cmd: '目标群',
        done: false,
        relayPreview: { targetThreadId: 'h1:g_dev', targetName: '研发群', targetType: 'group', summary: '请评审方案' },
      },
    };
    const relayHtml = renderToStaticMarkup(
      <ApprovalMessageCard message={relayMsg} isSimple={false} isOpen={false} onToggleExpand={() => {}} onAnswer={() => {}} />,
    );
    expect(relayHtml).toContain('flex-col-reverse');
    expect(relayHtml.indexOf('relay-approve-once')).toBeLessThan(relayHtml.indexOf('relay-approve-decline'));

    const workflow: WorkflowState = {
      templateId: 'tpl-content-studio',
      gateMode: 'checkpoint',
      status: 'waiting_approval',
      currentStepIndex: 0,
      maxBounces: 2,
      activeRound: 1,
      updatedAt: 100,
      steps: [
        { stepId: 's1', title: '选题调研', agentId: agent.id, isReviewStep: false, status: 'done', bounceCount: 0, deliverables: [] },
        { stepId: 's2', title: '爆款初稿', agentId: agent.id, isReviewStep: false, status: 'pending', bounceCount: 0, deliverables: [] },
      ],
    };
    const wfHtml = renderToStaticMarkup(
      <WorkflowApprovalCard workflow={workflow} agents={[agent]} onApprove={() => {}} onRequestRevise={() => {}} />,
    );
    expect(wfHtml).toContain('flex-col-reverse');
    expect(wfHtml).toContain('min-h-[44px]');
    expect(wfHtml.indexOf('workflow-approve-btn')).toBeLessThan(wfHtml.indexOf('workflow-revise-btn'));

    const recoveryHtml = renderToStaticMarkup(
      <RuntimeRecoveryBanner
        threadId={group.id}
        status="awaiting_approval"
        hasSideEffect
        onResume={() => true}
        onClearStall={() => true}
      />,
    );
    expect(recoveryHtml).toContain('flex-col-reverse');
    expect(recoveryHtml).toContain('min-h-[44px]');
    expect(recoveryHtml.indexOf('runtime-recovery-continue-btn')).toBeLessThan(
      recoveryHtml.indexOf('runtime-recovery-stop-btn'),
    );
  });

  it('prevents double-click duplicate submissions and releases after timeout or reset', () => {
    vi.useFakeTimers();
    try {
      const onAnswer = vi.fn();
      const onRelease = vi.fn();
      const guard = createApprovalSubmitGuard(6000);

      expect(guard.tryInvoke(() => onAnswer(true), onRelease)).toBe(true);
      // Immediate second click is blocked
      expect(guard.tryInvoke(() => onAnswer(true), onRelease)).toBe(false);
      expect(onAnswer).toHaveBeenCalledTimes(1);
      expect(guard.isLocked()).toBe(true);

      // Releases cleanly after 6000ms fallback timeout
      vi.advanceTimersByTime(6000);
      expect(guard.isLocked()).toBe(false);
      expect(onRelease).toHaveBeenCalledTimes(1);

      expect(guard.tryInvoke(() => onAnswer(false))).toBe(true);
      expect(onAnswer).toHaveBeenCalledTimes(2);
      guard.reset();
      expect(guard.isLocked()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows MobileAttentionBar only when cross-thread Tier 1 blockers exist outside active thread', () => {
    const t1 = makeTier1('h1:g_blocked');
    expect(resolveMobileAttentionTarget({ tier1Total: 0, tier1Items: [], activeThreadId: 'h1:g1' })).toBeNull();
    expect(resolveMobileAttentionTarget({ tier1Total: 1, tier1Items: [t1], activeThreadId: 'h1:g_blocked' })).toBeNull();
    expect(resolveMobileAttentionTarget({ tier1Total: 1, tier1Items: [t1], activeThreadId: 'h1:g1' })?.threadId).toBe(
      'h1:g_blocked',
    );

    const hiddenHtml = renderToStaticMarkup(
      <MobileAttentionBar tier1Total={1} tier1Items={[t1]} activeThreadId="h1:g_blocked" onJumpToAttention={() => {}} />,
    );
    expect(hiddenHtml).toBe('');

    const visibleHtml = renderToStaticMarkup(
      <MobileAttentionBar tier1Total={2} tier1Items={[t1]} activeThreadId="h1:g1" onJumpToAttention={() => {}} />,
    );
    expect(visibleHtml).toContain('data-testid="mobile-attention-bar"');
    expect(visibleHtml).toContain('data-target-thread-id="h1:g_blocked"');
    expect(visibleHtml).toContain('min-h-[40px]');
  });

  it('places save-as-memory button in normal flow on mobile without negative-margin overlap', () => {
    const msg: ChatMessage = {
      id: 'm_txt',
      from: agent.id,
      text: '已整理好方案，请查看。',
      ts: 102,
      streaming: false,
    };
    const html = renderToStaticMarkup(
      <AgentMessageRow
        message={msg}
        origIdx={0}
        cont={false}
        sender={agent}
        activeHost={host}
        activeThread={group}
        hostAgentNames={[agent.name]}
        threads={[group]}
        uiMode="geek"
        isSimple={false}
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
    expect(html).toContain('data-testid="save-message-memory-btn"');
    // Negative offset must only apply at md+ breakpoint, never unprefixed on mobile
    expect(html).toContain('md:-bottom-3');
    expect(html).not.toMatch(/(?:^|[\s"])-bottom-3/);
  });
});
