import { useCallback, useEffect, useRef, useState } from 'react';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import type { NodeUpgradeState, UpgradeTarget } from '@/lib/nodeUpgrade';
import type { UIMode } from '@/lib/uiMode';
import { HostIcon } from '@/components/Avatar';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { HostDiagnosticsSection } from '@/components/HostDiagnosticsSection';
import { HostMaintenanceSection } from '@/components/HostMaintenanceSection';
import { ModalShell } from '@/components/ModalShell';
import { CLI_UPGRADE_CMD, HostDetailSummaryCard } from '@/features/settings/modals/HostDetailSummaryCard';
import { HostEnginesList } from '@/features/settings/modals/HostEnginesList';
import type { Host, HostDiagnosticsState, HostMaintenanceState, MaintenanceConfigPatch } from '@/types/musedesk';

export function HostDetailModal({
  open, onClose, host, agentCount, enabledSkillCount, uiMode = 'geek', upgradeTarget = null,
  upgradeState, diagnosticsState, maintenanceState, focusMaintenance = false, onTriggerUpgrade,
  onRequestDiagnostics, onRequestMaintenanceStatus, onRunMaintenanceDryRun, onRunMaintenanceClean,
  onUpdateMaintenanceConfig, onAddHost, onOpenEngines, onRemoveHost,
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

  const clearCliTimer = useCallback(() => {
    if (cliCopyTimerRef.current !== null) {
      window.clearTimeout(cliCopyTimerRef.current);
      cliCopyTimerRef.current = null;
    }
  }, []);

  const resetCliCopy = useCallback(() => {
    clearCliTimer();
    setCliCopied(false);
    setCliCopyFallback(false);
    setCliCopyAnnouncement('');
  }, [clearCliTimer]);

  useEffect(() => {
    if (!open) { setArmed(false); resetCliCopy(); }
  }, [open, resetCliCopy]);

  useEffect(() => { resetCliCopy(); }, [host?.id, resetCliCopy]);
  useEffect(() => () => clearCliTimer(), [clearCliTimer]);

  const handleCopyCliUpgrade = async () => {
    const ok = await copyTextWithFallback(CLI_UPGRADE_CMD);
    clearCliTimer();
    if (ok) {
      setCliCopied(true);
      setCliCopyFallback(false);
      setCliCopyAnnouncement(pick('已复制升级命令', 'Upgrade command copied'));
      cliCopyTimerRef.current = window.setTimeout(() => { setCliCopied(false); cliCopyTimerRef.current = null; }, 1600);
    } else {
      setCliCopied(false);
      setCliCopyFallback(true);
      setCliCopyAnnouncement('');
    }
  };

  if (!host) return null;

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

        <HostDetailSummaryCard
          host={host} isSimple={isSimple} agentCount={agentCount} enabledSkillCount={enabledSkillCount}
          upgradeTarget={upgradeTarget} upgradeState={upgradeState} onTriggerUpgrade={onTriggerUpgrade}
          cliCopied={cliCopied} cliCopyFallback={cliCopyFallback} cliCopyAnnouncement={cliCopyAnnouncement}
          onCopyCliUpgrade={() => void handleCopyCliUpgrade()}
        />

        <HostDiagnosticsSection open={open} host={host} diagnosticsState={diagnosticsState} onRequestDiagnostics={onRequestDiagnostics} />

        <HostMaintenanceSection
          open={open} host={host} maintenanceState={maintenanceState} focusMaintenance={focusMaintenance}
          onRequestStatus={onRequestMaintenanceStatus} onRunDryRun={onRunMaintenanceDryRun}
          onRunClean={onRunMaintenanceClean} onUpdateConfig={onUpdateMaintenanceConfig}
        />

        <button type="button" onClick={() => setArmed(true)} className="mt-4 w-full rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10">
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
              ? pick('将断开远程连接并从列表移除这台电脑，你的本地文件不受影响。如只需更新版本，请取消并使用一键升级。', 'This disconnects and removes this computer from your list. Local files stay untouched. If you only want to update, cancel and use Update Now instead.')
              : pick('将断开远程通道并从列表移除该主机，你电脑上的代码、本地会话和 AI 登录状态均不受影响。如只需升级节点，请取消并运行 musedesk-node upgrade 或使用一键升级。', 'This disconnects the remote tunnel and removes the host from your list. Local code, sessions, and AI logins remain untouched. If you only want to upgrade, cancel and run musedesk-node upgrade or use Update Now.')
          }
          confirmLabel={pick('确认解绑', 'Unlink')}
          onCancel={() => setArmed(false)}
          onConfirm={async () => { const ok = await onRemoveHost(host.id); setArmed(false); if (ok) onClose(); }}
        />

        <div className="mt-6 flex gap-2.5">
          <button type="button" onClick={() => { onClose(); onAddHost(); }} className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold">
            {isSimple ? pick('接入新电脑', 'Connect Computer') : pick('接入新主机', 'Add New Host')}
          </button>
          <button type="button" onClick={onClose} className="h-10.5 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white dark:bg-[#0068d6]">
            {pick('完成', 'Done')}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
