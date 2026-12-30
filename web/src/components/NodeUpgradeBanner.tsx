import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowUpCircle, Check, CheckCircle2, Copy, Loader2, X } from 'lucide-react';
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
    if (copyTimerRef.current !== null) { window.clearTimeout(copyTimerRef.current); copyTimerRef.current = null; }
  }, []);

  useEffect(() => () => clearCopyTimer(), [clearCopyTimer]);

  useEffect(() => {
    if (phase !== 'completed') return;
    const timer = window.setTimeout(() => onClearState(), 3000);
    return () => window.clearTimeout(timer);
  }, [phase, onClearState]);

  if (host && isNonOwnerHost(host)) return null;

  let visualState: 'available' | 'downloading' | 'restarting' | 'completed' | 'busy' | 'error' | null = null;
  if (phase === 'checking' || phase === 'downloading' || phase === 'verifying') visualState = 'downloading';
  else if (phase === 'restarting') visualState = 'restarting';
  else if (phase === 'completed') visualState = 'completed';
  else if (phase === 'busy') visualState = 'busy';
  else if (phase === 'error') visualState = 'error';
  else if (target && !dismissed) visualState = 'available';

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

  const renderCopyCliBtn = () => (
    <button
      type="button"
      data-testid="node-upgrade-copy-cli"
      onClick={handleCopyCli}
      title={NODE_UPGRADE_CLI_CMD}
      className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/10 transition hover:bg-[var(--fill)] dark:ring-white/15"
    >
      {copiedCli ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={12} />}
      <span>{copiedCli ? pick('已复制命令', 'Copied') : pick('复制更新命令', 'Copy CLI')}</span>
    </button>
  );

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
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {visualState === 'available' && (
            <ArrowUpCircle size={15} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
          )}
          {(visualState === 'downloading' || visualState === 'restarting') && (
            <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent)] motion-reduce:animate-none dark:text-[#60a5fa]" />
          )}
          {visualState === 'completed' && <CheckCircle2 size={15} className="shrink-0" />}
          {(visualState === 'busy' || visualState === 'error') && <AlertCircle size={15} className="shrink-0" />}

          <span className="min-w-0 leading-snug font-medium">
            {visualState === 'available' &&
              (isSimple
                ? pick(
                    '本机助手有新版本，点击即可自动更新，不丢对话',
                    'A new version of Local Helper is ready. Update automatically without losing chats.',
                  )
                : currentVer
                  ? pick(
                      `musedesk-node 有新版本 ${currentVer} → ${targetVer}`,
                      `musedesk-node update available: ${currentVer} → ${targetVer}`,
                    )
                  : pick(
                      `musedesk-node 可更新至 ${targetVer}`,
                      `musedesk-node update available: ${targetVer}`,
                    ))}

            {visualState === 'downloading' &&
              (isSimple
                ? pick(
                    `正在下载并校验本机助手更新…${targetVer ? ` (${targetVer}${pct !== undefined && pct > 0 ? ` · ${pct}%` : ''})` : ''}`,
                    `Downloading and verifying update…${targetVer ? ` (${targetVer}${pct !== undefined && pct > 0 ? ` · ${pct}%` : ''})` : ''}`,
                  )
                : pick(
                    `正在下载并校验 ${targetVer || '新版本'}…${pct !== undefined && pct > 0 ? ` (${pct}%)` : ''}`,
                    `Downloading & verifying ${targetVer || 'update'}…${pct !== undefined && pct > 0 ? ` (${pct}%)` : ''}`,
                  ))}

            {visualState === 'restarting' &&
              pick(
                '正在平滑重启本机助手，当前对话和草稿不会丢失…',
                'Restarting Local Helper smoothly — chats and drafts are preserved…',
              )}

            {visualState === 'completed' &&
              pick(
                `本机助手已更新至 ${targetVer}`,
                `Local Helper updated to ${targetVer}`,
              )}

            {visualState === 'busy' &&
              (isSimple
                ? pick(
                    `当前有 ${activeTurns} 位成员正在处理任务或创生中，请等完成或停止后再升级。`,
                    `${activeTurns} member(s) are currently working or being created. Wait or stop them before updating.`,
                  )
                : pick(
                    `当前有 ${activeTurns} 个活跃任务或创生流程运行中，请等待完成或中止后再升级。`,
                    `${activeTurns} active turn(s) or genesis run(s) in progress. Wait or stop them before updating.`,
                  ))}

            {visualState === 'error' &&
              (isUnsupported
                ? pick(
                    `当前本机助手版本较旧${currentVer && targetVer ? `（${currentVer} → ${targetVer}）` : ''}，请使用更新命令升级。`,
                    `This Local Helper is too old for one-click updates${currentVer && targetVer ? ` (${currentVer} → ${targetVer})` : ''}. Use the update command instead.`,
                  )
                : isCloudSandbox
                  ? pick(
                      '当前节点运行在云端托管沙箱，暂不支持在线自升级；如需手动更新请复制终端命令。',
                      'This host runs in a managed cloud sandbox; copy the CLI command if upgrading locally.',
                    )
                  : pick(
                      `自动更新未完成${currentVer && targetVer ? `（${currentVer} → ${targetVer}）` : ''}，已保留原版本继续运行。`,
                      `Automatic update did not finish${currentVer && targetVer ? ` (${currentVer} → ${targetVer})` : ''}; your previous version is still running.`,
                    ))}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {visualState === 'available' && (
            <>
              {showAvailableCopyCli && renderCopyCliBtn()}
              <button
                type="button"
                data-testid="node-upgrade-trigger"
                onClick={onTriggerUpgrade}
                className="inline-flex h-7 items-center rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white transition hover:brightness-110 focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                {pick('一键升级', 'Update Now')}
              </button>
              <button
                type="button"
                data-testid="node-upgrade-dismiss"
                onClick={onDismiss}
                aria-label={pick('稍后再说', 'Dismiss update notice')}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] transition hover:bg-black/8 hover:text-[var(--ink)] dark:hover:bg-white/12"
              >
                <X size={13.5} />
              </button>
            </>
          )}

          {visualState === 'busy' && (
            <>
              <button
                type="button"
                data-testid="node-upgrade-trigger"
                onClick={onTriggerUpgrade}
                className="inline-flex h-7 items-center rounded-full bg-amber-600 px-3 text-xs font-semibold text-white transition hover:brightness-110 dark:bg-amber-500 dark:text-black"
              >
                {pick('重试', 'Retry')}
              </button>
              <button
                type="button"
                data-testid="node-upgrade-dismiss"
                onClick={onClearState}
                aria-label={pick('关闭提示', 'Dismiss')}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/10 dark:hover:bg-white/12"
              >
                <X size={13.5} />
              </button>
            </>
          )}

          {visualState === 'error' && (
            <>
              {renderCopyCliBtn()}
              <button
                type="button"
                onClick={onOpenManualUpdate}
                className="inline-flex h-7 items-center rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/10 transition hover:bg-[var(--fill)] dark:ring-white/15"
              >
                {pick('查看手动更新', 'Manual Update')}
              </button>
              <button
                type="button"
                data-testid="node-upgrade-trigger"
                onClick={onTriggerUpgrade}
                className="inline-flex h-7 items-center rounded-full bg-amber-600 px-2.5 text-xs font-semibold text-white transition hover:brightness-110 dark:bg-amber-500 dark:text-black"
              >
                {pick('重试', 'Retry')}
              </button>
              <button
                type="button"
                data-testid="node-upgrade-dismiss"
                onClick={onClearState}
                aria-label={pick('关闭提示', 'Dismiss')}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/10 dark:hover:bg-white/12"
              >
                <X size={13.5} />
              </button>
            </>
          )}

          {visualState === 'completed' && (
            <button
              type="button"
              data-testid="node-upgrade-dismiss"
              onClick={onClearState}
              aria-label={pick('关闭提示', 'Dismiss')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/10 dark:hover:bg-white/12"
            >
              <X size={13.5} />
            </button>
          )}
        </div>
      </div>

      {copyFallback && (visualState === 'available' || visualState === 'error') && (
        <div data-testid="node-upgrade-copy-fallback" className="mx-auto mt-1 w-full max-w-[960px] text-[11px] text-amber-800 dark:text-amber-300">
          {pick(`浏览器限制自动复制，请手动执行：${NODE_UPGRADE_CLI_CMD}`, `Clipboard unavailable. Run manually: ${NODE_UPGRADE_CLI_CMD}`)}
        </div>
      )}

      {/* Thin progress line for downloading/restarting */}
      {(visualState === 'downloading' || visualState === 'restarting') && (
        <div className="pointer-events-none absolute right-0 bottom-0 left-0 h-[2.5px] overflow-hidden bg-[var(--accent)]/15">
          {visualState === 'downloading' && pct !== undefined && pct > 0 ? (
            <div
              className="h-full bg-[var(--accent)] transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${pct}%` }}
            />
          ) : (
            <div className="h-full w-1/3 animate-pulse bg-[var(--accent)] motion-reduce:animate-none" style={{ width: visualState === 'restarting' ? '96%' : '45%' }} />
          )}
        </div>
      )}
    </div>
  );
}
