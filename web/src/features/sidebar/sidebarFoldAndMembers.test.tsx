import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SidebarGeekLists } from '@/features/sidebar/SidebarGeekLists';
import { SidebarGroupMembersList } from '@/features/sidebar/SidebarGroupMembers';
import { DEFAULT_VISIBLE_DM_LIMIT, partitionFoldableDms } from '@/features/sidebar/workspaceScope';
import type { Agent, Host, Thread } from '@/types/musedesk';

interface MockDmItem {
  id: string;
  hasAttention?: boolean;
  isWorking?: boolean;
}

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

function makeAgent(idx: number, status: Agent['status'] = 'idle'): Agent {
  return {
    id: `h1:a${idx}`,
    rawId: `a${idx}`,
    hostId: 'h1',
    name: `员工${idx}`,
    role: '工程师',
    engine: 'Codex',
    grad: idx % 6,
    workspace: '/code/app',
    status,
  };
}

function makeDm(idx: number): Thread {
  return {
    id: `h1:dm${idx}`,
    rawId: `dm${idx}`,
    hostId: 'h1',
    type: 'dm',
    name: `员工${idx}`,
    agentId: `h1:a${idx}`,
    members: [`h1:a${idx}`],
    lead: `h1:a${idx}`,
    workspace: '/code/app',
    workspaceId: 'ws_app',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
  };
}

describe('low-frequency DM folding and inline group member expansion', () => {
  it('does not fold when DM count <= 8', () => {
    const items: MockDmItem[] = Array.from({ length: DEFAULT_VISIBLE_DM_LIMIT }, (_, i) => ({ id: `dm${i}` }));
    const res = partitionFoldableDms(items, {
      getCandidate: (x) => ({ threadId: x.id, hasAttention: Boolean(x.hasAttention), isWorking: Boolean(x.isWorking) }),
      activeThreadId: null,
      search: '',
      expanded: false,
    });
    expect(res.isFolded).toBe(false);
    expect(res.visible).toHaveLength(8);
    expect(res.hidden).toHaveLength(0);
  });

  it('folds low-frequency DMs beyond 8 while always keeping active, attention, working, and search/expanded entries', () => {
    const items: MockDmItem[] = Array.from({ length: 12 }, (_, i) => ({
      id: `dm${i}`,
      hasAttention: i === 9,
      isWorking: i === 10,
    }));

    const folded = partitionFoldableDms(items, {
      getCandidate: (x) => ({ threadId: x.id, hasAttention: Boolean(x.hasAttention), isWorking: Boolean(x.isWorking) }),
      activeThreadId: 'dm11',
      search: '',
      expanded: false,
    });
    expect(folded.isFolded).toBe(true);
    // Keeps first 8 (dm0..dm7) + attention (dm9) + working (dm10) + active (dm11); hides dm8
    expect(folded.visible.map((x) => x.id)).toEqual([
      'dm0',
      'dm1',
      'dm2',
      'dm3',
      'dm4',
      'dm5',
      'dm6',
      'dm7',
      'dm9',
      'dm10',
      'dm11',
    ]);
    expect(folded.hidden.map((x) => x.id)).toEqual(['dm8']);

    // Searching disables folding
    const duringSearch = partitionFoldableDms(items, {
      getCandidate: (x) => ({ threadId: x.id, hasAttention: Boolean(x.hasAttention), isWorking: Boolean(x.isWorking) }),
      activeThreadId: null,
      search: '员工',
      expanded: false,
    });
    expect(duringSearch.isFolded).toBe(false);
    expect(duringSearch.visible).toHaveLength(12);

    // Explicit expansion disables folding
    const afterExpand = partitionFoldableDms(items, {
      getCandidate: (x) => ({ threadId: x.id, hasAttention: Boolean(x.hasAttention), isWorking: Boolean(x.isWorking) }),
      activeThreadId: null,
      search: '',
      expanded: true,
    });
    expect(afterExpand.isFolded).toBe(false);
    expect(afterExpand.visible).toHaveLength(12);
  });

  it('renders fold toggle in SidebarGeekLists for large spaces and group expand toggle button', () => {
    const agents = Array.from({ length: 11 }, (_, i) => makeAgent(i + 1));
    const dms = Array.from({ length: 11 }, (_, i) => makeDm(i + 1));
    const group: Thread = {
      id: 'h1:g1',
      rawId: 'g1',
      hostId: 'h1',
      type: 'group',
      name: 'MuseDesk项目',
      agentId: '',
      members: [agents[0].id, agents[1].id],
      lead: agents[0].id,
      workspace: '/code/app',
      workspaceId: 'ws_app',
      changes: 0,
      writer: null,
      typing: [],
      messages: [],
    };
    const agentMap = new Map(agents.map((a) => [a.id, a]));
    const dmMap = new Map(agents.map((a, idx) => [a.id, dms[idx]]));

    const html = renderToStaticMarkup(
      <SidebarGeekLists
        activeHost={host}
        activeThreadId={dms[0].id}
        sidebarFilter="all"
        scopedNeedsMeStats={{ count: 0, hasTier1: false, unreadCount: 0, unreadThreadIds: [] }}
        sortedGeekGroups={[group]}
        sortedGeekAgents={agents.map((a, idx) => ({ a, dm: dms[idx], order: idx, info: undefined }))}
        attentionByThreadId={{}}
        pinnedIds={[]}
        pinnedSet={new Set()}
        search=""
        agentById={(id) => agentMap.get(id)}
        dmOf={(id) => dmMap.get(id)}
        lastText={() => 'Hi'}
        dmPreviewText={() => ''}
        onSelectThread={() => {}}
        onTogglePin={() => {}}
        onCloseSidebar={() => {}}
        onChangeFilter={() => {}}
        onMarkThreadRead={() => {}}
        onMarkThreadsRead={() => 0}
        onFlash={() => {}}
      />,
    );

    expect(html).toContain('data-testid="group-expand-members-btn"');
    expect(html).toContain('data-testid="sidebar-dm-fold-toggle"');
    expect(html).toMatch(/展开其余 3 位成员|Show 3 more members/);
    expect(html).not.toContain('data-thread-id="h1:dm11"');
  });

  it('renders inline group member rows pointing to DM threads with zero sidebar-active layoutId usage', () => {
    const a1 = makeAgent(1, 'working');
    const a2 = makeAgent(2, 'idle');
    const dm1 = makeDm(1);
    const dm2 = makeDm(2);
    const dmMap = new Map([
      [a1.id, dm1],
      [a2.id, dm2],
    ]);

    const html = renderToStaticMarkup(
      <SidebarGroupMembersList
        groupId="h1:g1"
        members={[a1, a2]}
        activeThreadId={dm1.id}
        dmOf={(id) => dmMap.get(id)}
        onSelectDm={() => {}}
      />,
    );

    expect(html).toContain('data-testid="group-members-inline"');
    expect(html).toContain('data-member-dm-id="h1:dm1"');
    expect(html).toContain('data-member-dm-id="h1:dm2"');
    expect(html).toContain('data-avatar-shape="circle"');
    expect(html).not.toContain('sidebar-active');

    // Guard inline member rows against ever introducing framer-motion layoutId
    expect(SidebarGroupMembersList.toString()).not.toContain('layoutId');
  });
});
