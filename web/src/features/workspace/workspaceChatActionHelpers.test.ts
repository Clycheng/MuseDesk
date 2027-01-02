import { describe, expect, it } from 'vitest';
import type { Agent, Host, ReferencedLocalFile, Thread } from '@/types/musedesk';
import {
  filterMentionCandidates,
  formatPinnedConstraintSnippet,
  MAX_ATTACHMENT_BYTES,
  partitionPendingFiles,
  planCitedLocalFilesUpdate,
  resolveExamplePromptFallbackMessage,
} from './workspaceChatActionHelpers';

const zh = (z: string) => z;
const en = (_z: string, e: string) => e;

const HOST: Host = {
  id: 'h1', name: 'Mac', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online', usage: {},
  engines: { 'api-ds': { logged: true, installed: true, account: '', displayName: 'DeepSeek Pro' } },
};

const AGENTS: Agent[] = [
  { id: 'a1', rawId: 'a1', hostId: 'h1', name: '前端同学', role: 'Frontend', engine: 'api-ds', grad: 0, workspace: '/ws', status: 'idle', profile: { summary: 'React expert', strengths: ['TypeScript', 'CSS'] } },
  { id: 'a2', rawId: 'a2', hostId: 'h1', name: '后端同学', role: 'Backend', engine: 'claude', grad: 1, workspace: '/ws', status: 'idle' },
];

const BASE_THREAD: Omit<Thread, 'id' | 'rawId' | 'type' | 'name' | 'members'> = {
  hostId: 'h1', agentId: 'a1', lead: 'a1', workspace: '/ws', changes: 0, writer: null, typing: [], messages: [],
};
const GROUP_THREAD: Thread = { ...BASE_THREAD, id: 't1', rawId: 't1', type: 'group', name: 'Team', members: ['a1', 'a2', 'missing'] };
const DM_THREAD: Thread = { ...BASE_THREAD, id: 't2', rawId: 't2', type: 'dm', name: 'DM', members: ['a1'] };

const makeFile = (name: string): ReferencedLocalFile => ({
  path: `/ws/${name}`, name, ext: 'ts', size: 100, isImage: false,
});

describe('workspaceChatActionHelpers (pure Node)', () => {
  it('filters mention candidates for group threads and returns empty for DM/null', () => {
    expect(filterMentionCandidates(null, HOST, AGENTS, '')).toEqual([]);
    expect(filterMentionCandidates(DM_THREAD, HOST, AGENTS, '')).toEqual([]);
    expect(filterMentionCandidates(GROUP_THREAD, HOST, AGENTS, '').map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(filterMentionCandidates(GROUP_THREAD, HOST, AGENTS, 'deepseek').map((a) => a.id)).toEqual(['a1']);
    expect(filterMentionCandidates(GROUP_THREAD, HOST, AGENTS, 'typescript').map((a) => a.id)).toEqual(['a1']);
    expect(filterMentionCandidates(GROUP_THREAD, HOST, AGENTS, 'backend').map((a) => a.id)).toEqual(['a2']);
  });

  it('partitions pending files with 4-file cap and 12MB size limit', () => {
    expect(partitionPendingFiles([{ name: 'a.png', size: 10 }], 4)).toEqual({ accepted: [], limitReached: true, oversizedNames: [] });
    const res = partitionPendingFiles(
      [
        { name: 'ok.png', size: 1024 },
        { name: 'huge.zip', size: MAX_ATTACHMENT_BYTES + 1 },
        { name: 'extra.png', size: 512 },
      ],
      2,
    );
    expect(res.limitReached).toBe(false);
    expect(res.accepted.map((f) => f.name)).toEqual(['ok.png']);
    expect(res.oversizedNames).toEqual(['huge.zip']);
  });

  it('resolves offline/busy example prompt fallback copy across simple and geek modes', () => {
    expect(resolveExamplePromptFallbackMessage(false, true, undefined, zh)).toContain('电脑当前离线');
    expect(resolveExamplePromptFallbackMessage(false, false, undefined, en)).toContain('Host is offline');
    expect(resolveExamplePromptFallbackMessage(true, true, '小助手', zh)).toContain('小助手 正在忙碌');
    expect(resolveExamplePromptFallbackMessage(true, true, undefined, en)).toContain('Member is busy');
    expect(resolveExamplePromptFallbackMessage(true, false, '小助手', en)).toContain('Agent is busy');
  });

  it('plans cited local files with dedupe, max cap, partial truncation, and single/multi messages', () => {
    const f1 = makeFile('a.ts');
    const f2 = makeFile('b.ts');
    const f3 = makeFile('c.ts');
    expect(planCitedLocalFilesUpdate([], [], 2, zh)).toEqual({ toAdd: [], closeOverlays: false, flashMessage: null });
    expect(planCitedLocalFilesUpdate([f1], f1, 2, zh)).toEqual({ toAdd: [], closeOverlays: true, flashMessage: '已在待引用列表中' });
    expect(planCitedLocalFilesUpdate([f1, f2], f3, 2, en).flashMessage).toContain('up to 2 files');

    const single = planCitedLocalFilesUpdate([], f1, 5, zh);
    expect(single.toAdd).toEqual([f1]);
    expect(single.flashMessage).toBe('已引用「a.ts」');

    const multi = planCitedLocalFilesUpdate([], [f1, f2, f1], 5, en);
    expect(multi.toAdd).toEqual([f1, f2]);
    expect(multi.flashMessage).toBe('Cited 2 files');

    const partial = planCitedLocalFilesUpdate([f1], [f2, f3], 2, zh);
    expect(partial.toAdd).toEqual([f2]);
    expect(partial.flashMessage).toContain('上限 2 个');
  });

  it('normalizes whitespace and truncates pinned constraint snippets at 180 chars', () => {
    expect(formatPinnedConstraintSnippet('   \n\t  ')).toBeNull();
    expect(formatPinnedConstraintSnippet('  keep   clean \n rules ')).toBe('keep clean rules');
    const longText = 'a'.repeat(185);
    const trimmed = formatPinnedConstraintSnippet(longText)!;
    expect(trimmed.length).toBe(180);
    expect(trimmed.endsWith('…')).toBe(true);
  });
});
