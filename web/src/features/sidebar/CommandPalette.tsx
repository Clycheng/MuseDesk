import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Pin, Search, X } from 'lucide-react';
import { formatBadgeCount, type ThreadAttentionInfo } from '@musedesk/core';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import {
  buildCommandPaletteItems,
  isCommandPaletteShortcut,
  shouldIgnorePaletteKeyEvent,
  stepPaletteIndex,
} from '@/features/sidebar/commandPaletteLogic';
import { useSidebarPins } from '@/features/sidebar/useSidebarPins';
import { GENERAL_WORKSPACE_ID } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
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

export function CommandPalette({
  open,
  onOpenChange,
  activeHost,
  hostAgents,
  hostThreads,
  workspaces,
  selectedWorkspaceId,
  activeThreadId,
  attentionByThreadId,
  onSelectThread,
}: CommandPaletteProps) {
  const { pick } = useT();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { pinnedIds } = useSidebarPins(activeHost?.id);

  const items = useMemo(
    () =>
      buildCommandPaletteItems({
        hostId: activeHost?.id,
        hostAgents,
        hostThreads,
        workspaces,
        selectedWorkspaceId,
        pinnedIds,
        attentionByThreadId,
        query,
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
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeHost, open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const prevOverflow = typeof document !== 'undefined' ? document.body.style.overflow : '';
    if (typeof document !== 'undefined') document.body.style.overflow = 'hidden';
    const raf = typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame(() => inputRef.current?.focus()) : 0;
    return () => {
      if (raf && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(raf);
      if (typeof document !== 'undefined') document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (selectedIndex >= items.length) setSelectedIndex(0);
  }, [items.length, selectedIndex]);

  if (!open || !activeHost) return null;

  const scopeLabel =
    selectedWorkspaceId === 'all'
      ? pick('全部项目', 'All Spaces')
      : selectedWorkspaceId === GENERAL_WORKSPACE_ID
        ? pick('通用空间', 'General Space')
        : workspaces.find((w) => w.id === selectedWorkspaceId)?.name || pick('当前空间', 'Current Space');

  const selectAndClose = (threadId: string) => {
    onOpenChange(false);
    onSelectThread(threadId);
  };

  return (
    <div
      data-testid="command-palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={pick('快速跳转会话', 'Quick switch conversation')}
      onClick={() => onOpenChange(false)}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[12vh] backdrop-blur-xs"
    >
      <div
        data-testid="command-palette-panel"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[68vh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--sep)] px-4 py-3">
          <Search size={16} className="shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            data-testid="command-palette-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(e) => {
              if (shouldIgnorePaletteKeyEvent(e)) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((prev) => stepPaletteIndex(prev, 1, items.length));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((prev) => stepPaletteIndex(prev, -1, items.length));
              } else if (e.key === 'Enter' && items[selectedIndex]) {
                e.preventDefault();
                selectAndClose(items[selectedIndex].threadId);
              }
            }}
            placeholder={pick('搜索当前空间的群聊、群成员或 AI 员工…', 'Search groups, members, or AI employees…')}
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
          />
          <span className="shrink-0 rounded-md bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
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
          {items.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[var(--ink-3)]">
              {pick('当前空间内没有匹配的群聊或成员', 'No matching groups or members in this space')}
            </div>
          ) : (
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
        </div>

        <div className="flex items-center justify-between border-t border-[var(--sep)] bg-[var(--fill-2)]/60 px-4 py-2 text-[11px] text-[var(--ink-3)]">
          <span>{pick('↑ ↓ 切换 · Enter 瞬移 · Esc 关闭', '↑ ↓ Navigate · Enter Jump · Esc Close')}</span>
          <span>{pick(`${items.length} 项结果`, `${items.length} results`)}</span>
        </div>
      </div>
    </div>
  );
}
