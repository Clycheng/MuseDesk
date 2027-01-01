import { describe, expect, it } from 'vitest';
import type { DraftPlanItem, Thread } from '@/types/musedesk';
import {
  applyPendingDraftCounts,
  clearBusyId,
  type DraftActionBusyState,
  mergeWorkspaceDraftList,
  parseDraftPlanItem,
  reconcilePendingDraftsForHost,
  removeDraftById,
  upsertPendingDraft,
} from './wsDraftHelpers';

const makeThread = (id: string, hostId: string, pendingDraftCount = 0): Thread => ({
  id, rawId: id, hostId, type: 'group', name: id, agentId: '', members: [], lead: '',
  workspace: '/ws', writer: null, typing: [], messages: [], changes: 0, pendingDraftCount,
});

const makeDraft = (id: string, overrides: Partial<DraftPlanItem> = {}): DraftPlanItem => ({
  id, hostId: 'h1', workspaceId: 'ws_a', sourceThreadId: 'g1', title: `Draft ${id}`,
  payloadJson: '{}', payloadHash: 'hash', status: 'pending', createdAt: 100, ...overrides,
});

describe('wsDraftHelpers (pure Node)', () => {
  it('parses draft plan items with status normalization and default title', () => {
    expect(parseDraftPlanItem(null, 'h1')).toBeNull();
    expect(parseDraftPlanItem({ id: '   ' }, 'h1')).toBeNull();

    const d = parseDraftPlanItem({ id: 'dp1', status: 'APPROVED', createdAt: 500 }, 'h1');
    expect(d).toMatchObject({ id: 'dp1', hostId: 'h1', title: '方案草案', status: 'approved', createdAt: 500 });
    expect(parseDraftPlanItem({ id: 'dp2', status: 'unknown' }, 'h1')?.status).toBe('pending');
  });

  it('applies pending draft counts strictly per host and preserves reference equality when unchanged', () => {
    const threads = [makeThread('h1:g1', 'h1', 0), makeThread('h2:g1', 'h2', 5)];
    const drafts = [makeDraft('d1', { sourceThreadId: 'g1' }), makeDraft('d2', { sourceThreadId: 'g1', status: 'approved' })];

    const updated = applyPendingDraftCounts(threads, 'h1', drafts);
    expect(updated).not.toBe(threads);
    expect(updated[0].pendingDraftCount).toBe(1);
    expect(updated[1].pendingDraftCount).toBe(5);

    const same = applyPendingDraftCounts(updated, 'h1', drafts);
    expect(same).toBe(updated);
  });

  it('reconciles pending drafts sorted desc by createdAt and merges workspace-scoped lists', () => {
    const threads = [makeThread('h1:g1', 'h1', 0)];
    const reconciled = reconcilePendingDraftsForHost(
      'h1',
      [
        { id: 'old', sourceThreadId: 'g1', status: 'pending', createdAt: 100 },
        { id: 'done', sourceThreadId: 'g1', status: 'rejected', createdAt: 300 },
        { id: 'new', sourceThreadId: 'g1', status: 'pending', createdAt: 200 },
      ],
      {},
      threads,
    );
    expect(reconciled.pendingDraftsByHost.h1.map((d) => d.id)).toEqual(['new', 'old']);
    expect(reconciled.threads[0].pendingDraftCount).toBe(2);

    const prev = [makeDraft('a1', { workspaceId: 'ws_a', createdAt: 50 }), makeDraft('b1', { workspaceId: 'ws_b', createdAt: 300 })];
    const mergedWs = mergeWorkspaceDraftList(prev, [{ id: 'a2', workspaceId: 'ws_a', status: 'pending', createdAt: 150 }], 'h1', 'ws_a');
    expect(mergedWs.map((d) => d.id)).toEqual(['b1', 'a2']);
    const mergedAll = mergeWorkspaceDraftList(prev, [{ id: 'c1', workspaceId: 'ws_c', status: 'pending', createdAt: 80 }], 'h1', '');
    expect(mergedAll.map((d) => d.id)).toEqual(['c1']);
  });

  it('upserts/removes drafts and clears busy state cleanly', () => {
    const d1 = makeDraft('d1');
    const d2 = makeDraft('d2');
    expect(upsertPendingDraft([d1], d2).map((d) => d.id)).toEqual(['d2', 'd1']);
    expect(upsertPendingDraft([d1, d2], { ...d1, status: 'approved' }).map((d) => d.id)).toEqual(['d2']);
    expect(removeDraftById([d1, d2], 'd1').map((d) => d.id)).toEqual(['d2']);

    const busy: Record<string, DraftActionBusyState> = { d1: 'approving' };
    expect(clearBusyId(busy, 'missing')).toBe(busy);
    expect(clearBusyId(busy, 'd1')).toEqual({});
  });
});
