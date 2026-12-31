import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CeoProposalItem } from '@/features/command-center/livePulse';
import { setSsrLocaleOverride } from '@/lib/i18n';
import type { DraftPlanItem } from '@/types/musedesk';
import {
  CommandCenterProposalDesk,
  isDraftProposalActionDisabled,
  resolveDraftProposalControlMode,
} from './CommandCenterProposalDesk';

function makeDraftItem(id: string, hasDestructiveDelete: boolean, deleteCount = 0): CeoProposalItem {
  const title = hasDestructiveDelete ? '清理历史缓存并删旧表' : '新建研发群';
  const draft: DraftPlanItem = {
    id, hostId: 'h1', workspaceId: 'ws1', sourceThreadId: 'h1:t1', title,
    payloadJson: '{}', payloadHash: 'hash1', status: 'pending', createdAt: 1000,
  };
  return {
    id: `draft:${id}`, kind: 'draft_plan', priority: 1, title, summary: '草案摘要',
    threadId: 'h1:t1', threadName: '核心群', workspaceName: '核心区', createdAt: 1000,
    statusLabelZh: '待拍板', statusLabelEn: 'Pending', tone: hasDestructiveDelete ? 'rose' : 'amber',
    draft, hasDestructiveDelete, deleteCount,
  };
}

describe('CommandCenterProposalDesk & pure guards (pure Node SSR)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('locks actions when hostOffline or busyState is set and routes destructive deletes to review-delete', () => {
    expect(isDraftProposalActionDisabled(true, undefined)).toBe(true);
    expect(isDraftProposalActionDisabled(false, 'approving')).toBe(true);
    expect(isDraftProposalActionDisabled(false, 'rejecting')).toBe(true);
    expect(isDraftProposalActionDisabled(false, undefined)).toBe(false);

    expect(resolveDraftProposalControlMode(true)).toBe('review-delete');
    expect(resolveDraftProposalControlMode(false)).toBe('one-click-approve');
    expect(resolveDraftProposalControlMode(undefined)).toBe('one-click-approve');
  });

  it('blocks one-click approve on destructive delete drafts and renders warning + review button', () => {
    const destructiveHtml = renderToStaticMarkup(
      <CommandCenterProposalDesk
        proposalItems={[makeDraftItem('d_del', true, 2)]}
        hasUrgentDecision
        draftActionBusyById={{}}
        hostOffline={false}
        onJumpToThread={vi.fn()}
        onApproveDraft={vi.fn()}
        onRejectDraft={vi.fn()}
      />,
    );
    expect(destructiveHtml).toContain('data-testid="command-center-delete-warning"');
    expect(destructiveHtml).toContain('data-testid="command-center-review-delete-btn"');
    expect(destructiveHtml).toContain('含 2 项高危删除');
    expect(destructiveHtml).not.toContain('批准执行');

    const safeHtml = renderToStaticMarkup(
      <CommandCenterProposalDesk
        proposalItems={[makeDraftItem('d_ok', false)]}
        hasUrgentDecision={false}
        draftActionBusyById={{}}
        hostOffline={false}
        onJumpToThread={vi.fn()}
        onApproveDraft={vi.fn()}
        onRejectDraft={vi.fn()}
      />,
    );
    expect(safeHtml).toContain('批准执行');
    expect(safeHtml).not.toContain('command-center-delete-warning');
    expect(safeHtml).not.toContain('command-center-review-delete-btn');
  });

  it('renders empty state anchor when proposalItems is empty', () => {
    const emptyHtml = renderToStaticMarkup(
      <CommandCenterProposalDesk
        proposalItems={[]}
        hasUrgentDecision={false}
        draftActionBusyById={{}}
        hostOffline={false}
        onJumpToThread={vi.fn()}
        onApproveDraft={vi.fn()}
        onRejectDraft={vi.fn()}
      />,
    );
    expect(emptyHtml).toContain('data-testid="command-center-empty-proposals"');
  });
});
