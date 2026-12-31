import { CornerDownLeft, Pin } from 'lucide-react';
import { formatBadgeCount } from '@musedesk/core';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import { CommandPaletteRemoteSection } from '@/features/search/CommandPaletteRemoteSection';
import type { WorkspaceDocHit, WorkspaceMessageHit } from '@/features/search/workspaceSearchClient';
import type { CommandPaletteItem } from '@/features/sidebar/commandPaletteLogic';
import { GENERAL_WORKSPACE_ID } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import type { WorkspaceInfo } from '@/types/musedesk';

export function resolvePaletteScopeLabel(params: {
  isMemberScope: boolean;
  selectedWorkspaceId: string;
  workspaces: WorkspaceInfo[];
  pick: (zh: string, en: string) => string;
}): string {
  const { isMemberScope, selectedWorkspaceId, workspaces, pick } = params;
  if (isMemberScope) return pick('已授权范围', 'Authorized Scope');
  if (selectedWorkspaceId === 'all') return pick('全部项目', 'All Spaces');
  if (selectedWorkspaceId === GENERAL_WORKSPACE_ID) return pick('仅搜：通用空间', 'Space: General');
  const wsName = workspaces.find((w) => w.id === selectedWorkspaceId)?.name;
  return pick(`仅搜：${wsName || '当前空间'}`, `Space: ${wsName || 'Current'}`);
}

export interface CommandPaletteResultsListProps {
  hasAnyResults: boolean;
  items: CommandPaletteItem[];
  selectedIndex: number;
  activeThreadId: string | null;
  onHighlightIndex: (idx: number) => void;
  onSelectThread: (threadId: string) => void;
  query: string;
  remoteLoading: boolean;
  remoteError: string | null;
  remoteMessages: WorkspaceMessageHit[];
  remoteDocs: WorkspaceDocHit[];
  activeDoc: WorkspaceDocHit | null;
  isMemberScope: boolean;
  onSelectMessage: (hit: WorkspaceMessageHit) => void;
  onSelectDoc: (doc: WorkspaceDocHit) => void;
  onCloseDoc: () => void;
}

export function CommandPaletteResultsList({
  hasAnyResults, items, selectedIndex, activeThreadId, onHighlightIndex, onSelectThread, query,
  remoteLoading, remoteError, remoteMessages, remoteDocs, activeDoc, isMemberScope,
  onSelectMessage, onSelectDoc, onCloseDoc,
}: CommandPaletteResultsListProps) {
  const { pick } = useT();

  return (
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
                    onMouseEnter={() => onHighlightIndex(idx)}
                    onClick={() => onSelectThread(item.threadId)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition ${highlighted ? 'bg-[var(--accent)] text-white' : 'hover:bg-[var(--fill-2)]'}`}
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
                          <Pin size={11} data-testid="command-palette-pin-badge" className={`shrink-0 fill-current ${highlighted ? 'text-white/90' : 'text-[var(--accent)]'}`} aria-label={pick('已置顶', 'Pinned')} />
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
            query={query} loading={remoteLoading} error={remoteError}
            messages={remoteMessages} docs={remoteDocs} activeDoc={activeDoc}
            isMemberScope={isMemberScope} onSelectMessage={onSelectMessage}
            onSelectDoc={onSelectDoc} onCloseDoc={onCloseDoc}
          />
        </>
      )}
    </div>
  );
}
