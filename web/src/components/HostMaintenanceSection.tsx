import { useCallback, useEffect, useRef, useState } from 'react';
import { HardDrive, Loader2, RefreshCw, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { isNonOwnerHost } from '@/features/team/teamApi';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import type { Host, HostMaintenanceState, MaintenanceConfigPatch } from '@/types/musedesk';
import {
  dismissLowDiskAlert,
  formatLastRunTime,
  isLowDiskAlertDismissed,
  renderDryRunResult,
  renderLowDiskAlert,
  renderMaintenanceCliPanel,
  renderMaintenanceMetrics,
  renderMaintenanceStatusFooter,
} from './HostMaintenanceViews';

export { dismissLowDiskAlert, formatLastRunTime, formatStorageBytes, isLowDiskAlertDismissed } from './HostMaintenanceViews';

export function HostMaintenanceSection({
  open, host, maintenanceState, focusMaintenance = false,
  onRequestStatus, onRunDryRun, onRunClean, onUpdateConfig,
}: {
  open: boolean;
  host: Host;
  maintenanceState?: HostMaintenanceState;
  focusMaintenance?: boolean;
  onRequestStatus?: () => void;
  onRunDryRun?: (includeDevCaches?: boolean) => void;
  onRunClean?: () => void;
  onUpdateConfig?: (patch: MaintenanceConfigPatch) => void;
}) {
  const { pick } = useT();
  const isNonOwner = isNonOwnerHost(host);
  const isOnline = host.status === 'online';
  const [copiedCmd, setCopiedCmd] = useState('');
  const [copyFallback, setCopyFallback] = useState(false);
  const [cliExpanded, setCliExpanded] = useState(false);
  const [highlighted, setHighlighted] = useState(false);
  const [dismissedLowDisk, setDismissedLowDisk] = useState(() => isLowDiskAlertDismissed(host.id));
  const timerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const requestedHostRef = useRef('');
  const focusedOpenRef = useRef(false);

  const clearCopyTimer = useCallback(() => {
    if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null; }
  }, []);
  const clearHighlightTimer = useCallback(() => {
    if (highlightTimerRef.current !== null) { window.clearTimeout(highlightTimerRef.current); highlightTimerRef.current = null; }
  }, []);

  useEffect(() => {
    setDismissedLowDisk(isLowDiskAlertDismissed(host.id));
    requestedHostRef.current = '';
    focusedOpenRef.current = false;
  }, [host.id]);

  useEffect(() => {
    if (!open) {
      requestedHostRef.current = '';
      focusedOpenRef.current = false;
      clearCopyTimer();
      clearHighlightTimer();
      setCopiedCmd(''); setCopyFallback(false); setCliExpanded(false); setHighlighted(false);
      return;
    }
    if (isNonOwner) return;
    if (focusMaintenance && !focusedOpenRef.current) {
      focusedOpenRef.current = true;
      sectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      setHighlighted(true);
      clearHighlightTimer();
      highlightTimerRef.current = window.setTimeout(() => { setHighlighted(false); highlightTimerRef.current = null; }, 1800);
    }
    if (!isOnline) return;
    if (requestedHostRef.current !== host.id) {
      requestedHostRef.current = host.id;
      onRequestStatus?.();
    }
  }, [open, isOnline, isNonOwner, focusMaintenance, host.id, onRequestStatus, clearCopyTimer, clearHighlightTimer]);

  useEffect(() => () => { clearCopyTimer(); clearHighlightTimer(); }, [clearCopyTimer, clearHighlightTimer]);
  if (isNonOwner) return null;

  const status = maintenanceState?.status ?? 'idle';
  const report = maintenanceState?.report;
  const dryRunReport = maintenanceState?.dryRunReport;
  const isLoading = status === 'loading';
  const isDryRunning = status === 'dry_running';
  const isCleaning = status === 'cleaning';
  const isBusy = isLoading || isDryRunning || isCleaning || status === 'updating';
  const autoEnabled = report?.config?.autoEnabled ?? true;
  const showLowDiskBanner = Boolean(report?.disk?.lowDiskAlert && !dismissedLowDisk);
  const freedBytes = maintenanceState?.lastRunFreedBytes;
  const showCleanFeedback = report?.mode === 'clean' && typeof freedBytes === 'number' && !isCleaning;
  const lastRunText = formatLastRunTime(report?.lastRunAt);
  const auditSummary = report?.lastAuditSummary?.trim() || '';
  const showCliCommands = !isOnline || cliExpanded;

  const handleCopyCmd = async (cmd: string) => {
    const ok = await copyTextWithFallback(cmd);
    clearCopyTimer();
    if (!ok) { setCopiedCmd(''); setCopyFallback(true); return; }
    setCopiedCmd(cmd);
    setCopyFallback(false);
    timerRef.current = window.setTimeout(() => { setCopiedCmd(''); timerRef.current = null; }, 1600);
  };

  return (
    <div
      ref={sectionRef}
      data-testid="host-maintenance-section"
      data-focused={highlighted ? 'true' : undefined}
      className={`mt-4 space-y-3 rounded-2xl bg-[var(--fill-2)] p-3.5 text-left text-sm transition ${highlighted ? 'ring-2 ring-amber-500/60' : ''}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
            <HardDrive size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span>{pick('存储与自维护管家', 'Storage & Self-Maintenance')}</span>
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-2)]">
            {isOnline
              ? pick('仅清理 MuseDesk 托管冗余（干净 worktree、日志轮转、WAL、孤儿临时文件与空闲会话），绝不触碰运行中任务与个人代码。', 'Cleans only MuseDesk-managed redundancy without touching active tasks or your repositories.')
              : pick('主机当前离线，可在本机终端运行离线自维护命令安全释放空间：', 'Host is offline. Run these local CLI commands for offline self-maintenance:')}
          </p>
        </div>
        {isOnline && (
          <button
            type="button"
            data-testid="host-maintenance-auto-toggle"
            aria-pressed={autoEnabled}
            disabled={isBusy}
            onClick={() => onUpdateConfig?.({ autoEnabled: !autoEnabled })}
            className={`inline-flex h-7.5 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition disabled:opacity-50 ${
              autoEnabled ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300' : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]'
            }`}
          >
            <ShieldCheck size={12} aria-hidden="true" />
            <span>{autoEnabled ? pick('低峰自动维护：开', 'Auto: On') : pick('低峰自动维护：关', 'Auto: Off')}</span>
          </button>
        )}
      </div>

      {showLowDiskBanner && report?.disk && renderLowDiskAlert(report.disk, pick, () => { dismissLowDiskAlert(host.id); setDismissedLowDisk(true); })}
      {isOnline && report && renderMaintenanceMetrics(report, pick)}

      {isOnline && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" data-testid="host-maintenance-dry-run-btn" disabled={isBusy} onClick={() => onRunDryRun?.(false)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-50">
            {isDryRunning ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
            <span>{isDryRunning ? pick('扫描预览中…', 'Scanning…') : pick('预览可释放空间（Dry-Run）', 'Dry-Run Preview')}</span>
          </button>
          <button type="button" data-testid="host-maintenance-clean-btn" disabled={isBusy} onClick={() => onRunClean?.()} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#0068d6]">
            {isCleaning ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            <span>{isCleaning ? pick('安全释放中…', 'Cleaning…') : pick('一键安全释放', 'Safe Clean')}</span>
          </button>
          {!isLoading && (
            <button type="button" data-testid="host-maintenance-refresh-btn" disabled={isBusy} onClick={() => onRequestStatus?.()} aria-label={pick('刷新存储状态', 'Refresh storage status')} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] disabled:opacity-50">
              <RefreshCw size={12} />
            </button>
          )}
        </div>
      )}

      {isOnline && dryRunReport && renderDryRunResult(dryRunReport, pick)}
      {renderMaintenanceStatusFooter({
        isOnline, showCleanFeedback, freedBytes, auditSummary, lastRunText,
        errorText: status === 'error' ? maintenanceState?.error : undefined,
        cliExpanded, pick, onToggleCli: () => setCliExpanded((v) => !v),
      })}
      {showCliCommands && renderMaintenanceCliPanel(isOnline, copiedCmd, copyFallback, pick, handleCopyCmd)}
    </div>
  );
}
