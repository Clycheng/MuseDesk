import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  countMemorySlots,
  filterAndSortMemoryItems,
  MemoryEpochsFooter,
  MemoryLedgerListSection,
  partitionMemoryItems,
  sortMemoryEpochs,
} from '@/components/MemoryDrawerSections';
import type { MemoryItem, SessionEpoch } from '@/types/musedesk';

const makeItem = (overrides: Partial<MemoryItem>): MemoryItem => ({
  id: 'm_default',
  threadId: 'th_1',
  slot: 'fact',
  content: 'default content',
  source: 'user_explicit',
  locked: false,
  stale: false,
  status: 'active',
  createdAt: 100,
  updatedAt: 100,
  ...overrides,
});

const EPOCHS: SessionEpoch[] = [
  { id: 'ep_1', threadId: 'th_1', epochNum: 1, engine: 'claude', reason: 'manual', contextPercent: 55, carriedCount: 2, summaryText: '第一轮摘要', createdAt: 100 },
  { id: 'ep_2a', threadId: 'th_1', epochNum: 2, engine: 'claude', reason: 'auto_soft', contextPercent: 72, carriedCount: 3, summaryText: '较早第二轮', createdAt: 200 },
  { id: 'ep_2b', threadId: 'th_1', epochNum: 2, engine: 'codex', reason: 'auto_hard', contextPercent: 84, carriedCount: 4, summaryText: '较新第二轮', createdAt: 300 },
];

describe('MemoryDrawerSections pure helpers & SSR rendering', () => {
  it('partitions active/archived items, counts 6 slots, filters/sorts locked-first, and sorts epochs descending', () => {
    const items = [
      makeItem({ id: 'm_1', slot: 'decision', locked: false, updatedAt: 300, status: undefined }),
      makeItem({ id: 'm_2', slot: 'constraint', locked: true, updatedAt: 100, status: 'active' }),
      makeItem({ id: 'm_3', slot: 'decision', locked: false, updatedAt: 500, status: 'active' }),
      makeItem({ id: 'm_4', slot: 'dead_end', locked: false, updatedAt: 400, status: 'archived' }),
    ];

    const { activeItems, archivedItems } = partitionMemoryItems(items);
    expect(activeItems.map((i) => i.id)).toEqual(['m_1', 'm_2', 'm_3']);
    expect(archivedItems.map((i) => i.id)).toEqual(['m_4']);

    expect(countMemorySlots(activeItems)).toEqual({
      constraint: 1, decision: 2, dead_end: 0, working_set: 0, fact: 0, cursor: 0,
    });

    expect(filterAndSortMemoryItems(activeItems, 'all').map((i) => i.id)).toEqual(['m_2', 'm_3', 'm_1']);
    expect(filterAndSortMemoryItems(activeItems, 'decision').map((i) => i.id)).toEqual(['m_3', 'm_1']);
    expect(sortMemoryEpochs(EPOCHS).map((e) => e.id)).toEqual(['ep_2b', 'ep_2a', 'ep_1']);
  });

  it('renders status tabs, pinned injected docs, cross-space isolation empty state, and slot filters', () => {
    const activeItem = makeItem({ id: 'm_1', slot: 'constraint', content: '严禁跨空间混读', locked: true });
    const baseProps = {
      statusTab: 'active' as const,
      onChangeStatusTab: () => {},
      activeCount: 1,
      archivedCount: 2,
      workspaceName: 'MuseDesk 主仓',
      injectedDocs: [{ id: 'd_1', title: '安全边界文档', pinned: true, sourceEngine: 'claude' }],
      docsOpen: true,
      onToggleDocsOpen: () => {},
      activeFilter: 'all' as const,
      onChangeActiveFilter: () => {},
      visiblePoolCount: 1,
      slotCounts: countMemorySlots([activeItem]),
      filteredItems: [activeItem],
      totalItemCount: 3,
      onToggleLock: () => {},
      onDelete: () => {},
    };

    const htmlWithDocs = renderToStaticMarkup(<MemoryLedgerListSection {...baseProps} />);
    expect(htmlWithDocs).toContain('data-testid="memory-tab-active"');
    expect(htmlWithDocs).toContain('data-testid="memory-tab-archived"');
    expect(htmlWithDocs).toContain('data-testid="memory-injected-docs-toggle"');
    expect(htmlWithDocs).toContain('data-testid="memory-filter-all"');
    expect(htmlWithDocs).toContain('data-testid="memory-filter-constraint"');
    expect(htmlWithDocs).toContain('📌 安全边界文档');
    expect(htmlWithDocs).toContain('MuseDesk 主仓');

    const htmlEmptyDocs = renderToStaticMarkup(
      <MemoryLedgerListSection {...baseProps} injectedDocs={[]} filteredItems={[]} totalItemCount={0} />,
    );
    expect(htmlEmptyDocs).toContain('当前空间无自动注入文档（跨空间文档已硬隔离）。');
    expect(htmlEmptyDocs).toContain('当前对话还没有记忆条目');
  });

  it('renders MemoryEpochsFooter epoch rows and round-1 empty state when expanded', () => {
    const htmlWithEpochs = renderToStaticMarkup(
      <MemoryEpochsFooter epochsOpen={true} onToggleEpochsOpen={() => {}} sortedEpochs={sortMemoryEpochs(EPOCHS)} />,
    );
    expect(htmlWithEpochs).toContain('data-testid="memory-epochs-toggle"');
    expect(htmlWithEpochs).toContain('历史整理记录 (3)');
    expect(htmlWithEpochs).toContain('data-testid="memory-epoch-summary-toggle-ep_2b"');

    const htmlEmpty = renderToStaticMarkup(
      <MemoryEpochsFooter epochsOpen={true} onToggleEpochsOpen={() => {}} sortedEpochs={[]} />,
    );
    expect(htmlEmpty).toContain('还没有整理记录，当前是第 1 轮对话。');
  });
});
