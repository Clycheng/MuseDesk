import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_ENGINE_TABS,
  buildArchiveWorkspaceOptions,
  formatArchiveStatsSummary,
  resolveSelectedArchivedSession,
  shouldCloseAfterAdopt,
} from '@/components/archiveModalLogic';
import type { ArchivedSession, ArchiveStats, WorkspaceInfo } from '@/types/musedesk';

const makeWs = (id: string, name: string, sessionCount: number): WorkspaceInfo => ({
  id, name, rootPath: `/tmp/${id}`, docCount: 0, sessionCount, lastActiveAt: 1,
});

const makeSession = (id: string): ArchivedSession => ({
  id, workspaceId: 'w1', workspaceName: 'W1', workspacePath: '/tmp/w1',
  sourceEngine: 'claude', nativeSessionId: `nat_${id}`, sourceFile: `/tmp/${id}.jsonl`,
  title: id, preview: 'preview', messageCount: 2, lastActiveAt: 1,
});

describe('archiveModalLogic', () => {
  it('exposes all 4 engine tabs and filters empty workspaces out of dropdown options', () => {
    expect(ARCHIVE_ENGINE_TABS.map(([k]) => k)).toEqual(['all', 'claude', 'codex', 'antigravity']);
    const opts = buildArchiveWorkspaceOptions([makeWs('w1', 'Alpha', 3), makeWs('w2', 'Empty', 0), makeWs('w3', 'Beta', 1)], 2);
    expect(opts).toEqual([
      { value: 'all', label: '全部项目', badge: 2 },
      { value: 'w1', label: 'Alpha', badge: 3 },
      { value: 'w3', label: 'Beta', badge: 1 },
    ]);
  });

  it('resolves selected session by id with fallback to first session or null', () => {
    const sessions = [makeSession('s1'), makeSession('s2')];
    expect(resolveSelectedArchivedSession(sessions, 's2')?.id).toBe('s2');
    expect(resolveSelectedArchivedSession(sessions, 'missing')?.id).toBe('s1');
    expect(resolveSelectedArchivedSession([], 's1')).toBeNull();
  });

  it('formats archive stats summary with zero fallbacks for missing engine counts', () => {
    const stats: ArchiveStats = {
      workspaceCount: 3, sessionCount: 12, docCount: 4, adoptedCount: 1, byEngine: { claude: 7, codex: 2 },
    };
    expect(formatArchiveStatsSummary(stats)).toBe(
      '已只读汇总 3 个项目 · 12 条会话（Claude 7 / Codex 2 / Antigravity 0）· 4 份文档',
    );
  });

  it('closes modal after adopt only when adopting finishes while modal remains open', () => {
    expect(shouldCloseAfterAdopt(null, true, true)).toBe(true);
    expect(shouldCloseAfterAdopt('s1', true, true)).toBe(false);
    expect(shouldCloseAfterAdopt(null, false, true)).toBe(false);
    expect(shouldCloseAfterAdopt(null, true, false)).toBe(false);
  });
});
