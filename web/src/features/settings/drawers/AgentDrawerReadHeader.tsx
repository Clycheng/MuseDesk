import { Pencil, ShieldCheck } from 'lucide-react';
import { getEngineInfo, isPluginCliEngine } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { AIBadge } from '@/components/AIBadge';
import { EnginePill } from '@/components/Avatar';
import type { Agent, Host } from '@/types/musedesk';

export function AgentDrawerReadHeader({
  host,
  dmAgent,
  isSimple,
  onEdit,
}: {
  host: Host;
  dmAgent: Agent;
  isSimple: boolean;
  onEdit: () => void;
}) {
  const { pick } = useT();
  const dmEngInfo = getEngineInfo(host, dmAgent.engine);

  return (
    <>
      <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
        <span className="text-xl font-bold">{dmAgent.name}</span>
        {isSimple && <AIBadge />}
        {dmAgent.isPlatformAdmin && (
          <span
            data-testid="drawer-platform-admin-badge"
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#eef2ff] px-2 py-0.5 text-[11px] font-semibold text-[#3730a3] ring-1 ring-indigo-500/20 dark:bg-indigo-500/20 dark:text-[#c7d2fe] dark:ring-indigo-400/25"
          >
            <ShieldCheck size={11} className="shrink-0" aria-hidden="true" />
            <span>{isSimple ? pick('平台总管', 'Manager') : pick('平台秘书 · Admin', 'Secretary · Admin')}</span>
          </span>
        )}
        <button
          type="button"
          onClick={onEdit}
          title={isSimple ? pick('编辑员工简历', 'Edit employee profile') : pick('编辑 Agent 信息', 'Edit Agent settings')}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
        >
          <Pencil size={13} />
        </button>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--ink-2)]">
        <span>{dmAgent.role}</span>
        {!isSimple && (
          <>
            <span>·</span>
            {isPluginCliEngine(dmEngInfo) && dmEngInfo?.command && (
              <span className="max-w-[140px] truncate font-mono text-[11px] text-[var(--ink-2)]">{dmEngInfo.command}</span>
            )}
            <EnginePill engine={dmAgent.engine} info={dmEngInfo} />
            {(dmAgent.model || dmEngInfo?.model) && (
              <span
                data-testid="drawer-agent-model-badge"
                className="max-w-[160px] truncate rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[var(--ink-2)]"
              >
                {dmAgent.model || dmEngInfo?.model}
              </span>
            )}
          </>
        )}
      </div>
    </>
  );
}
