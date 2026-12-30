import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, Check, Copy, Loader2 } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { formatNodeVersion } from '@/lib/installPlatform';
import {
  formatVersionBadge,
  isUpgradeBusyPhase,
  type NodeUpgradeState,
  type UpgradeTarget,
} from '@/lib/nodeUpgrade';
import type { UIMode } from '@/lib/uiMode';
import { HostIcon } from '@/components/Avatar';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { HostDiagnosticsSection } from '@/components/HostDiagnosticsSection';
import { HostMaintenanceSection } from '@/components/HostMaintenanceSection';
import { ModalShell } from '@/components/ModalShell';
import { HostEnginesList } from '@/features/settings/modals/HostEnginesList';
import type { Host, HostDiagnosticsState, HostMaintenanceState, MaintenanceConfigPatch } from '@/types/musedesk';

const CLI_UPGRADE_CMD = 'musedesk-node upgrade';

export function HostDetailModal({
  open,
  onClose,
  host,
  agentCount,
  enabledSkillCount,
  uiMode = 'geek',
  upgradeTarget = null,
  upgradeState,
  diagnosticsState,
  maintenanceState,
  focusMaintenance = false,
  onTriggerUpgrade,
  onRequestDiagnostics,
  onRequestMaintenanceStatus,
  onRunMaintenanceDryRun,
  onRunMaintenanceClean,
  onUpdateMaintenanceConfig,
  onAddHost,
  onOpenEngines,
  onRemoveHost,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  agentCount: number;
  enabledSkillCount: number;
  uiMode?: UIMode;
  upgradeTarget?: UpgradeTarget | null;
  upgradeState?: NodeUpgradeState;
  diagnosticsState?: HostDiagnosticsState;
  maintenanceState?: HostMaintenanceState;
  focusMaintenance?: boolean;
  onTriggerUpgrade?: () => void;
  onRequestDiagnostics?: () => void;
  onRequestMaintenanceStatus?: () => void;
  onRunMaintenanceDryRun?: (includeDevCaches?: boolean) => void;
  onRunMaintenanceClean?: () => void;
  onUpdateMaintenanceConfig?: (patch: MaintenanceConfigPatch) => void;
  onAddHost: () => void;
  onOpenEngines?: () => void;
  onRemoveHost: (hostId: string) => Promise<boolean>;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const [armed, setArmed] = useState(false);
  const [cliCopied, setCliCopied] = useState(false);
  const [cliCopyFallback, setCliCopyFallback] = useState(false);
  const [cliCopyAnnouncement, setCliCopyAnnouncement] = useState('');
  const cliCopyTimerRef = useRef<number | null>(null);

  const resetCliCopy = useCallback(() => {
    if (cliCopyTimerRef.current !== null) {
      window.clearTimeout(cliCopyTimerRef.current);
      cliCopyTimerRef.current = null;
    }
    setCliCopied(false);
    setCliCopyFallback(false);
    setCliCopyAnnouncement('');
  }, []);

  useEffect(() => {
    if (!open) {
      setArmed(false);
      resetCliCopy();
    }
  }, [open, resetCliCopy]);

  useEffect(() => {
    resetCliCopy();
  }, [host?.id, resetCliCopy]);

  useEffect(() => {
    return () => {
      if (cliCopyTimerRef.current !== null) {
        window.clearTimeout(cliCopyTimerRef.current);
        cliCopyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyCliUpgrade = async () => {
    const ok = await copyTextWithFallback(CLI_UPGRADE_CMD);
    if (cliCopyTimerRef.current !== null) {
      window.clearTimeout(cliCopyTimerRef.current);
      cliCopyTimerRef.current = null;
    }
    if (ok) {
      setCliCopied(true);
      setCliCopyFallback(false);
      setCliCopyAnnouncement(pick('已复制升级命令', 'Upgrade command copied'));
      cliCopyTimerRef.current = window.setTimeout(() => {
        setCliCopied(false);
        cliCopyTimerRef.current = null;
      }, 1600);
    } else {
      setCliCopied(false);
      setCliCopyFallback(true);
      setCliCopyAnnouncement('');
    }
  };

  if (!host) return null;
  const formattedNodeVersion = formatNodeVersion(host.nodeVersion);
  const targetVerBadge = formatVersionBadge(upgradeState?.targetVersion || upgradeTarget?.targetVersion);
  const upgrading = isUpgradeBusyPhase(upgradeState?.phase);
  const showVersionRow = Boolean(formattedNodeVersion || upgradeTarget || upgradeState);

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div data-testid="host-detail-modal">
        <div className="flex flex-col items-center text-center">
          <HostIcon kind={host.kind} size={62} />
          <h2 className="mt-3 text-[21px] font-bold">{host.name}</h2>
          <p className="mt-1 text-sm text-[var(--ink-2)]">
            {isSimple
              ? `${host.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}`
              : `${host.os} ${host.arch} · ${host.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}`}
          </p>
        </div>

        {!isSimple && <HostEnginesList host={host} onClose={onClose} onOpenEngines={onOpenEngines} />}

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
                {upgrading ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                    <Loader2 size={12} className="animate-spin" />
                    <span>{upgradeState?.phase === 'restarting' ? pick('正在重启…', 'Restarting…') : pick('更新中…', 'Updating…')}</span>
                  </span>
                ) : upgradeTarget && onTriggerUpgrade ? (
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
                  <span aria-hidden="true" className="select-none text-zinc-400">
                    ${' '}
                  </span>
                  {CLI_UPGRADE_CMD}
                </code>
                <button
                  type="button"
                  data-testid="host-detail-cli-upgrade-copy"
                  onClick={handleCopyCliUpgrade}
                  className={`inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    cliCopied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {cliCopied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{cliCopied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
                </button>
              </div>
              <span className="sr-only" aria-live="polite">
                {cliCopyAnnouncement}
              </span>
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

        <HostDiagnosticsSection
          open={open}
          host={host}
          diagnosticsState={diagnosticsState}
          onRequestDiagnostics={onRequestDiagnostics}
        />

        <HostMaintenanceSection
          open={open}
          host={host}
          maintenanceState={maintenanceState}
          focusMaintenance={focusMaintenance}
          onRequestStatus={onRequestMaintenanceStatus}
          onRunDryRun={onRunMaintenanceDryRun}
          onRunClean={onRunMaintenanceClean}
          onUpdateConfig={onUpdateMaintenanceConfig}
        />

        <button
          type="button"
          onClick={() => setArmed(true)}
          className="mt-4 w-full rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
        >
          <div className="text-sm font-semibold text-red-500">
            {isSimple ? pick('解绑这台电脑', 'Unlink This Computer') : pick('解绑这台主机', 'Unlink This Host')}
          </div>
          <div className="text-xs text-[var(--ink-2)]">
            {isSimple
              ? pick('断开远程连接，你的本机文件不受影响', 'Disconnects the remote link without affecting your local files')
              : pick('断开远程通道，你的本机代码和 AI 登录状态不受影响', 'Disconnects the remote tunnel without affecting local code or AI logins')}
          </div>
        </button>

        <ConfirmDialog
          open={armed}
          tone="danger"
          title={pick(`确认解绑「${host.name}」？`, `Unlink "${host.name}"?`)}
          description={
            isSimple
              ? pick(
                  '将断开远程连接并从列表移除这台电脑，你的本地文件不受影响。如只需更新版本，请取消并使用一键升级。',
                  'This disconnects and removes this computer from your list. Local files stay untouched. If you only want to update, cancel and use Update Now instead.',
                )
              : pick(
                  '将断开远程通道并从列表移除该主机，你电脑上的代码、本地会话和 AI 登录状态均不受影响。如只需升级节点，请取消并运行 musedesk-node upgrade 或使用一键升级。',
                  'This disconnects the remote tunnel and removes the host from your list. Local code, sessions, and AI logins remain untouched. If you only want to upgrade, cancel and run musedesk-node upgrade or use Update Now.',
                )
          }
          confirmLabel={pick('确认解绑', 'Unlink')}
          onCancel={() => setArmed(false)}
          onConfirm={async () => {
            const ok = await onRemoveHost(host.id);
            setArmed(false);
            if (ok) onClose();
          }}
        />

        <div className="mt-6 flex gap-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onAddHost();
            }}
            className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold"
          >
            {isSimple ? pick('接入新电脑', 'Connect Computer') : pick('接入新主机', 'Add New Host')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-10.5 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white dark:bg-[#0068d6]"
          >
            {pick('完成', 'Done')}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
