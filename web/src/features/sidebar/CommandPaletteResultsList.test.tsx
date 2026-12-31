import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CommandPaletteResultsList,
  resolvePaletteScopeLabel,
} from '@/features/sidebar/CommandPaletteResultsList';
import type { CommandPaletteItem } from '@/features/sidebar/commandPaletteLogic';
import { GENERAL_WORKSPACE_ID } from '@/features/sidebar/workspaceScope';
import { setSsrLocaleOverride } from '@/lib/i18n';
import type { WorkspaceInfo } from '@/types/musedesk';

const WORKSPACES: WorkspaceInfo[] = [
  { id: 'ws_alpha', name: '增长项目', rootPath: '/code/alpha', sessionCount: 2, docCount: 1, lastActiveAt: 10 },
];

const SAMPLE_ITEMS: CommandPaletteItem[] = [
  {
    threadId: 'h1:g_alpha',
    rawId: 'g_alpha',
    kind: 'group',
    title: '核心开发群',
    subtitle: '增长项目 · 3 位成员',
    pinned: true,
    hasAttention: true,
    isWorking: true,
    unreadCount: 5,
  },
  {
    threadId: 'h1:dm_fe',
    rawId: 'a_fe',
    kind: 'dm',
    title: '前端工程师',
    subtitle: '空闲',
    pinned: false,
    hasAttention: false,
    isWorking: false,
    unreadCount: 0,
  },
];

describe('CommandPaletteResultsList pure helper & SSR rendering', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('resolves all 5 scope label branches cleanly', () => {
    const pickZh = (zh: string) => zh;
    const pickEn = (_zh: string, en: string) => en;

    expect(resolvePaletteScopeLabel({ isMemberScope: true, selectedWorkspaceId: 'all', workspaces: WORKSPACES, pick: pickZh })).toBe('已授权范围');
    expect(resolvePaletteScopeLabel({ isMemberScope: false, selectedWorkspaceId: 'all', workspaces: WORKSPACES, pick: pickZh })).toBe('全部项目');
    expect(resolvePaletteScopeLabel({ isMemberScope: false, selectedWorkspaceId: GENERAL_WORKSPACE_ID, workspaces: WORKSPACES, pick: pickZh })).toBe('仅搜：通用空间');
    expect(resolvePaletteScopeLabel({ isMemberScope: false, selectedWorkspaceId: 'ws_alpha', workspaces: WORKSPACES, pick: pickZh })).toBe('仅搜：增长项目');
    expect(resolvePaletteScopeLabel({ isMemberScope: false, selectedWorkspaceId: 'ws_missing', workspaces: WORKSPACES, pick: pickEn })).toBe('Space: Current');
  });

  it('renders empty state when no local or remote results match', () => {
    const html = renderToStaticMarkup(
      <CommandPaletteResultsList
        hasAnyResults={false} items={[]} selectedIndex={0} activeThreadId={null}
        onHighlightIndex={() => {}} onSelectThread={() => {}} query="不存在"
        remoteLoading={false} remoteError={null} remoteMessages={[]} remoteDocs={[]}
        activeDoc={null} isMemberScope={false} onSelectMessage={() => {}} onSelectDoc={() => {}} onCloseDoc={() => {}}
      />,
    );
    expect(html).toContain('data-testid="command-palette-list"');
    expect(html).toContain('当前空间内没有匹配的会话、消息或文档');
  });

  it('renders highlighted item, pin/current/working/unread badges, and remote section hits', () => {
    const html = renderToStaticMarkup(
      <CommandPaletteResultsList
        hasAnyResults={true} items={SAMPLE_ITEMS} selectedIndex={0} activeThreadId="h1:g_alpha"
        onHighlightIndex={() => {}} onSelectThread={() => {}} query="核心"
        remoteLoading={false} remoteError={null}
        remoteMessages={[{ threadId: 'g_alpha', threadName: '核心开发群', threadType: 'group', messageId: 'm1', dbId: 11, sender: '前端', snippet: '命中历史消息片段', ts: 1735550000 }]}
        remoteDocs={[{ id: 'd1', title: '架构文档', summary: '命中文档摘要', sourceEngine: 'claude', updatedAt: 1735550000 }]}
        activeDoc={null} isMemberScope={false} onSelectMessage={() => {}} onSelectDoc={() => {}} onCloseDoc={() => {}}
      />,
    );
    expect(html).toContain('data-highlighted="true"');
    expect(html).toContain('data-highlighted="false"');
    expect(html).toContain('data-testid="command-palette-pin-badge"');
    expect(html).toContain('当前');
    expect(html).toContain('工作中');
    expect(html).toContain('>5<');
    expect(html).toContain('命中历史消息片段');
    expect(html).toContain('架构文档');
  });
});
