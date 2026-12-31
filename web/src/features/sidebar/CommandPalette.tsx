import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Pin, Search, X } from 'lucide-react';
import { formatBadgeCount, type ThreadAttentionInfo } from '@musedesk/core';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import { CommandPaletteRemoteSection } from '@/features/search/CommandPaletteRemoteSection';
import {
  jumpToSearchedMessage,
  resolveFullThreadId,
  scheduleDebouncedWorkspaceSearch,
  searchMemberLocal,
  type WorkspaceDocHit,
  type WorkspaceMessageHit,
} from '@/features/search/workspaceSearchClient';
import {
  buildCommandPaletteItems,
  isCommandPaletteShortcut,
  shouldIgnorePaletteKeyEvent,
  stepPaletteIndex,
} from '@/features/sidebar/commandPaletteLogic';
import { useSidebarPins } from '@/features/sidebar/useSidebarPins';
import { GENERAL_WORKSPACE_ID } from '@/features/sidebar/workspaceScope';
import { isSharedMemberHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeHost: Host | null;
  hostAgents: Agent[];
  hostThreads: Thread[];
  workspaces: WorkspaceInfo[];
  selectedWorkspaceId: string;
  activeThreadId: string | null;
  attentionByThreadId: Record<string, ThreadAttentionInfo | undefined>;
  onSelectThread: (threadId: string) => void;
}

const REMOTE_DEBOUNCE_MS = 200;

export function shouldRenderPaletteContent(totalCount: number, remoteLoading: boolean, remoteError: string | null | undefined): boolean {
  return totalCount > 0 || remoteLoading || Boolean(remoteError);
}

export function CommandPalette({
  open, onOpenChange, activeHost, hostAgents, hostThreads, workspaces,
  selectedWorkspaceId, activeThreadId, attentionByThreadId, onSelectThread,
}: CommandPaletteProps) {
  const { pick } = useT();
  const ime = useImeGuard();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [remote, setRemote] = useState<{
    loading: boolean; error: string | null; messages: WorkspaceMessageHit[]; docs: WorkspaceDocHit[];
  }>({ loading: false, error: null, messages: [], docs: [] });
  const [activeDoc, setActiveDoc] = useState<WorkspaceDocHit | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);
  const sharedDocs = useWorkspaceStore((s) => s.sharedDocs);
  const localRef = useRef({ hostThreads, workspaces, sharedDocs });
  localRef.current = { hostThreads, workspaces, sharedDocs };
  const { pinnedIds } = useSidebarPins(activeHost?.id);
  const isMemberScope = isSharedMemberHost(activeHost);

  const items = useMemo(
    () => buildCommandPaletteItems({
      hostId: activeHost?.id, hostAgents, hostThreads, workspaces, selectedWorkspaceId, pinnedIds, attentionByThreadId, query,
    }),
    [activeHost?.id, hostAgents, hostThreads, workspaces, selectedWorkspaceId, pinnedIds, attentionByThreadId, query],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isCommandPaletteShortcut(e)) {
        if (!activeHost) return;
        e.preventDefault();
        onOpenChange(!open);
        return;
      }
      if (!open || shouldIgnorePaletteKeyEvent(e)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (activeDoc) setActiveDoc(null);
        else onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeHost, activeDoc, open, onOpenChange]);

  useEffect(() => {
    if (!open) {
      requestSeqRef.current += 1;
      setRemote({ loading: false, error: null, messages: [], docs: [] });
      setActiveDoc(null);
      return;
    }
    setQuery('');
    setSelectedIndex(0);
    setActiveDoc(null);
    const prevOverflow = typeof document !== 'undefined' ? document.body.style.overflow : '';
    if (typeof document !== 'undefined') document.body.style.overflow = 'hidden';
    const raf = typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame(() => inputRef.current?.focus()) : 0;
    return () => {
      if (raf && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(raf);
      if (typeof document !== 'undefined') document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  useEffect(() => {
    const trimmed = query.trim();
    requestSeqRef.current += 1;
    setActiveDoc(null);
    if (!open || !activeHost || trimmed.length < 1) {
      setRemote({ loading: false, error: null, messages: [], docs: [] });
      return;
    }
    if (isMemberScope) {
      const scoped = localRef.current.hostThreads.filter((t) => t.hostId === activeHost.id);
      const local = searchMemberLocal(scoped, localRef.current.sharedDocs, trimmed, 15, selectedWorkspaceId, localRef.current.workspaces);
      setRemote({ loading: false, error: null, messages: local.messages, docs: local.docs });
      return;
    }
    setRemote({ loading: true, error: null, messages: [], docs: [] });
    return scheduleDebouncedWorkspaceSearch({
      workspaceId: selectedWorkspaceId,
      query: trimmed,
      delayMs: REMOTE_DEBOUNCE_MS,
      limit: 15,
      getSeq: () => requestSeqRef.current,
      nextSeq: () => ++requestSeqRef.current,
      onResult: (res) => {
        setRemote({ loading: false, error: res.ok ? null : res.error || 'failed', messages: res.messages, docs: res.docs });
      },
    });
  }, [open, query, selectedWorkspaceId, activeHost, isMemberScope]);

  useEffect(() => {
    if (selectedIndex >= items.length) setSelectedIndex(0);
  }, [items.length, selectedIndex]);

  if (!open || !activeHost) return null;

  const scopeLabel = isMemberScope
    ? pick('已授权范围', 'Authorized Scope')
    : selectedWorkspaceId === 'all'
      ? pick('全部项目', 'All Spaces')
      : selectedWorkspaceId === GENERAL_WORKSPACE_ID
        ? pick('仅搜：通用空间', 'Space: General')
        : pick(
            `仅搜：${workspaces.find((w) => w.id === selectedWorkspaceId)?.name || '当前空间'}`,
            `Space: ${workspaces.find((w) => w.id === selectedWorkspaceId)?.name || 'Current'}`,
          );

  const selectAndClose = (threadId: string) => {
    onOpenChange(false);
    onSelectThread(threadId);
  };

  const handleSelectMessageHit = (hit: WorkspaceMessageHit) => {
    const fullTid = resolveFullThreadId(activeHost.id, hit.threadId);
    onOpenChange(false);
    onSelectThread(fullTid);
    void jumpToSearchedMessage(activeHost.id, fullTid, hit.messageId, hit.dbId);
  };

  const totalCount = items.length + remote.messages.length + remote.docs.length;
  const hasAnyResults = shouldRenderPaletteContent(totalCount, remote.loading, remote.error);

  return (
    <div
      data-testid="command-palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={pick('快速跳转与空间搜索', 'Quick switch & workspace search')}
      onClick={() => onOpenChange(false)}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[12vh] backdrop-blur-xs"
    >
      <div
        data-testid="command-palette-panel"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[72vh] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--sep)] px-4 py-3">
          <Search size={16} className="shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            data-testid="command-palette-input"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSelectedIndex(0); }}
            onCompositionStart={ime.onCompositionStart}
            onCompositionEnd={ime.onCompositionEnd}
            onKeyDown={(e) => {
              if (shouldIgnorePaletteKeyEvent(e) || ime.shouldSuppressConfirmKey(e)) return;
              if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIndex((prev) => stepPaletteIndex(prev, 1, items.length)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIndex((prev) => stepPaletteIndex(prev, -1, items.length)); }
              else if (e.key === 'Enter' && items[selectedIndex]) { e.preventDefault(); selectAndClose(items[selectedIndex].threadId); }
            }}
            placeholder={pick('搜索群聊、员工、历史聊天记录或文档…', 'Search groups, agents, messages, or docs…')}
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
          />
          <span
            data-testid="command-palette-scope-badge"
            className="max-w-[160px] shrink-0 truncate rounded-md bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]"
          >
            {scopeLabel}
          </span>
          <button
            type="button"
            aria-label={pick('关闭', 'Close')}
            onClick={() => onOpenChange(false)}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
          >
            <X size={14} />
          </button>
        </div>

        <div data-testid="command-palette-list" className="min-h-0 flex-1 overflow-y-auto p-2">
          {!hasAnyResults ? (
            <div className="px-4 py-10 text-center text-xs text-[var(--ink-3)]">
              {pick('当前空间内没有匹配的会话、消息或文档', 'No matching chats, messages, or docs in this space')}
            </div>
          ) : (
            <>
              {items.length > 0 && (
                <div className="space-y-0.5">
                  {items.map((item, idx) => {
                    const highlighted = idx === selectedIndex;
                    const isCurrent = item.threadId === activeThreadId;
                    return (
                      <button
                        key={item.threadId}
                        type="button"
                        data-testid="command-palette-item"
                        data-thread-id={item.threadId}
                        data-item-kind={item.kind}
                        data-highlighted={highlighted ? 'true' : 'false'}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => selectAndClose(item.threadId)}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition ${
                          highlighted ? 'bg-[var(--accent)] text-white' : 'hover:bg-[var(--fill-2)]'
                        }`}
                      >
                        {item.kind === 'group' ? (
                          <GroupAvatar threadId={item.rawId} fallbackName={item.title} size={34} />
                        ) : (
                          <AgentAvatar name={item.title} rawId={item.rawId} grad={item.agent?.grad} size={34} status={item.agent?.status} />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-[13.5px] font-semibold">{item.title}</span>
                            {item.pinned && (
                              <Pin
                                size={11}
                                data-testid="command-palette-pin-badge"
                                className={`shrink-0 fill-current ${highlighted ? 'text-white/90' : 'text-[var(--accent)]'}`}
                                aria-label={pick('已置顶', 'Pinned')}
                              />
                            )}
                            {isCurrent && (
                              <span className={`shrink-0 rounded px-1.5 text-[10px] font-medium ${highlighted ? 'bg-white/20 text-white' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}>
                                {pick('当前', 'Active')}
                              </span>
                            )}
                          </span>
                          <span className={`block truncate text-xs ${highlighted ? 'text-white/80' : 'text-[var(--ink-2)]'}`}>{item.subtitle}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {item.isWorking && (
                            <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${highlighted ? 'bg-white/20 text-white' : 'bg-[var(--accent-soft)] text-[var(--accent)]'}`}>
                              {pick('工作中', 'Working')}
                            </span>
                          )}
                          {item.unreadCount > 0 && (
                            <span className={`inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1.5 text-[10.5px] font-bold tabular-nums ${highlighted ? 'bg-white text-[var(--accent)]' : 'bg-[var(--accent)] text-white'}`}>
                              {formatBadgeCount(item.unreadCount)}
                            </span>
                          )}
                          {highlighted && <CornerDownLeft size={13} className="text-white/80" aria-hidden="true" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <CommandPaletteRemoteSection
                query={query}
                loading={remote.loading}
                error={remote.error}
                messages={remote.messages}
                docs={remote.docs}
                activeDoc={activeDoc}
                isMemberScope={isMemberScope}
                onSelectMessage={handleSelectMessageHit}
                onSelectDoc={setActiveDoc}
                onCloseDoc={() => setActiveDoc(null)}
              />
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--sep)] bg-[var(--fill-2)]/60 px-4 py-2 text-[11px] text-[var(--ink-3)]">
          <span>{pick('↑ ↓ 切换 · Enter 瞬移 · Esc 关闭', '↑ ↓ Navigate · Enter Jump · Esc Close')}</span>
          <span>{pick(`${totalCount} 项结果`, `${totalCount} results`)}</span>
        </div>
      </div>
    </div>
  );
}
