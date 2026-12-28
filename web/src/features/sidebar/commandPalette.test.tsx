import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CommandPalette } from '@/features/sidebar/CommandPalette';
import {
  buildCommandPaletteItems,
  isCommandPaletteShortcut,
  shouldIgnorePaletteKeyEvent,
  stepPaletteIndex,
} from '@/features/sidebar/commandPaletteLogic';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';

const hostA: Host = {
  id: 'h1',
  name: 'Mac Studio',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {},
  usage: {},
};

const workspaces: WorkspaceInfo[] = [
  { id: 'ws_shared', name: 'Shared', rootPath: '/Users/dev/.musedesk/general', sessionCount: 0, docCount: 0, lastActiveAt: 0 },
  { id: 'ws_app', name: 'MuseDesk', rootPath: '/code/app', sessionCount: 2, docCount: 1, lastActiveAt: 100 },
  { id: 'ws_other', name: 'OtherRepo', rootPath: '/code/other', sessionCount: 1, docCount: 0, lastActiveAt: 200 },
];

function makeAgent(hostId: string, id: string, name: string, role: string, workspace: string, status: Agent['status'] = 'idle'): Agent {
  return {
    id: `${hostId}:${id}`,
    rawId: id,
    hostId,
    name,
    role,
    engine: 'Codex',
    grad: 2,
    workspace,
    status,
  };
}

function makeThread(
  hostId: string,
  id: string,
  type: 'group' | 'dm',
  name: string,
  workspaceId: string,
  workspace: string,
  agentId = '',
  members: string[] = [],
): Thread {
  return {
    id: `${hostId}:${id}`,
    rawId: id,
    hostId,
    type,
    name,
    agentId,
    members,
    lead: members[0] || agentId,
    workspace,
    workspaceId,
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
  };
}

describe('CommandPalette shortcut, keyboard stepping, scoped search, and rendering', () => {
  it('recognizes Meta+K / Ctrl+K and ignores IME composition events', () => {
    expect(isCommandPaletteShortcut({ key: 'k', metaKey: true })).toBe(true);
    expect(isCommandPaletteShortcut({ key: 'K', ctrlKey: true })).toBe(true);
    expect(isCommandPaletteShortcut({ key: 'k', metaKey: true, altKey: true })).toBe(false);
    expect(isCommandPaletteShortcut({ key: 'k' })).toBe(false);
    expect(isCommandPaletteShortcut({ key: 'j', metaKey: true })).toBe(false);

    // IME composition must never trigger shortcut or palette actions
    expect(shouldIgnorePaletteKeyEvent({ key: 'Enter', isComposing: true })).toBe(true);
    expect(shouldIgnorePaletteKeyEvent({ key: 'k', metaKey: true, keyCode: 229 })).toBe(true);
    expect(isCommandPaletteShortcut({ key: 'k', metaKey: true, isComposing: true })).toBe(false);
    expect(isCommandPaletteShortcut({ key: 'k', ctrlKey: true, keyCode: 229 })).toBe(false);
  });

  it('steps selection index cleanly with ArrowDown / ArrowUp wrap-around', () => {
    expect(stepPaletteIndex(0, 1, 3)).toBe(1);
    expect(stepPaletteIndex(2, 1, 3)).toBe(0);
    expect(stepPaletteIndex(0, -1, 3)).toBe(2);
    expect(stepPaletteIndex(0, 1, 0)).toBe(0);
  });

  it('filters strictly by host and workspace, matches group/member/agent names, and prioritizes pinned threads', () => {
    const aFe = makeAgent('h1', 'a_fe', 'MuseDesk前端工程师', '前端架构', '/code/app', 'working');
    const aGuyan = makeAgent('h1', 'a_guyan', '顾言', '设计总监', '/code/app', 'idle');
    const aOtherWs = makeAgent('h1', 'a_other', '其他空间成员', '后端', '/code/other', 'idle');
    const aOtherHost = makeAgent('h2', 'a_h2', '跨主机成员', '前端', '/code/app', 'idle');

    const gApp = makeThread('h1', 'g_app', 'group', 'MuseDesk项目', 'ws_app', '/code/app', '', [aFe.id, aGuyan.id]);
    const dmFe = makeThread('h1', 'dm_fe', 'dm', 'MuseDesk前端工程师', 'ws_app', '/code/app', aFe.id, [aFe.id]);
    const dmGuyan = makeThread('h1', 'dm_guyan', 'dm', '顾言', 'ws_app', '/code/app', aGuyan.id, [aGuyan.id]);
    const dmOtherWs = makeThread('h1', 'dm_other', 'dm', '其他空间成员', 'ws_other', '/code/other', aOtherWs.id, [aOtherWs.id]);
    const dmOtherHost = makeThread('h2', 'dm_h2', 'dm', '跨主机成员', 'ws_app', '/code/app', aOtherHost.id, [aOtherHost.id]);

    const allAgents = [aFe, aGuyan, aOtherWs, aOtherHost];
    const allThreads = [gApp, dmFe, dmGuyan, dmOtherWs, dmOtherHost];

    // Workspace ws_app strictly excludes ws_other and host h2, and puts pinned dmGuyan first
    const scoped = buildCommandPaletteItems({
      hostId: 'h1',
      hostAgents: allAgents,
      hostThreads: allThreads,
      workspaces,
      selectedWorkspaceId: 'ws_app',
      pinnedIds: [dmGuyan.id],
      attentionByThreadId: {},
      query: '',
    });
    expect(scoped.map((x) => x.threadId)).toEqual([dmGuyan.id, gApp.id, dmFe.id]);
    expect(scoped[0].pinned).toBe(true);
    expect(scoped[2].isWorking).toBe(true);

    // Searching by group member name matches both the group and the member DM
    const byMember = buildCommandPaletteItems({
      hostId: 'h1',
      hostAgents: allAgents,
      hostThreads: allThreads,
      workspaces,
      selectedWorkspaceId: 'ws_app',
      pinnedIds: [],
      attentionByThreadId: {},
      query: '顾言',
    });
    expect(byMember.map((x) => x.threadId)).toEqual([gApp.id, dmGuyan.id]);

    // Case-insensitive search by group name or agent name
    const byLower = buildCommandPaletteItems({
      hostId: 'h1',
      hostAgents: allAgents,
      hostThreads: allThreads,
      workspaces,
      selectedWorkspaceId: 'ws_app',
      pinnedIds: [],
      attentionByThreadId: {},
      query: 'musedesk',
    });
    expect(byLower.map((x) => x.threadId)).toEqual([gApp.id, dmFe.id]);
  });

  it('renders closed state as empty and open state with squircle group, circle agent, and scope badge', () => {
    const aFe = makeAgent('h1', 'a_fe', 'MuseDesk前端工程师', '前端', '/code/app', 'working');
    const gApp = makeThread('h1', 'g_app', 'group', 'MuseDesk项目', 'ws_app', '/code/app', '', [aFe.id]);
    const dmFe = makeThread('h1', 'dm_fe', 'dm', 'MuseDesk前端工程师', 'ws_app', '/code/app', aFe.id, [aFe.id]);

    const closedHtml = renderToStaticMarkup(
      <CommandPalette
        open={false}
        onOpenChange={() => {}}
        activeHost={hostA}
        hostAgents={[aFe]}
        hostThreads={[gApp, dmFe]}
        workspaces={workspaces}
        selectedWorkspaceId="ws_app"
        activeThreadId={gApp.id}
        attentionByThreadId={{}}
        onSelectThread={() => {}}
      />,
    );
    expect(closedHtml).toBe('');

    const openHtml = renderToStaticMarkup(
      <CommandPalette
        open
        onOpenChange={() => {}}
        activeHost={hostA}
        hostAgents={[aFe]}
        hostThreads={[gApp, dmFe]}
        workspaces={workspaces}
        selectedWorkspaceId="ws_app"
        activeThreadId={gApp.id}
        attentionByThreadId={{
          [gApp.id]: {
            threadId: gApp.id,
            threadType: 'group',
            workspaceId: 'ws_app',
            tier: 2,
            tier1Count: 0,
            kind: 'unread',
            unreadCount: 3,
            urgentRed: false,
            lastActivityTs: 100,
            latestSenderId: aFe.id,
            firstUnreadMessageIndex: 0,
            firstUnreadMessageId: 'm1',
          },
        }}
        onSelectThread={() => {}}
      />,
    );
    expect(openHtml).toContain('data-testid="command-palette-panel"');
    expect(openHtml).toContain('data-avatar-shape="squircle"');
    expect(openHtml).toContain('data-avatar-shape="circle"');
    expect(openHtml).toContain('MuseDesk');
    expect(openHtml).toMatch(/工作中|Working/);
    expect(openHtml).toContain('>3<');
  });
});
