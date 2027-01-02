import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';
import type { ThreadAttentionInfo } from '@musedesk/core';
import {
  jumpToSearchedMessage, resolveFullThreadId, scheduleDebouncedWorkspaceSearch, searchMemberLocal,
  type WorkspaceDocHit, type WorkspaceMessageHit,
} from '@/features/search/workspaceSearchClient';
import {
  buildCommandPaletteItems, isCommandPaletteShortcut, shouldIgnorePaletteKeyEvent, stepPaletteIndex,
} from '@/features/sidebar/commandPaletteLogic';
import { CommandPaletteResultsList, resolvePaletteScopeLabel } from '@/features/sidebar/CommandPaletteResultsList';
import { useSidebarPins } from '@/features/sidebar/useSidebarPins';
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
  onOpenShortcuts?: () => void;
}

const REMOTE_DEBOUNCE_MS = 200;
const EMPTY_REMOTE = { loading: false, error: null as string | null, messages: [] as WorkspaceMessageHit[], docs: [] as WorkspaceDocHit[] };

export function shouldRenderPaletteContent(totalCount: number, remoteLoading: boolean, remoteError: string | null | undefined): boolean {
  return totalCount > 0 || remoteLoading || Boolean(remoteError);
}

export function CommandPalette({
  open, onOpenChange, activeHost, hostAgents, hostThreads, workspaces,
  selectedWorkspaceId, activeThreadId, attentionByThreadId, onSelectThread, onOpenShortcuts,
}: CommandPaletteProps) {
  const { pick } = useT();
  const ime = useImeGuard();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [remote, setRemote] = useState(EMPTY_REMOTE);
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
    if (!open) { requestSeqRef.current += 1; setRemote(EMPTY_REMOTE); setActiveDoc(null); return; }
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
    if (!open || !activeHost || trimmed.length < 1) { setRemote(EMPTY_REMOTE); return; }
    if (isMemberScope) {
      const scoped = localRef.current.hostThreads.filter((t) => t.hostId === activeHost.id);
      const local = searchMemberLocal(scoped, localRef.current.sharedDocs, trimmed, 15, selectedWorkspaceId, localRef.current.workspaces);
      setRemote({ loading: false, error: null, messages: local.messages, docs: local.docs });
      return;
    }
    setRemote({ loading: true, error: null, messages: [], docs: [] });
    return scheduleDebouncedWorkspaceSearch({
      workspaceId: selectedWorkspaceId, query: trimmed, delayMs: REMOTE_DEBOUNCE_MS, limit: 15,
      getSeq: () => requestSeqRef.current, nextSeq: () => ++requestSeqRef.current,
      onResult: (res) => setRemote({ loading: false, error: res.ok ? null : res.error || 'failed', messages: res.messages, docs: res.docs }),
    });
  }, [open, query, selectedWorkspaceId, activeHost, isMemberScope]);

  useEffect(() => { if (selectedIndex >= items.length) setSelectedIndex(0); }, [items.length, selectedIndex]);

  if (!open || !activeHost) return null;

  const scopeLabel = resolvePaletteScopeLabel({ isMemberScope, selectedWorkspaceId, workspaces, pick });
  const selectAndClose = (threadId: string) => { onOpenChange(false); onSelectThread(threadId); };
  const handleSelectMessageHit = (hit: WorkspaceMessageHit) => {
    const fullTid = resolveFullThreadId(activeHost.id, hit.threadId);
    onOpenChange(false);
    onSelectThread(fullTid);
    void jumpToSearchedMessage(activeHost.id, fullTid, hit.messageId, hit.dbId);
  };

  const totalCount = items.length + remote.messages.length + remote.docs.length;
  const hasAnyResults = shouldRenderPaletteContent(totalCount, remote.loading, remote.error);

  return (
    <div data-testid="command-palette-backdrop" role="dialog" aria-modal="true" aria-label={pick('快速跳转与空间搜索', 'Quick switch & workspace search')} onClick={() => onOpenChange(false)} className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[12vh] backdrop-blur-xs">
      <div data-testid="command-palette-panel" onClick={(e) => e.stopPropagation()} className="flex max-h-[72vh] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-[var(--sep)] px-4 py-3">
          <Search size={16} className="shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
          <input
            ref={inputRef} type="text" data-testid="command-palette-input" value={query}
            onChange={(e) => { setQuery(e.target.value); setSelectedIndex(0); }}
            onCompositionStart={ime.onCompositionStart} onCompositionEnd={ime.onCompositionEnd}
            onKeyDown={(e) => {
              if (shouldIgnorePaletteKeyEvent(e) || ime.shouldSuppressConfirmKey(e)) return;
              if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIndex((prev) => stepPaletteIndex(prev, 1, items.length)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIndex((prev) => stepPaletteIndex(prev, -1, items.length)); }
              else if (e.key === 'Enter' && items[selectedIndex]) { e.preventDefault(); selectAndClose(items[selectedIndex].threadId); }
            }}
            placeholder={pick('搜索群聊、员工、历史聊天记录或文档…', 'Search groups, agents, messages, or docs…')}
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
          />
          <span data-testid="command-palette-scope-badge" className="max-w-[160px] shrink-0 truncate rounded-md bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">{scopeLabel}</span>
          <button type="button" aria-label={pick('关闭', 'Close')} onClick={() => onOpenChange(false)} className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"><X size={14} /></button>
        </div>

        <CommandPaletteResultsList
          hasAnyResults={hasAnyResults} items={items} selectedIndex={selectedIndex} activeThreadId={activeThreadId}
          onHighlightIndex={setSelectedIndex} onSelectThread={selectAndClose} query={query}
          remoteLoading={remote.loading} remoteError={remote.error} remoteMessages={remote.messages}
          remoteDocs={remote.docs} activeDoc={activeDoc} isMemberScope={isMemberScope}
          onSelectMessage={handleSelectMessageHit} onSelectDoc={setActiveDoc} onCloseDoc={() => setActiveDoc(null)}
        />

        <div className="flex items-center justify-between gap-2 border-t border-[var(--sep)] bg-[var(--fill-2)]/60 px-4 py-2 text-[11px] text-[var(--ink-3)]">
          <span>{pick('↑ ↓ 切换 · Enter 瞬移 · Esc 关闭', '↑ ↓ Navigate · Enter Jump · Esc Close')}</span>
          <div className="flex items-center gap-3">
            {onOpenShortcuts && (
              <button
                type="button"
                data-testid="command-palette-shortcuts-btn"
                onClick={() => { onOpenChange(false); onOpenShortcuts(); }}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
              >
                <Keyboard size={12} aria-hidden="true" />
                <span>{pick('查看快捷键', 'View shortcuts')}</span>
              </button>
            )}
            <span>{pick(`${totalCount} 项结果`, `${totalCount} results`)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
