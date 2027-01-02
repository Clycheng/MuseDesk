import { Bot, Users, X } from 'lucide-react';
import type { TeamCenterTab } from './TeamManagementModal';

export interface TeamManagementHeaderProps {
  hostName: string;
  tab: TeamCenterTab;
  unsupportedCloud: boolean;
  activeMembersCount: number;
  maxMembers: number;
  hostAgentsCount: number;
  pick: (zh: string, en: string) => string;
  onSelectTab: (tab: TeamCenterTab) => void;
  onClose: () => void;
}

export function TeamManagementHeader({
  hostName,
  tab,
  unsupportedCloud,
  activeMembersCount,
  maxMembers,
  hostAgentsCount,
  pick,
  onSelectTab,
  onClose,
}: TeamManagementHeaderProps) {
  return (
    <>
      <div className="flex items-center justify-between border-b border-[var(--sep)] pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Users size={16} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-bold text-[var(--ink)]">
              {pick('团队管理中心', 'Team Management Center')}
            </h2>
            <p data-testid="team-modal-quota" className="truncate text-xs text-[var(--ink-2)]">
              {hostName} ·{' '}
              {unsupportedCloud
                ? pick(`AI 员工 ${hostAgentsCount} 位`, `${hostAgentsCount} AI agents`)
                : pick(
                    `真人成员 ${activeMembersCount}/${maxMembers} · AI 员工 ${hostAgentsCount} 位`,
                    `${activeMembersCount}/${maxMembers} members · ${hostAgentsCount} AI agents`,
                  )}
            </p>
          </div>
        </div>
        <button
          type="button" onClick={onClose} aria-label={pick('关闭', 'Close')}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
        >
          <X size={15} />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--fill)] p-1">
        <button
          type="button" data-testid="team-tab-members" onClick={() => onSelectTab('members')}
          className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
            tab === 'members' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          <Users size={13} />
          <span>{pick('真人协作成员', 'Collaborators')}</span>
          {!unsupportedCloud && (
            <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] tabular-nums text-[var(--ink-2)]">
              {activeMembersCount}
            </span>
          )}
        </button>
        <button
          type="button" data-testid="team-tab-agents" onClick={() => onSelectTab('agents')}
          className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
            tab === 'agents' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          <Bot size={13} />
          <span>{pick('AI 员工班底', 'AI Agents')}</span>
          <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] tabular-nums text-[var(--ink-2)]">
            {hostAgentsCount}
          </span>
        </button>
      </div>
    </>
  );
}
