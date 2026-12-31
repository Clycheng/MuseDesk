import { AlertCircle, ArrowUpCircle, Check, CheckCircle2, Copy, Loader2, X } from 'lucide-react';
import type { NodeUpgradeState } from '@/lib/nodeUpgrade';

export type UpgradeBannerVisualState = 'available' | 'downloading' | 'restarting' | 'completed' | 'busy' | 'error';

export function resolveUpgradeBannerVisualState(params: {
  phase: NodeUpgradeState['phase'];
  hasTarget: boolean;
  dismissed: boolean;
}): UpgradeBannerVisualState | null {
  const { phase, hasTarget, dismissed } = params;
  if (phase === 'checking' || phase === 'downloading' || phase === 'verifying') return 'downloading';
  if (phase === 'restarting') return 'restarting';
  if (phase === 'completed') return 'completed';
  if (phase === 'busy') return 'busy';
  if (phase === 'error') return 'error';
  if (hasTarget && !dismissed) return 'available';
  return null;
}

export interface NodeUpgradeBannerMessageProps {
  visualState: UpgradeBannerVisualState;
  isSimple: boolean;
  currentVer: string;
  targetVer: string;
  pct?: number;
  activeTurns: number;
  isUnsupported: boolean;
  isCloudSandbox: boolean;
  pick: (zh: string, en: string) => string;
}

export function NodeUpgradeBannerMessage({
  visualState, isSimple, currentVer, targetVer, pct, activeTurns, isUnsupported, isCloudSandbox, pick,
}: NodeUpgradeBannerMessageProps) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {visualState === 'available' && <ArrowUpCircle size={15} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />}
      {(visualState === 'downloading' || visualState === 'restarting') && (
        <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent)] motion-reduce:animate-none dark:text-[#60a5fa]" />
      )}
      {visualState === 'completed' && <CheckCircle2 size={15} className="shrink-0" />}
      {(visualState === 'busy' || visualState === 'error') && <AlertCircle size={15} className="shrink-0" />}

      <span className="min-w-0 leading-snug font-medium">
        {visualState === 'available' &&
          (isSimple
            ? pick('本机助手有新版本，点击即可自动更新，不丢对话', 'A new version of Local Helper is ready. Update automatically without losing chats.')
            : currentVer
              ? pick(`musedesk-node 有新版本 ${currentVer} → ${targetVer}`, `musedesk-node update available: ${currentVer} → ${targetVer}`)
              : pick(`musedesk-node 可更新至 ${targetVer}`, `musedesk-node update available: ${targetVer}`))}

        {visualState === 'downloading' &&
          (isSimple
            ? pick(`正在下载并校验本机助手更新…${targetVer ? ` (${targetVer}${pct !== undefined && pct > 0 ? ` · ${pct}%` : ''})` : ''}`, `Downloading and verifying update…${targetVer ? ` (${targetVer}${pct !== undefined && pct > 0 ? ` · ${pct}%` : ''})` : ''}`)
            : pick(`正在下载并校验 ${targetVer || '新版本'}…${pct !== undefined && pct > 0 ? ` (${pct}%)` : ''}`, `Downloading & verifying ${targetVer || 'update'}…${pct !== undefined && pct > 0 ? ` (${pct}%)` : ''}`))}

        {visualState === 'restarting' &&
          pick('正在平滑重启本机助手，当前对话和草稿不会丢失…', 'Restarting Local Helper smoothly — chats and drafts are preserved…')}

        {visualState === 'completed' && pick(`本机助手已更新至 ${targetVer}`, `Local Helper updated to ${targetVer}`)}

        {visualState === 'busy' &&
          (isSimple
            ? pick(`当前有 ${activeTurns} 位成员正在处理任务或创生中，请等完成或停止后再升级。`, `${activeTurns} member(s) are currently working or being created. Wait or stop them before updating.`)
            : pick(`当前有 ${activeTurns} 个活跃任务或创生流程运行中，请等待完成或中止后再升级。`, `${activeTurns} active turn(s) or genesis run(s) in progress. Wait or stop them before updating.`))}

        {visualState === 'error' &&
          (isUnsupported
            ? pick(`当前本机助手版本较旧${currentVer && targetVer ? `（${currentVer} → ${targetVer}）` : ''}，请使用更新命令升级。`, `This Local Helper is too old for one-click updates${currentVer && targetVer ? ` (${currentVer} → ${targetVer})` : ''}. Use the update command instead.`)
            : isCloudSandbox
              ? pick('当前节点运行在云端托管沙箱，暂不支持在线自升级；如需手动更新请复制终端命令。', 'This host runs in a managed cloud sandbox; copy the CLI command if upgrading locally.')
              : pick(`自动更新未完成${currentVer && targetVer ? `（${currentVer} → ${targetVer}）` : ''}，已保留原版本继续运行。`, `Automatic update did not finish${currentVer && targetVer ? ` (${currentVer} → ${targetVer})` : ''}; your previous version is still running.`))}
      </span>
    </div>
  );
}

export interface NodeUpgradeBannerActionsProps {
  visualState: UpgradeBannerVisualState;
  showAvailableCopyCli: boolean;
  copiedCli: boolean;
  cliCmd: string;
  onCopyCli: () => void;
  onTriggerUpgrade: () => void;
  onDismiss: () => void;
  onOpenManualUpdate: () => void;
  onClearState: () => void;
  pick: (zh: string, en: string) => string;
}

export function NodeUpgradeBannerActions({
  visualState, showAvailableCopyCli, copiedCli, cliCmd, onCopyCli,
  onTriggerUpgrade, onDismiss, onOpenManualUpdate, onClearState, pick,
}: NodeUpgradeBannerActionsProps) {
  const renderCopyBtn = () => (
    <button
      type="button"
      data-testid="node-upgrade-copy-cli"
      onClick={onCopyCli}
      title={cliCmd}
      className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/10 transition hover:bg-[var(--fill)] dark:ring-white/15"
    >
      {copiedCli ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={12} />}
      <span>{copiedCli ? pick('已复制命令', 'Copied') : pick('复制更新命令', 'Copy CLI')}</span>
    </button>
  );

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {visualState === 'available' && (
        <>
          {showAvailableCopyCli && renderCopyBtn()}
          <button type="button" data-testid="node-upgrade-trigger" onClick={onTriggerUpgrade} className="inline-flex h-7 items-center rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white transition hover:brightness-110 focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
            {pick('一键升级', 'Update Now')}
          </button>
          <button type="button" data-testid="node-upgrade-dismiss" onClick={onDismiss} aria-label={pick('稍后再说', 'Dismiss update notice')} className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] transition hover:bg-black/8 hover:text-[var(--ink)] dark:hover:bg-white/12">
            <X size={13.5} />
          </button>
        </>
      )}

      {visualState === 'busy' && (
        <>
          <button type="button" data-testid="node-upgrade-trigger" onClick={onTriggerUpgrade} className="inline-flex h-7 items-center rounded-full bg-amber-600 px-3 text-xs font-semibold text-white transition hover:brightness-110 dark:bg-amber-500 dark:text-black">
            {pick('重试', 'Retry')}
          </button>
          <button type="button" data-testid="node-upgrade-dismiss" onClick={onClearState} aria-label={pick('关闭提示', 'Dismiss')} className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/10 dark:hover:bg-white/12">
            <X size={13.5} />
          </button>
        </>
      )}

      {visualState === 'error' && (
        <>
          {renderCopyBtn()}
          <button type="button" onClick={onOpenManualUpdate} className="inline-flex h-7 items-center rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/10 transition hover:bg-[var(--fill)] dark:ring-white/15">
            {pick('查看手动更新', 'Manual Update')}
          </button>
          <button type="button" data-testid="node-upgrade-trigger" onClick={onTriggerUpgrade} className="inline-flex h-7 items-center rounded-full bg-amber-600 px-2.5 text-xs font-semibold text-white transition hover:brightness-110 dark:bg-amber-500 dark:text-black">
            {pick('重试', 'Retry')}
          </button>
          <button type="button" data-testid="node-upgrade-dismiss" onClick={onClearState} aria-label={pick('关闭提示', 'Dismiss')} className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/10 dark:hover:bg-white/12">
            <X size={13.5} />
          </button>
        </>
      )}

      {visualState === 'completed' && (
        <button type="button" data-testid="node-upgrade-dismiss" onClick={onClearState} aria-label={pick('关闭提示', 'Dismiss')} className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/10 dark:hover:bg-white/12">
          <X size={13.5} />
        </button>
      )}
    </div>
  );
}
