import { describe, expect, it } from 'vitest';
import { formatMessageWithFileRefs } from '@/lib/workspaceFiles';
import type { Agent, ChatMessage, Thread } from '@/types/musedesk';
import type { HostAttentionSummary, ThreadAttentionInfo } from '@musedesk/core';
import {
  buildSimpleMixedChats,
  buildSortedGeekAgents,
  buildSortedGeekGroups,
  computeScopedNeedsMeStats,
  extractPreviewText,
  findLastPreviewMessage,
  formatDmPreviewText,
  formatThreadLastText,
  formatWorkspaceMessagePreview,
  resolveAggregateBadgeToneClass,
} from './workspaceAttentionHelpers';

const pickZh = (zh: string, _en: string) => zh;
const pickEn = (_zh: string, en: string) => en;

const makeThread = (id: string, type: 'group' | 'dm', messages: ChatMessage[], agentId = ''): Thread => ({
  id, rawId: id, hostId: 'h1', type, name: id, agentId, members: [], lead: '', workspace: '',
  writer: null, typing: [], messages, changes: 0,
});

const makeAgent = (id: string, name: string, status: Agent['status'] = 'idle'): Agent => ({
  id, rawId: id, hostId: 'h1', name, role: 'Dev', engine: 'Claude', workspace: '', grad: 1, status,
});

const makeAttn = (threadId: string, overrides: Partial<ThreadAttentionInfo>): ThreadAttentionInfo => ({
  threadId, threadType: 'group', workspaceId: 'ws_general', tier: 4, kind: 'none', urgentRed: false,
  tier1Count: 0, unreadCount: 0, firstUnreadMessageIndex: -1, firstUnreadMessageId: null,
  lastActivityTs: 100, latestSenderId: null, ...overrides,
});

describe('workspaceAttentionHelpers (pure Node)', () => {
  it('formats single and multi file reference previews', () => {
    expect(formatWorkspaceMessagePreview('hello', pickZh)).toBe('hello');
    const one = formatMessageWithFileRefs('请评审', [{ path: '/ws/spec.md', name: 'spec.md' }]);
    expect(formatWorkspaceMessagePreview(one, pickZh)).toBe('[spec.md] 请评审');
    const two = formatMessageWithFileRefs('', [{ path: '/ws/a.png', name: 'a.png' }, { path: '/ws/b.png', name: 'b.png' }]);
    expect(formatWorkspaceMessagePreview(two, pickZh)).toContain('[a.png 等 2 个文件]');
    expect(formatWorkspaceMessagePreview(two, pickEn)).toContain('[a.png +1]');
  });

  it('skips system messages and resolves adminReceipts, relayReceipts, and relayMeta priority', () => {
    const msgs: ChatMessage[] = [
      {
        id: '1', from: 'a1', text: '', ts: 10,
        relayReceipts: [{ id: 'r1', targetThreadId: 'g1', targetName: 'QA', targetType: 'group', mode: 'handoff', hopCount: 1, correlationId: 'c1', summary: 'ok', createdAt: 10 }],
      },
      {
        id: '2', from: 'a1', text: '', ts: 20,
        adminReceipts: [{ id: 'ad1', auditId: 'au1', status: 'partial_failed', summary: '2/3 OK', createdAt: 20 }],
      },
      { id: '3', from: 'system', text: 'sys noise', ts: 30 },
    ];
    const t = makeThread('g1', 'group', msgs);
    expect(findLastPreviewMessage(t)?.id).toBe('2');
    expect(extractPreviewText(msgs[1], pickZh)).toBe('部分已完成 · 2/3 OK');
    expect(extractPreviewText(msgs[0], pickZh)).toBe('已转交 QA');

    const relayMsg: ChatMessage = {
      id: '4', from: 'a1', text: '请复核', ts: 40,
      relayMeta: { fromAgentId: 'pm', fromAgentName: 'PM', fromThreadId: 'g0', mode: 'handoff', hopCount: 1, correlationId: 'c2' },
    };
    const tRelay = makeThread('g2', 'group', [relayMsg]);
    expect(formatThreadLastText(tRelay, { isSimple: false, pick: pickZh, agentById: () => undefined })).toBe('[转交] PM：请复核');
    expect(formatDmPreviewText(makeThread('dm1', 'dm', []), { isSimple: false, pick: pickZh })).toBe('');
    expect(formatDmPreviewText(makeThread('dm2', 'dm', [{ id: 'u1', from: 'user', text: 'hi', ts: 50 }]), { isSimple: false, pick: pickZh })).toBe('我：hi');
  });

  it('filters and sorts mixed chats, geek lists, scopedNeedsMeStats, and aggregate badge tones', () => {
    const gUrgent = makeThread('g_urgent', 'group', [{ id: 'm1', from: 'a1', text: 'help', ts: 200 }]);
    const gQuiet = makeThread('g_quiet', 'group', [{ id: 'm2', from: 'a1', text: 'ok', ts: 100 }]);
    const dmReply = makeThread('dm_a1', 'dm', [{ id: 'm3', from: 'a1', text: 'done', ts: 150 }], 'a1');
    const a1 = makeAgent('a1', '前端', 'working');
    const aNoDm = makeAgent('a2', '后端', 'idle');

    const summary: HostAttentionSummary = {
      byThreadId: {
        g_urgent: makeAttn('g_urgent', { tier: 1, kind: 'approval', tier1Count: 1, unreadCount: 2, lastActivityTs: 200 }),
        g_quiet: makeAttn('g_quiet', { tier: 4, kind: 'none', unreadCount: 0, lastActivityTs: 100 }),
        dm_a1: makeAttn('dm_a1', { threadType: 'dm', tier: 2, kind: 'reply_needed', unreadCount: 3, lastActivityTs: 150 }),
      },
      tier1Items: [], tier1Total: 1, replyNeededCount: 1, unreadTotal: 5, needsMeThreadCount: 2, aggregateBadgeCount: 5, byWorkspaceId: {},
    };

    const allMixed = buildSimpleMixedChats([gQuiet, gUrgent], [a1, aNoDm], [gQuiet, gUrgent, dmReply], summary, 'all');
    expect(allMixed.map((x) => x.thread.id)).toEqual(['g_urgent', 'dm_a1', 'g_quiet']);
    expect(allMixed.find((x) => x.thread.id === 'dm_a1')?.busy).toBe(true);

    const needsOnly = buildSimpleMixedChats([gQuiet, gUrgent], [a1, aNoDm], [gQuiet, gUrgent, dmReply], summary, 'needs_me');
    expect(needsOnly.map((x) => x.thread.id)).toEqual(['g_urgent', 'dm_a1']);
    expect(buildSortedGeekGroups([gQuiet, gUrgent], summary, 'needs_me').map((g) => g.id)).toEqual(['g_urgent']);
    expect(buildSortedGeekAgents([a1, aNoDm], [dmReply], summary, 'all').map((e) => e.a.id)).toEqual(['a1']);

    const stats = computeScopedNeedsMeStats([gQuiet, gUrgent], [a1, aNoDm], [dmReply], summary);
    expect(stats).toEqual({ count: 2, hasTier1: true, unreadCount: 5, unreadThreadIds: ['g_urgent', 'dm_a1'] });

    expect(resolveAggregateBadgeToneClass('urgent')).toContain('#d92d20');
    expect(resolveAggregateBadgeToneClass('reply')).toContain('--accent');
    expect(resolveAggregateBadgeToneClass('unread')).toContain('#e5e7eb');
  });
});
