import { Folder, FolderGit2, History, Search } from 'lucide-react';
import { AppleSelect, type AppleSelectOption } from '@/components/AppleSelect';
import { resolveWorkspaceAccentColor } from '@/components/WorkspaceIsolationBar';
import { GENERAL_WORKSPACE_ID, isRealNamedWorkspace } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import type { HostAttentionSummary } from '@musedesk/core';
import type { ArchiveStats, Host, User, WorkspaceInfo } from '@/types/musedesk';

export const ALL_WORKSPACES_DOT_COLOR = '#0071E3';
export const GENERAL_WORKSPACE_DOT_COLOR = '#64748B';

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

export interface SidebarArchiveButtonProps {
  archiveStats: ArchiveStats;
  title: string;
  ariaLabel: string;
  onOpenArchiveModal: () => void;
  onCloseSidebar: () => void;
}

export function SidebarArchiveButton({
  archiveStats,
  title,
  ariaLabel,
  onOpenArchiveModal,
  onCloseSidebar,
}: SidebarArchiveButtonProps) {
  return (
    <button
      type="button"
      data-testid="sidebar-archive-trigger"
      data-session-count={archiveStats.sessionCount}
      data-doc-count={archiveStats.docCount}
      onClick={() => {
        onOpenArchiveModal();
        onCloseSidebar();
      }}
      title={title}
      aria-label={ariaLabel}
      className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl border border-[var(--sep)] bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
    >
      <History size={14} aria-hidden="true" />
    </button>
  );
}

export function buildWorkspaceSwitcherOptions(params: {
  isSimple: boolean;
  scopedWorkspaces: WorkspaceInfo[];
  attentionSummary: HostAttentionSummary;
  allProjectsLabel: string;
  pick: (zh: string, en: string) => string;
}): AppleSelectOption[] {
  const { isSimple, scopedWorkspaces, attentionSummary, allProjectsLabel, pick } = params;
  const generalAtt = attentionSummary.byWorkspaceId[GENERAL_WORKSPACE_ID];
  const generalAttCount = generalAtt ? (generalAtt.unreadCount > 0 ? generalAtt.unreadCount : generalAtt.tier1Count) : 0;

  const allOption: AppleSelectOption = {
    value: 'all',
    label: allProjectsLabel,
    colorDot: ALL_WORKSPACES_DOT_COLOR,
    description: pick('查看全部空间的会话', 'Chats across all workspaces'),
    ...(!isSimple && scopedWorkspaces.length > 0 ? { badge: scopedWorkspaces.length } : {}),
  };

  const generalOption: AppleSelectOption = {
    value: GENERAL_WORKSPACE_ID,
    label: pick('通用空间', 'General Space'),
    colorDot: GENERAL_WORKSPACE_DOT_COLOR,
    description: pick('未绑定目录的通用对话', 'General chats without a folder'),
    attentionCount: generalAttCount,
    attentionUrgent: Boolean(generalAtt?.hasUrgent),
  };

  const workspaceOptions: AppleSelectOption[] = scopedWorkspaces.map((w) => {
    const wsAtt = attentionSummary.byWorkspaceId[w.id];
    const attCount = wsAtt ? (wsAtt.unreadCount > 0 ? wsAtt.unreadCount : wsAtt.tier1Count) : 0;
    return {
      value: w.id,
      label: w.name,
      colorDot: resolveWorkspaceAccentColor(w),
      ...(!isSimple && w.rootPath ? { description: w.rootPath } : {}),
      ...(!isSimple && w.sessionCount > 0 ? { badge: w.sessionCount } : {}),
      attentionCount: attCount,
      attentionUrgent: Boolean(wsAtt?.hasUrgent),
    };
  });

  return [allOption, generalOption, ...workspaceOptions];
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
  const scopedWorkspaces = isSimple ? namedWorkspaces : realWorkspaces;
  const showWorkspaceSwitcher = Boolean(user && activeHost && (scopedWorkspaces.length > 0 || !isSimple));

  const workspaceOptions = buildWorkspaceSwitcherOptions({
    isSimple,
    scopedWorkspaces,
    attentionSummary,
    allProjectsLabel: t('wb.allProjects'),
    pick,
  });

  const activeOption = workspaceOptions.find((o) => o.value === selectedWorkspaceId) ?? workspaceOptions[0];
  const hasArchiveCounts = archiveStats.sessionCount > 0 || archiveStats.docCount > 0;
  const archiveTitle = hasArchiveCounts
    ? pick(
        `本机历史会话汇总与接管（${archiveStats.sessionCount} 会话 / ${archiveStats.docCount} 文档）`,
        `Local session history & adopt (${archiveStats.sessionCount} sessions / ${archiveStats.docCount} docs)`,
      )
    : pick('本机历史会话汇总与接管', 'Local session history & adopt');

  return (
    <>
      {showWorkspaceSwitcher && (
        <div
          data-testid="workspace-switcher-bar"
          data-active-workspace={activeOption?.value ?? 'all'}
          data-active-color={activeOption?.colorDot ?? ALL_WORKSPACES_DOT_COLOR}
          className="mx-4 mb-2 shrink-0"
        >
          <AppleSelect
            testId="workspace-switcher"
            variant="surface"
            value={selectedWorkspaceId}
            onChange={onSelectWorkspace}
            ariaLabel={isSimple ? pick('切换工作空间', 'Switch workspace') : pick('切换项目工作区', 'Switch project workspace')}
            icon={isSimple ? <Folder size={13} /> : <FolderGit2 size={13} />}
            triggerAttentionCount={otherWorkspacesAttention.count}
            triggerAttentionUrgent={otherWorkspacesAttention.urgent}
            triggerAttentionTitle={pick(
              '其他工作区有待我处理的事项',
              'Other workspaces have items needing your attention',
            )}
            optionAttentionTestIdPrefix="workspace-option-attention"
            options={workspaceOptions}
          />
        </div>
      )}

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
          <>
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
            <SidebarArchiveButton
              archiveStats={archiveStats}
              title={archiveTitle}
              ariaLabel={pick('本机历史会话汇总与接管', 'Local session history & adopt')}
              onOpenArchiveModal={onOpenArchiveModal}
              onCloseSidebar={onCloseSidebar}
            />
          </>
        )}
      </div>
    </>
  );
}
