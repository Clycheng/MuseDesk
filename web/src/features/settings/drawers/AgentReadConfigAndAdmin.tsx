import { FolderOpen, Info, Lock, Pencil, Shield, ShieldCheck, Zap } from 'lucide-react';
import { getEngineInfo, isBuiltinEngine } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { EnginePill } from '@/components/Avatar';
import { isGeneralWorkspacePath } from '@/features/settings/drawers/settingsDrawerHelpers';
import type { Agent, Host } from '@/types/musedesk';

export function AgentConfigSummaryCard({
  host,
  dmAgent,
  currentPerm,
  onEnterEdit,
}: {
  host: Host;
  dmAgent: Agent;
  currentPerm: 'auto' | 'ask' | 'readonly';
  onEnterEdit: () => void;
}) {
  const { pick } = useT();
  const info = getEngineInfo(host, dmAgent.engine);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('Agent 配置', 'Agent Configuration')}</span>
        <button
          type="button"
          onClick={onEnterEdit}
          className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
        >
          <Pencil size={11} />
          {pick('修改', 'Edit')}
        </button>
      </div>
      <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <span className="shrink-0 text-xs font-medium text-[var(--ink-2)]">{pick('AI 引擎', 'AI Engine')}</span>
          <div className="flex min-w-0 items-center gap-2">
            {info?.model && !isBuiltinEngine(dmAgent.engine) && (
              <span className="truncate font-mono text-[11px] text-[var(--ink-3)]">{info.model}</span>
            )}
            <EnginePill engine={dmAgent.engine} info={info} />
          </div>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-xs font-medium text-[var(--ink-2)]">{pick('执行权限', 'Execution Mode')}</span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
              currentPerm === 'readonly'
                ? 'bg-emerald-500/12 text-[#065f46] dark:bg-emerald-500/18 dark:text-[#6ee7b7]'
                : currentPerm === 'ask'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] dark:text-[#60a5fa]'
                  : 'bg-amber-500/14 text-amber-800 dark:bg-amber-500/18 dark:text-amber-300'
            }`}
          >
            {currentPerm === 'readonly' ? (
              <><Lock size={12} />{pick('只读', 'Read-only')}</>
            ) : currentPerm === 'ask' ? (
              <><Shield size={12} />{pick('手动审批', 'Ask Approval')}</>
            ) : (
              <><Zap size={12} />{pick('自动执行', 'Auto Execute')}</>
            )}
          </span>
        </div>
        <div className="space-y-1 px-4 py-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--ink-2)]">{pick('工作目录', 'Workspace Directory')}</span>
            <span className="text-[11px] text-[var(--ink-3)]">{pick(`运行在 ${host.name}`, `Running on ${host.name}`)}</span>
          </div>
          <div className="flex items-start gap-1.5 pt-0.5 font-mono text-xs font-medium break-all text-[var(--ink)]">
            <FolderOpen size={13} className="mt-0.5 shrink-0 text-[var(--ink-3)]" />
            <span>
              {isGeneralWorkspacePath(dmAgent.workspace)
                ? pick('不绑定项目（通用目录）', 'General (Unbound)')
                : dmAgent.workspace}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PlatformAdminToggleCard({
  dmAgent,
  existingAdmin,
  isSimple,
  onSetPlatformAdmin,
  onRequestConfirmPlatformAdmin,
}: {
  dmAgent: Agent;
  existingAdmin?: Agent;
  isSimple: boolean;
  onSetPlatformAdmin: (agentId: string, enabled: boolean) => void;
  onRequestConfirmPlatformAdmin: () => void;
}) {
  const { pick } = useT();
  const isAdmin = Boolean(dmAgent.isPlatformAdmin);

  return (
    <div
      data-testid="platform-admin-section"
      className={`space-y-2 rounded-2xl border px-4 py-3.5 transition ${
        isAdmin
          ? 'border-indigo-500/30 bg-indigo-500/[0.06] dark:border-indigo-400/25 dark:bg-indigo-500/12'
          : 'border-[var(--sep)] bg-[var(--fill-2)]'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#eef2ff] text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]">
            <ShieldCheck size={14} aria-hidden="true" />
          </span>
          <span className="truncate text-sm font-semibold text-[var(--ink)]">
            {isSimple ? pick('平台总管权限', 'Platform Manager') : pick('平台秘书（控制面 MCP）', 'Platform Secretary (Control Plane)')}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={isAdmin}
          data-testid="platform-admin-switch"
          onClick={() => (isAdmin ? onSetPlatformAdmin(dmAgent.id, false) : onRequestConfirmPlatformAdmin())}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
            isAdmin ? 'bg-[var(--accent)] dark:bg-[#0068d6]' : 'bg-[var(--fill-strong)]'
          }`}
        >
          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${isAdmin ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>
      <p className="text-xs leading-relaxed text-[var(--ink-2)]">
        {isSimple
          ? pick(
              '开启后，你可以直接发消息让 TA 帮你新建员工、配技能和拉项目群（每次创建前都会先请你确认）。',
              'When enabled, ask this member to create employees, assign skills, and start project groups—with your approval before every change.',
            )
          : pick(
              '开启后向该 Agent 注入平台只读查询与批量编排工具，严守单账号与审批护栏。',
              'Exposes read-only inventory and batch orchestration tools to this Agent, enforced by single-account and approval guards.',
            )}
      </p>
      {!isAdmin && existingAdmin && (
        <div className="flex items-start gap-1.5 rounded-xl bg-[var(--surface-solid)]/80 px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/8">
          <Info size={13} className="mt-0.5 shrink-0 text-[#3730a3] dark:text-[#c7d2fe]" />
          <span>
            {isSimple
              ? pick(`当前由「${existingAdmin.name}」担任平台总管，开启将自动移交权限。`, `Currently assigned to "${existingAdmin.name}" (enabling transfers the role).`)
              : pick(`当前平台秘书为「${existingAdmin.name}」，开启将自动移交权限。`, `Current secretary: "${existingAdmin.name}" (enabling transfers access).`)}
          </span>
        </div>
      )}
    </div>
  );
}
