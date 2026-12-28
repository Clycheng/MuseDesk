import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeThreadAttention } from '@musedesk/core';
import { DraftPlanApprovalCard } from '@/features/chat/DraftPlanApprovalCard';
import { useI18nStore } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { DraftPlanItem, Host } from '@/types/musedesk';

function makeHost(id = 'h1'): Host {
  return {
    id,
    name: 'Dev Mac',
    os: 'macOS',
    arch: 'arm64',
    kind: 'mac',
    status: 'online',
    usage: {},
    engines: {
      claude: { logged: true, installed: true, account: 'dev@example.com' },
    },
  };
}

const sampleDraftPayload = JSON.stringify({
  workspaceId: 'ws_general',
  workspacePath: '/Users/demo/.musedesk/general',
  title: '创建 MuseDesk Bug 反馈群',
  summary: '创建 3 人精简 Bug 反馈群（复用现有成员）',
  createGroups: [{ name: 'MuseDesk Bug 反馈群', existingAgentIds: ['a1', 'a2', 'a3'] }],
});

describe('US-03F7 draft plan approval workflow', () => {
  beforeEach(() => {
    useI18nStore.setState({ locale: 'zh-CN' });
    if (typeof globalThis.window === 'undefined') {
      Object.defineProperty(globalThis, 'window', {
        value: {
          setTimeout: globalThis.setTimeout.bind(globalThis),
          clearTimeout: globalThis.clearTimeout.bind(globalThis),
          dispatchEvent: () => true,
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
      pendingSelectThreadId: null,
      workspaces: [],
      selectedWorkspaceId: 'all',
      pendingDraftsByHost: {},
      draftActionBusyById: {},
      flashText: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const sendEnv = (env: { type: string; hostId?: string; threadId?: string; body?: Record<string, unknown> }) =>
    useWorkspaceStore.getState().handleEnvelope({ v: 1, ...env });

  it('hydrates pendingDrafts from host.state, handles draft.created, elevates Tier 1 attention, and dispatches exact approve/reject WS payloads', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);

    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        agents: [{ id: 'a_sec', name: '全局秘书', role: 'Admin', engine: 'antigravity', status: 'idle' }],
        threads: [{ id: 'dm-a_sec', type: 'dm', name: '全局秘书', agentId: 'a_sec', members: ['a_sec'], messages: [] }],
        pendingDrafts: [
          {
            id: 'draft_1',
            workspaceId: 'ws_general',
            sourceThreadId: 'dm-a_sec',
            title: '创建 MuseDesk Bug 反馈群',
            payloadJson: sampleDraftPayload,
            payloadHash: 'sha256_abc123',
            status: 'pending',
            createdAt: 1700000001000,
          },
        ],
      },
    });

    let st = useWorkspaceStore.getState();
    expect(st.pendingDraftsByHost.h1).toHaveLength(1);
    let secThread = st.threads.find((t) => t.id === 'h1:dm-a_sec');
    expect(secThread?.pendingDraftCount).toBe(1);
    const att = computeThreadAttention(secThread!, undefined, []);
    expect(att.tier).toBe(1);
    expect(att.kind).toBe('approval');

    // Approve sends exact draftId, workspaceId, payloadHash and sets busy state
    expect(st.approveDraftPlan('draft_1', '同意建群')).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith('draft.approve', 'dm-a_sec', '', {
      draftId: 'draft_1',
      workspaceId: 'ws_general',
      payloadHash: 'sha256_abc123',
      ownerNote: '同意建群',
    });
    expect(useWorkspaceStore.getState().draftActionBusyById.draft_1).toBe('approving');

    // Approval result clears pending draft, busy flag, pendingDraftCount, and sets pendingSelectThreadId
    sendEnv({
      type: 'draft.approve.result',
      hostId: 'h1',
      body: {
        ok: true,
        result: { draftId: 'draft_1', workspaceId: 'ws_general', createdGroupId: 'g_bug_1' },
      },
    });
    st = useWorkspaceStore.getState();
    expect(st.pendingDraftsByHost.h1).toHaveLength(0);
    expect(st.draftActionBusyById.draft_1).toBeUndefined();
    secThread = st.threads.find((t) => t.id === 'h1:dm-a_sec');
    expect(secThread?.pendingDraftCount).toBe(0);
    expect(st.pendingSelectThreadId).toBe('h1:g_bug_1');

    // New draft.created live push followed by reject
    sendEnv({
      type: 'draft.created',
      hostId: 'h1',
      threadId: 'dm-a_sec',
      body: {
        draft: {
          id: 'draft_2',
          workspaceId: 'ws_general',
          sourceThreadId: 'dm-a_sec',
          title: '待驳回草案',
          payloadJson: sampleDraftPayload,
          payloadHash: 'sha256_def456',
          status: 'pending',
          createdAt: 1700000002000,
        },
      },
    });
    expect(useWorkspaceStore.getState().pendingDraftsByHost.h1).toHaveLength(1);
    expect(useWorkspaceStore.getState().rejectDraftPlan('draft_2', '暂不需要')).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith('draft.reject', 'dm-a_sec', '', {
      draftId: 'draft_2',
      workspaceId: 'ws_general',
      ownerNote: '暂不需要',
    });

    sendEnv({
      type: 'draft.updated',
      hostId: 'h1',
      body: {
        draft: {
          id: 'draft_2',
          workspaceId: 'ws_general',
          sourceThreadId: 'dm-a_sec',
          title: '待驳回草案',
          payloadJson: sampleDraftPayload,
          payloadHash: 'sha256_def456',
          status: 'rejected',
          createdAt: 1700000002000,
        },
      },
    });
    expect(useWorkspaceStore.getState().pendingDraftsByHost.h1).toHaveLength(0);
    expect(useWorkspaceStore.getState().threads.find((t) => t.id === 'h1:dm-a_sec')?.pendingDraftCount).toBe(0);
  });

  it('renders DraftPlanApprovalCard preview, buttons, and busy/offline disabled states', () => {
    const draft: DraftPlanItem = {
      id: 'draft_ui_1',
      hostId: 'h1',
      workspaceId: 'ws_general',
      sourceThreadId: 'dm-a_sec',
      title: '创建 MuseDesk Bug 反馈群',
      payloadJson: sampleDraftPayload,
      payloadHash: 'sha256_ui',
      status: 'pending',
      createdAt: 1700000001000,
    };

    const html = renderToStaticMarkup(
      <DraftPlanApprovalCard
        draft={draft}
        hostOffline={false}
        onApprove={() => {}}
        onReject={() => {}}
      />,
    );
    expect(html).toContain('data-testid="draft-plan-approval-card"');
    expect(html).toContain('draft_ui_1');
    expect(html).toContain('MuseDesk Bug 反馈群');
    expect(html).toMatch(/批准并执行|Approve &amp; Apply/);
    expect(html).toMatch(/驳回草案|Reject/);

    const busyHtml = renderToStaticMarkup(
      <DraftPlanApprovalCard
        draft={draft}
        busyState="approving"
        hostOffline={false}
        onApprove={() => {}}
        onReject={() => {}}
      />,
    );
    expect(busyHtml).toMatch(/执行中|Applying/);
    expect(busyHtml).toContain('disabled=""');

    const deleteDraft: DraftPlanItem = {
      ...draft,
      id: 'draft_ui_del',
      payloadJson: JSON.stringify({
        summary: '清理过期员工与群组',
        updateGroups: [{ groupId: 'g_dev', addAgentIds: ['a_new'], removeAgentIds: ['a_old'], leadAgentId: 'a_new' }],
        deleteAgents: [{ id: 'a_1', name: '旧研发', workspaceLabel: 'MuseDesk', messageCount: 12, memoryCount: 3 }],
        deleteGroups: [{ id: 'g_1', name: '旧群', workspaceLabel: 'MuseDesk', messageCount: 40, memoryCount: 5 }],
      }),
    };
    const delHtml = renderToStaticMarkup(
      <DraftPlanApprovalCard
        draft={deleteDraft}
        hostOffline={false}
        onApprove={() => {}}
        onReject={() => {}}
      />,
    );
    expect(delHtml).toContain('data-testid="draft-plan-update-groups"');
    expect(delHtml).toContain('g_dev');
    expect(delHtml).toContain('data-testid="draft-plan-delete-warning"');
    expect(delHtml).toContain('旧研发');
    expect(delHtml).toContain('旧群');
    expect(delHtml).toMatch(/12 条消息|12 msgs/);
    expect(delHtml).toMatch(/5 条记忆|5 memories/);
  });
});
