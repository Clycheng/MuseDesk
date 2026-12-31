import { useCallback, useEffect, useRef, useState } from 'react';
import {
  NodeUpgradeBannerActions,
  NodeUpgradeBannerMessage,
  resolveUpgradeBannerVisualState,
} from '@/components/NodeUpgradeBannerContent';
import { isNonOwnerHost } from '@/features/team/teamApi';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { formatVersionBadge, type NodeUpgradeState, type UpgradeTarget } from '@/lib/nodeUpgrade';
import type { UIMode } from '@/lib/uiMode';
import type { Host } from '@/types/musedesk';

export const NODE_UPGRADE_CLI_CMD = 'musedesk-node upgrade';

export interface NodeUpgradeBannerProps {
  host?: Host | null;
  uiMode?: UIMode;
  target: UpgradeTarget | null;
  upgradeState?: NodeUpgradeState;
  dismissed?: boolean;
  onTriggerUpgrade: () => void;
  onDismiss: () => void;
  onOpenManualUpdate: () => void;
  onClearState: () => void;
}

export function NodeUpgradeBanner({
  host,
  uiMode = 'geek',
  target,
  upgradeState,
  dismissed = false,
  onTriggerUpgrade,
  onDismiss,
  onOpenManualUpdate,
  onClearState,
}: NodeUpgradeBannerProps) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const phase = upgradeState?.phase ?? 'idle';
  const [copiedCli, setCopiedCli] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearCopyTimer(), [clearCopyTimer]);

  useEffect(() => {
    if (phase !== 'completed') return;
    const timer = window.setTimeout(() => onClearState(), 3000);
    return () => window.clearTimeout(timer);
  }, [phase, onClearState]);

  if (host && isNonOwnerHost(host)) return null;

  const visualState = resolveUpgradeBannerVisualState({
    phase,
    hasTarget: Boolean(target),
    dismissed,
  });

  if (!visualState) return null;

  const targetVer = formatVersionBadge(upgradeState?.targetVersion || target?.targetVersion);
  const currentVer = formatVersionBadge(upgradeState?.currentVersion || target?.currentVersion);
  const pct = typeof upgradeState?.percent === 'number' ? Math.max(0, Math.min(100, Math.round(upgradeState.percent))) : undefined;
  const activeTurns = upgradeState?.activeTurns && upgradeState.activeTurns > 0 ? upgradeState.activeTurns : 1;
  const isUnsupported = upgradeState?.code === 'unsupported';
  const isCloudSandbox = upgradeState?.code === 'cloud_sandbox_disabled';
  const showAvailableCopyCli = !isSimple || !currentVer;

  const handleCopyCli = async () => {
    const ok = await copyTextWithFallback(NODE_UPGRADE_CLI_CMD);
    clearCopyTimer();
    if (!ok) { setCopiedCli(false); setCopyFallback(true); return; }
    setCopiedCli(true);
    setCopyFallback(false);
    copyTimerRef.current = window.setTimeout(() => { setCopiedCli(false); copyTimerRef.current = null; }, 1600);
  };

  const toneClass =
    visualState === 'completed'
      ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
      : visualState === 'busy' || visualState === 'error'
        ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
        : 'bg-[var(--accent-soft)]/55 text-[var(--ink)]';

  return (
    <div
      data-testid="node-upgrade-banner"
      data-upgrade-state={visualState}
      className={`relative shrink-0 border-b border-[var(--sep)] px-3 py-2 sm:px-5 ${toneClass}`}
    >
      <div className="mx-auto flex w-full max-w-[960px] flex-wrap items-center justify-between gap-2 text-xs">
        {NodeUpgradeBannerMessage({
          visualState, isSimple, currentVer, targetVer, pct, activeTurns, isUnsupported, isCloudSandbox, pick,
        })}
        {NodeUpgradeBannerActions({
          visualState,
          showAvailableCopyCli,
          copiedCli,
          cliCmd: NODE_UPGRADE_CLI_CMD,
          onCopyCli: handleCopyCli,
          onTriggerUpgrade,
          onDismiss,
          onOpenManualUpdate,
          onClearState,
          pick,
        })}
      </div>

      {copyFallback && (visualState === 'available' || visualState === 'error') && (
        <div data-testid="node-upgrade-copy-fallback" className="mx-auto mt-1 w-full max-w-[960px] text-[11px] text-amber-800 dark:text-amber-300">
          {pick(`浏览器限制自动复制，请手动执行：${NODE_UPGRADE_CLI_CMD}`, `Clipboard unavailable. Run manually: ${NODE_UPGRADE_CLI_CMD}`)}
        </div>
      )}

      {(visualState === 'downloading' || visualState === 'restarting') && (
        <div className="pointer-events-none absolute right-0 bottom-0 left-0 h-[2.5px] overflow-hidden bg-[var(--accent)]/15">
          {visualState === 'downloading' && pct !== undefined && pct > 0 ? (
            <div className="h-full bg-[var(--accent)] transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${pct}%` }} />
          ) : (
            <div className="h-full w-1/3 animate-pulse bg-[var(--accent)] motion-reduce:animate-none" style={{ width: visualState === 'restarting' ? '96%' : '45%' }} />
          )}
        </div>
      )}
    </div>
  );
}
