import { ArrowUpCircle, Check, Copy, Loader2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { formatNodeVersion } from '@/lib/installPlatform';
import {
  formatVersionBadge,
  isUpgradeBusyPhase,
  type NodeUpgradeState,
  type UpgradeTarget,
} from '@/lib/nodeUpgrade';
import type { Host } from '@/types/musedesk';

export const CLI_UPGRADE_CMD = 'musedesk-node upgrade';

export type HostUpgradeViewState = 'restarting' | 'updating' | 'available' | 'up-to-date';

export function resolveHostUpgradeViewState(params: {
  upgradeState?: NodeUpgradeState;
  upgradeTarget?: UpgradeTarget | null;
  hasTriggerUpgrade: boolean;
}): HostUpgradeViewState {
  if (isUpgradeBusyPhase(params.upgradeState?.phase)) {
    return params.upgradeState?.phase === 'restarting' ? 'restarting' : 'updating';
  }
  if (params.upgradeTarget && params.hasTriggerUpgrade) return 'available';
  return 'up-to-date';
}

export interface HostDetailSummaryCardProps {
  host: Host;
  isSimple: boolean;
  agentCount: number;
  enabledSkillCount: number;
  upgradeTarget?: UpgradeTarget | null;
  upgradeState?: NodeUpgradeState;
  onTriggerUpgrade?: () => void;
  cliCopied: boolean;
  cliCopyFallback: boolean;
  cliCopyAnnouncement: string;
  onCopyCliUpgrade: () => void;
}

export function HostDetailSummaryCard({
  host,
  isSimple,
  agentCount,
  enabledSkillCount,
  upgradeTarget = null,
  upgradeState,
  onTriggerUpgrade,
  cliCopied,
  cliCopyFallback,
  cliCopyAnnouncement,
  onCopyCliUpgrade,
}: HostDetailSummaryCardProps) {
  const { pick } = useT();
  const formattedNodeVersion = formatNodeVersion(host.nodeVersion);
  const targetVerBadge = formatVersionBadge(upgradeState?.targetVersion || upgradeTarget?.targetVersion);
  const showVersionRow = Boolean(formattedNodeVersion || upgradeTarget || upgradeState);
  const viewState = resolveHostUpgradeViewState({
    upgradeState,
    upgradeTarget,
    hasTriggerUpgrade: Boolean(onTriggerUpgrade),
  });

  return (
    <div className="mt-4 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] text-sm">
      {showVersionRow && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="min-w-0">
            <div>{isSimple ? pick('本机助手与更新', 'Local Helper & Updates') : pick('节点版本与更新', 'Node Version & Updates')}</div>
            <div data-testid="host-detail-node-version" className="mt-0.5 truncate font-mono text-xs text-[var(--ink-2)]">
              {formattedNodeVersion || pick('旧版本', 'Legacy version')}
              {upgradeTarget && targetVerBadge ? ` → ${targetVerBadge}` : ''}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {viewState === 'restarting' || viewState === 'updating' ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                <Loader2 size={12} className="animate-spin" />
                <span>{viewState === 'restarting' ? pick('正在重启…', 'Restarting…') : pick('更新中…', 'Updating…')}</span>
              </span>
            ) : viewState === 'available' ? (
              <button
                type="button"
                data-testid="host-detail-upgrade-btn"
                onClick={onTriggerUpgrade}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 dark:bg-[#0068d6]"
              >
                <ArrowUpCircle size={13} />
                <span>{pick('一键升级', 'Update Now')}</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#34c759]">
                <Check size={13} strokeWidth={2.8} />
                <span>{pick('已是最新版本', 'Up to date')}</span>
              </span>
            )}
          </div>
        </div>
      )}
      {!isSimple && (
        <div data-testid="host-detail-cli-upgrade" className="min-w-0 px-4 py-3 text-left">
          <div className="font-medium text-[var(--ink)]">{pick('终端无损升级', 'Terminal In-Place Upgrade')}</div>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-2)] break-words">
            {host.status !== 'online'
              ? pick(
                  '主机当前离线，可在本机终端运行以下命令升级，保留绑定与本地记录：',
                  'Host is offline. Run this in your local terminal to upgrade without losing bindings or history:',
                )
              : pick(
                  '离线或偏好命令行时，可在本机终端运行（无需解绑，保留本地记录）：',
                  'Prefer the terminal or upgrading offline? Run locally (no unbinding, keeps local history):',
                )}
          </p>
          <div className="mt-2 flex min-w-0 items-center gap-2 rounded-xl bg-[#14161f] px-3 py-2 font-mono text-xs leading-relaxed text-zinc-100">
            <code data-testid="host-detail-cli-upgrade-code" className="min-w-0 flex-1 break-all">
              <span aria-hidden="true" className="select-none text-zinc-400">${' '}</span>
              {CLI_UPGRADE_CMD}
            </code>
            <button
              type="button"
              data-testid="host-detail-cli-upgrade-copy"
              onClick={onCopyCliUpgrade}
              className={`inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                cliCopied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {cliCopied ? <Check size={12} /> : <Copy size={12} />}
              <span>{cliCopied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
            </button>
          </div>
          <span className="sr-only" aria-live="polite">{cliCopyAnnouncement}</span>
          {cliCopyFallback && (
            <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">
              {pick(
                '当前浏览器限制自动复制，请手动选中上方命令复制。',
                'Clipboard access is unavailable here. Please select and copy the command above manually.',
              )}
            </p>
          )}
        </div>
      )}
      <div className="flex items-center justify-between px-4 py-3">
        <span>{isSimple ? pick('团队成员', 'Team Members') : pick('Agent', 'Agents')}</span>
        <span className="text-[var(--ink-2)]">
          {isSimple ? pick(`${agentCount} 位`, `${agentCount}`) : pick(`${agentCount} 个`, `${agentCount}`)}
        </span>
      </div>
      <div className="flex items-center justify-between px-4 py-3">
        <span>{isSimple ? pick('已启用专业技能', 'Enabled Skills') : pick('已启用全局技能', 'Enabled Global Skills')}</span>
        <span className="text-[var(--ink-2)]">
          {isSimple ? pick(`${enabledSkillCount} 项`, `${enabledSkillCount}`) : pick(`${enabledSkillCount} 个`, `${enabledSkillCount}`)}
        </span>
      </div>
    </div>
  );
}
