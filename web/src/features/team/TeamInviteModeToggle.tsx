import { ShieldCheck, Users } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { TeamAccessMode } from '@/types/musedesk';

export interface TeamInviteModeToggleProps {
  value: TeamAccessMode;
  onChange: (next: TeamAccessMode) => void;
}

export function TeamInviteModeToggle({ value, onChange }: TeamInviteModeToggleProps) {
  const { pick } = useT();
  const isIsolated = value === 'isolated_tenant';

  return (
    <div className="mb-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="invite-access-mode-toggle">
      <button
        type="button"
        data-testid="invite-mode-isolated-tenant"
        aria-pressed={isIsolated}
        onClick={() => onChange('isolated_tenant')}
        className={`rounded-xl border px-3 py-2 text-left transition ${
          isIsolated
            ? 'border-violet-500/70 bg-violet-500/10 ring-1 ring-violet-500/30'
            : 'border-[var(--sep)] bg-[var(--surface-solid)] hover:bg-[var(--fill-2)]'
        }`}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
          <ShieldCheck size={13} className={isIsolated ? 'text-violet-600 dark:text-violet-400' : 'text-[var(--ink-2)]'} />
          <span>{pick('独立零知情隔离区', 'Zero-Knowledge Isolated')}</span>
          <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">
            {pick('推荐', 'Default')}
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-snug text-[var(--ink-2)]">
          {pick('互不可见数据与对话，共享主机 API 算力，无需选空间。', 'Private workspace & memory, shared host API compute.')}
        </p>
      </button>

      <button
        type="button"
        data-testid="invite-mode-shared-scope"
        aria-pressed={!isIsolated}
        onClick={() => onChange('shared_scope')}
        className={`rounded-xl border px-3 py-2 text-left transition ${
          !isIsolated
            ? 'border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/30'
            : 'border-[var(--sep)] bg-[var(--surface-solid)] hover:bg-[var(--fill-2)]'
        }`}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
          <Users size={13} className={!isIsolated ? 'text-[var(--accent)]' : 'text-[var(--ink-2)]'} />
          <span>{pick('共享指定空间 / 群', 'Shared Workspace / Group')}</span>
        </div>
        <p className="mt-1 text-[11px] leading-snug text-[var(--ink-2)]">
          {pick('邀请协作者进入你指定的单个工作区或群聊同群协作。', 'Collaborate inside a specific workspace or group.')}
        </p>
      </button>
    </div>
  );
}
