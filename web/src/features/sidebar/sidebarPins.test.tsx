import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  filterScopedPinnedIds,
  MAX_PINNED_THREADS,
  mergeDefaultSecretaryPin,
  readDismissedDefaultPinIds,
  readPinnedThreadIds,
  sanitizePinnedIds,
  sidebarDismissedPinsStorageKey,
  sidebarPinsStorageKey,
  togglePinnedThreadId,
  writeDismissedDefaultPinIds,
  writePinnedThreadIds,
} from '@/features/sidebar/sidebarPins';
import { SidebarGeekLists } from '@/features/sidebar/SidebarGeekLists';
import { SidebarSimpleLists, type SimpleMixedChatEntry } from '@/features/sidebar/SidebarSimpleLists';
import type { Agent, Host, Thread } from '@/types/musedesk';

class MemoryStorage implements Pick<Storage, 'getItem' | 'setItem'> {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

const host: Host = {
  id: 'h1',
  name: 'Mac Studio',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {},
  usage: {},
};

function makeAgent(id: string, name: string): Agent {
  return {
    id: `h1:${id}`,
    rawId: id,
    hostId: 'h1',
    name,
    role: '前端工程师',
    engine: 'Codex',
    grad: 1,
    workspace: '/code/app',
    status: 'idle',
  };
}

function makeThread(id: string, type: 'group' | 'dm', name: string, agentId = '', members: string[] = []): Thread {
  return {
    id: `h1:${id}`,
    rawId: id,
    hostId: 'h1',
    type,
    name,
    agentId,
    members,
    lead: members[0] || agentId,
    workspace: '/code/app',
    workspaceId: 'ws_app',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
  };
}

describe('sidebarPins', () => {
  it('isolates persisted pins by hostId and falls back to local', () => {
    expect(sidebarPinsStorageKey('host-a')).toBe('musedesk:pins:v1:host-a');
    expect(sidebarPinsStorageKey('  ')).toBe('musedesk:pins:v1:local');
    expect(sidebarPinsStorageKey(undefined)).toBe('musedesk:pins:v1:local');

    const storage = new MemoryStorage();
    writePinnedThreadIds('host-a', ['t1', 't2'], storage);
    writePinnedThreadIds('host-b', ['t9'], storage);

    expect(readPinnedThreadIds('host-a', storage)).toEqual(['t1', 't2']);
    expect(readPinnedThreadIds('host-b', storage)).toEqual(['t9']);
    expect(readPinnedThreadIds('host-c', storage)).toEqual([]);
  });

  it('deduplicates, sanitizes, and enforces the 12-item cap', () => {
    const raw = [
      't1',
      't2',
      't1',
      '',
      '   ',
      123,
      't3',
      't4',
      't5',
      't6',
      't7',
      't8',
      't9',
      't10',
      't11',
      't12',
      't13',
      't14',
    ];
    const clean = sanitizePinnedIds(raw);
    expect(clean).toHaveLength(MAX_PINNED_THREADS);
    expect(clean[0]).toBe('t1');
    expect(clean[11]).toBe('t12');
    expect(clean).not.toContain('t13');

    // Pinning a 13th thread inserts at head and keeps total <= 12
    const next = togglePinnedThreadId(clean, 't_new');
    expect(next).toHaveLength(MAX_PINNED_THREADS);
    expect(next[0]).toBe('t_new');
    expect(next).not.toContain('t12');

    // Toggling an existing pinned thread removes it
    expect(togglePinnedThreadId(next, 't_new')).not.toContain('t_new');
  });

  it('lazily filters pins by workspace scope without erasing pins from other spaces', () => {
    const storage = new MemoryStorage();
    const persisted = writePinnedThreadIds('h1', ['wsA_g1', 'wsB_dm1', 'deleted_t', 'wsA_dm2'], storage);

    // Viewing workspace A only shows workspace A pins
    const visibleA = new Set(['wsA_g1', 'wsA_dm2', 'wsA_dm3']);
    expect(filterScopedPinnedIds(persisted, visibleA)).toEqual(['wsA_g1', 'wsA_dm2']);

    // Pinning a new item in workspace B preserves workspace A pins intact
    const afterPinB = writePinnedThreadIds('h1', togglePinnedThreadId(persisted, 'wsB_g2'), storage);
    const visibleB = new Set(['wsB_dm1', 'wsB_g2']);
    expect(filterScopedPinnedIds(afterPinB, visibleB)).toEqual(['wsB_g2', 'wsB_dm1']);

    // Switching back to workspace A still shows original workspace A pins
    expect(filterScopedPinnedIds(readPinnedThreadIds('h1', storage), visibleA)).toEqual(['wsA_g1', 'wsA_dm2']);
  });

  it('renders pinned threads exclusively in the pinned section with zero duplicates in regular lists', () => {
    const a1 = makeAgent('a1', '顾言');
    const a2 = makeAgent('a2', '周航');
    const g1 = makeThread('g1', 'group', 'MuseDesk项目', '', [a1.id, a2.id]);
    const dm1 = makeThread('dm1', 'dm', '顾言', a1.id, [a1.id]);
    const dm2 = makeThread('dm2', 'dm', '周航', a2.id, [a2.id]);
    const agentMap = new Map([
      [a1.id, a1],
      [a2.id, a2],
    ]);
    const dmMap = new Map([
      [a1.id, dm1],
      [a2.id, dm2],
    ]);

    const html = renderToStaticMarkup(
      <SidebarGeekLists
        activeHost={host}
        activeThreadId={g1.id}
        sidebarFilter="all"
        scopedNeedsMeStats={{ count: 0, hasTier1: false, unreadCount: 0, unreadThreadIds: [] }}
        sortedGeekGroups={[g1]}
        sortedGeekAgents={[
          { a: a1, dm: dm1, order: 0, info: undefined },
          { a: a2, dm: dm2, order: 1, info: undefined },
        ]}
        attentionByThreadId={{}}
        pinnedIds={[g1.id, dm1.id]}
        pinnedSet={new Set([g1.id, dm1.id])}
        search=""
        agentById={(id) => agentMap.get(id)}
        dmOf={(id) => dmMap.get(id)}
        lastText={() => '最新消息'}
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

    expect(html).toContain('data-testid="sidebar-pinned-section"');
    // Each thread ID appears strictly once across the entire sidebar (no duplicate layoutId conflict)
    expect(html.match(/data-thread-id="h1:g1"/g)?.length).toBe(1);
    expect(html.match(/data-thread-id="h1:dm1"/g)?.length).toBe(1);
    expect(html.match(/data-thread-id="h1:dm2"/g)?.length).toBe(1);

    // Simple mode mixed list also keeps pinned items strictly single-rendered without duplicates
    const mixed: SimpleMixedChatEntry[] = [
      { kind: 'group', thread: g1, lastTs: 100, busy: false, order: 0 },
      { kind: 'dm', thread: dm1, agent: a1, lastTs: 90, busy: false, order: 1 },
      { kind: 'dm', thread: dm2, agent: a2, lastTs: 80, busy: false, order: 2 },
    ];
    const simpleHtml = renderToStaticMarkup(
      <SidebarSimpleLists
        simpleTab="chats"
        sidebarFilter="all"
        scopedNeedsMeStats={{ count: 0, hasTier1: false, unreadCount: 0, unreadThreadIds: [] }}
        simpleMixedChats={mixed}
        hostGroups={[g1]}
        filteredAgents={[a1, a2]}
        activeThreadId={dm1.id}
        pinnedIds={[dm1.id]}
        pinnedSet={new Set([dm1.id])}
        search=""
        enabledSkillsCount={3}
        agentById={(id) => agentMap.get(id)}
        dmOf={(id) => dmMap.get(id)}
        lastText={() => '最新消息'}
        dmPreviewText={() => ''}
        formatShortTime={() => '刚刚'}
        onSelectThread={() => {}}
        onTogglePin={() => {}}
        onSetSimpleTab={() => {}}
        onCloseSidebar={() => {}}
        onChangeFilter={() => {}}
        onMarkThreadRead={() => {}}
        onMarkThreadsRead={() => 0}
        onFlash={() => {}}
        onOpenHireFlow={() => {}}
        onOpenGroupModal={() => {}}
        onOpenSkillsModal={() => {}}
        onOpenAgentProfile={() => {}}
      />,
    );
    expect(simpleHtml).toContain('data-testid="sidebar-pinned-section"');
    expect(simpleHtml.match(/data-thread-id="h1:dm1"/g)?.length).toBe(1);
    expect(simpleHtml.match(/data-thread-id="h1:g1"/g)?.length).toBe(1);
    expect(simpleHtml.match(/data-thread-id="h1:dm2"/g)?.length).toBe(1);
  });

  it('pins the dedicated platform secretary DM at top by default unless explicitly dismissed', () => {
    expect(mergeDefaultSecretaryPin(['h1:g1'], 'h1:dm-sec')).toEqual(['h1:dm-sec', 'h1:g1']);
    // No duplicate when user already pinned it explicitly
    expect(mergeDefaultSecretaryPin(['h1:g1', 'h1:dm-sec'], 'h1:dm-sec')).toEqual(['h1:g1', 'h1:dm-sec']);
    // Respects explicit user dismissal
    expect(mergeDefaultSecretaryPin(['h1:g1'], 'h1:dm-sec', ['h1:dm-sec'])).toEqual(['h1:g1']);
    // Null secretary thread is a no-op
    expect(mergeDefaultSecretaryPin(['h1:g1'], null)).toEqual(['h1:g1']);

    // Dismissed storage is host-scoped
    const storage = new MemoryStorage();
    expect(sidebarDismissedPinsStorageKey('host-a')).toBe('musedesk:pins-dismissed:v1:host-a');
    writeDismissedDefaultPinIds('host-a', ['h1:dm-sec'], storage);
    expect(readDismissedDefaultPinIds('host-a', storage)).toEqual(['h1:dm-sec']);
    expect(readDismissedDefaultPinIds('host-b', storage)).toEqual([]);

    const sec: Agent = { ...makeAgent('sec', '全局秘书'), isPlatformAdmin: true };
    const dev = makeAgent('dev', '周航');
    const dmSec = makeThread('dm-sec', 'dm', '全局秘书', sec.id, [sec.id]);
    const dmDev = makeThread('dm-dev', 'dm', '周航', dev.id, [dev.id]);
    const agentMap = new Map([
      [sec.id, sec],
      [dev.id, dev],
    ]);
    const dmMap = new Map([
      [sec.id, dmSec],
      [dev.id, dmDev],
    ]);

    // Simple mode: empty pinnedIds still renders platform secretary inside pinned section (strictly once)
    const simpleHtml = renderToStaticMarkup(
      <SidebarSimpleLists
        simpleTab="chats"
        sidebarFilter="all"
        scopedNeedsMeStats={{ count: 0, hasTier1: false, unreadCount: 0, unreadThreadIds: [] }}
        simpleMixedChats={[
          { kind: 'dm', thread: dmDev, agent: dev, lastTs: 200, busy: false, order: 0 },
          { kind: 'dm', thread: dmSec, agent: sec, lastTs: 100, busy: false, order: 1 },
        ]}
        hostGroups={[]}
        filteredAgents={[dev, sec]}
        activeThreadId={null}
        pinnedIds={[]}
        pinnedSet={new Set()}
        search=""
        enabledSkillsCount={0}
        agentById={(id) => agentMap.get(id)}
        dmOf={(id) => dmMap.get(id)}
        lastText={() => ''}
        dmPreviewText={() => ''}
        formatShortTime={() => ''}
        onSelectThread={() => {}}
        onTogglePin={() => {}}
        onSetSimpleTab={() => {}}
        onCloseSidebar={() => {}}
        onChangeFilter={() => {}}
        onMarkThreadRead={() => {}}
        onMarkThreadsRead={() => 0}
        onFlash={() => {}}
        onOpenHireFlow={() => {}}
        onOpenGroupModal={() => {}}
        onOpenSkillsModal={() => {}}
        onOpenAgentProfile={() => {}}
      />,
    );
    expect(simpleHtml).toContain('data-testid="sidebar-pinned-section"');
    expect(simpleHtml.match(/data-thread-id="h1:dm-sec"/g)?.length).toBe(1);
    expect(simpleHtml.indexOf('data-thread-id="h1:dm-sec"')).toBeLessThan(
      simpleHtml.indexOf('data-thread-id="h1:dm-dev"'),
    );

    // Dismissing secretary removes pinned section cleanly in Simple & Geek modes
    const dismissedGeekHtml = renderToStaticMarkup(
      <SidebarGeekLists
        activeHost={host}
        activeThreadId={null}
        sidebarFilter="all"
        scopedNeedsMeStats={{ count: 0, hasTier1: false, unreadCount: 0, unreadThreadIds: [] }}
        sortedGeekGroups={[]}
        sortedGeekAgents={[
          { a: dev, dm: dmDev, order: 0, info: undefined },
          { a: sec, dm: dmSec, order: 1, info: undefined },
        ]}
        attentionByThreadId={{}}
        pinnedIds={[]}
        pinnedSet={new Set()}
        dismissedPinIds={[dmSec.id]}
        search=""
        agentById={(id) => agentMap.get(id)}
        dmOf={(id) => dmMap.get(id)}
        lastText={() => ''}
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
    expect(dismissedGeekHtml).not.toContain('data-testid="sidebar-pinned-section"');
    expect(dismissedGeekHtml.match(/data-thread-id="h1:dm-sec"/g)?.length).toBe(1);
  });
});
