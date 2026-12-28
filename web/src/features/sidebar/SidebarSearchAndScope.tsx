import { Folder, FolderGit2, History, Search } from 'lucide-react';
import { AppleSelect } from '@/components/AppleSelect';
import { resolveWorkspaceAccentColor } from '@/components/WorkspaceIsolationBar';
import { GENERAL_WORKSPACE_ID, isRealNamedWorkspace } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import type { HostAttentionSummary } from '@musedesk/core';
import type { ArchiveStats, Host, User, WorkspaceInfo } from '@/types/musedesk';

export interface SidebarSearchAndScopeProps {
  user: User | null;
  activeHost: Host | null;
  isSimple: boolean;
  search: string;
  workspaces: WorkspaceInfo[];
  namedWorkspaces: WorkspaceInfo[];
  selectedWorkspaceId: string;
  archiveStats: ArchiveStats;
  attentionSummary: HostAttentionSummary;
  otherWorkspacesAttention: { count: number; urgent: boolean };
  onSetSearch: (q: string) => void;
  onSelectWorkspace: (wsId: string) => void;
  onOpenArchiveModal: () => void;
  onCloseSidebar: () => void;
  onOpenCommandPalette: () => void;
}

export function SidebarSearchAndScope({
  user,
  activeHost,
  isSimple,
  search,
  workspaces,
  namedWorkspaces,
  selectedWorkspaceId,
  archiveStats,
  attentionSummary,
  otherWorkspacesAttention,
  onSetSearch,
  onSelectWorkspace,
  onOpenArchiveModal,
  onCloseSidebar,
  onOpenCommandPalette,
}: SidebarSearchAndScopeProps) {
  const { t, pick } = useT();
  const realWorkspaces = workspaces.filter(isRealNamedWorkspace);
  const generalAtt = attentionSummary.byWorkspaceId[GENERAL_WORKSPACE_ID];
  const generalAttCount = generalAtt ? (generalAtt.unreadCount > 0 ? generalAtt.unreadCount : generalAtt.tier1Count) : 0;
  const generalOption = {
    value: GENERAL_WORKSPACE_ID,
    label: pick('通用空间', 'General Space'),
    colorDot: '#64748B',
    attentionCount: generalAttCount,
    attentionUrgent: Boolean(generalAtt?.hasUrgent),
  };
  const toWorkspaceOption = (w: WorkspaceInfo, withBadge: boolean) => {
    const wsAtt = attentionSummary.byWorkspaceId[w.id];
    const attCount = wsAtt ? (wsAtt.unreadCount > 0 ? wsAtt.unreadCount : wsAtt.tier1Count) : 0;
    return {
      value: w.id,
      label: w.name,
      colorDot: resolveWorkspaceAccentColor(w),
      ...(withBadge && w.sessionCount > 0 ? { badge: w.sessionCount } : {}),
      attentionCount: attCount,
      attentionUrgent: Boolean(wsAtt?.hasUrgent),
    };
  };

  return (
    <>
      <div className="mx-4 mb-2 flex shrink-0 items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
          <input
            type="search"
            value={search}
            onChange={(e) => onSetSearch(e.target.value)}
            placeholder={isSimple ? pick('搜索消息、成员或群聊', 'Search chats, team, or groups') : t('wb.search')}
            className="h-8.5 w-full rounded-xl bg-[var(--fill)] pr-2.5 pl-8.5 text-sm outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
          />
        </div>
        {user && activeHost && (
          <button
            type="button"
            data-testid="sidebar-cmdk-trigger"
            onClick={onOpenCommandPalette}
            title={pick('快速跳转会话 (⌘K / Ctrl+K)', 'Quick jump (⌘K / Ctrl+K)')}
            aria-label={pick('快速跳转会话', 'Quick jump')}
            className="inline-flex h-8.5 shrink-0 items-center rounded-xl border border-[var(--sep)] bg-[var(--fill)] px-2 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
          >
            ⌘K
          </button>
        )}
      </div>

      {isSimple ? (
        user &&
        activeHost &&
        namedWorkspaces.length >= 1 && (
          <div className="mx-4 mb-2 shrink-0">
            <AppleSelect
              value={selectedWorkspaceId}
              onChange={onSelectWorkspace}
              ariaLabel={pick('按文件夹筛选', 'Filter by folder')}
              icon={<Folder size={13} />}
              triggerAttentionCount={otherWorkspacesAttention.count}
              triggerAttentionUrgent={otherWorkspacesAttention.urgent}
              triggerAttentionTitle={pick('其他工作区有待你处理的事项', 'Other workspaces have items needing you')}
              optionAttentionTestIdPrefix="workspace-option-attention"
              options={[
                { value: 'all', label: t('wb.allProjects') },
                generalOption,
                ...namedWorkspaces.map((w) => toWorkspaceOption(w, false)),
              ]}
            />
          </div>
        )
      ) : (
        user &&
        activeHost &&
        (realWorkspaces.length > 0 || archiveStats.sessionCount > 0) && (
          <div className="mx-4 mb-2 shrink-0 space-y-1.5">
            {realWorkspaces.length > 0 && (
              <AppleSelect
                value={selectedWorkspaceId}
                onChange={onSelectWorkspace}
                ariaLabel="切换项目工作区"
                icon={<FolderGit2 size={13} />}
                triggerAttentionCount={otherWorkspacesAttention.count}
                triggerAttentionUrgent={otherWorkspacesAttention.urgent}
                triggerAttentionTitle={pick('其他工作区有待你处理的事项', 'Other workspaces have items needing you')}
                optionAttentionTestIdPrefix="workspace-option-attention"
                options={[
                  { value: 'all', label: t('wb.allProjects'), badge: realWorkspaces.length },
                  generalOption,
                  ...realWorkspaces.map((w) => toWorkspaceOption(w, true)),
                ]}
              />
            )}

            <button
              type="button"
              onClick={() => {
                onOpenArchiveModal();
                onCloseSidebar();
              }}
              className="flex w-full items-center gap-2 rounded-xl bg-[var(--accent-soft)]/75 px-2.5 py-2 text-left text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent-soft)]"
            >
              <History size={14} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {pick(
                  `历史汇总 · ${archiveStats.sessionCount} 会话 / ${archiveStats.docCount} 文档`,
                  `History · ${archiveStats.sessionCount} sessions / ${archiveStats.docCount} docs`,
                )}
              </span>
              <span className="shrink-0 rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] text-white">
                {t('wb.adopt')}
              </span>
            </button>
          </div>
        )
      )}
    </>
  );
}
