import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, HardDrive, Loader2, RefreshCw, Search, ShieldCheck, Sparkles, Terminal, X } from 'lucide-react';
import { isNonOwnerHost } from '@/features/team/teamApi';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import type { Host, HostMaintenanceState, MaintenanceConfigPatch } from '@/types/musedesk';

const CLI_DRY_RUN_CMD = 'musedesk-node maintenance dry-run --json';
const CLI_CLEAN_CMD = 'musedesk-node maintenance clean --json';
const LOW_DISK_DISMISS_MS = 24 * 60 * 60 * 1000;

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  const fixed = idx === 0 ? String(Math.round(val)) : val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2);
  return `${fixed} ${units[idx]}`;
}

export function isLowDiskAlertDismissed(hostId: string, now = Date.now()): boolean {
  if (!hostId || typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(`musedesk.lowDiskDismissed.${hostId}`);
    const ts = raw ? Number(raw) : NaN;
    return Number.isFinite(ts) && now - ts < LOW_DISK_DISMISS_MS;
  } catch {
    return false;
  }
}

export function dismissLowDiskAlert(hostId: string, now = Date.now()): void {
  if (!hostId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`musedesk.lowDiskDismissed.${hostId}`, String(now));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function formatLastRunTime(tsSec?: number): string {
  if (!tsSec || !Number.isFinite(tsSec) || tsSec <= 0) return '';
  const ms = tsSec < 1_000_000_000_000 ? tsSec * 1000 : tsSec;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function HostMaintenanceSection({
  open,
  host,
  maintenanceState,
  focusMaintenance = false,
  onRequestStatus,
  onRunDryRun,
  onRunClean,
  onUpdateConfig,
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
              ? pick(
                  '仅清理 MuseDesk 托管冗余（干净 worktree、日志轮转、WAL、孤儿临时文件与空闲会话），绝不触碰运行中任务与个人代码。',
                  'Cleans only MuseDesk-managed redundancy without touching active tasks or your repositories.',
                )
              : pick(
                  '主机当前离线，可在本机终端运行离线自维护命令安全释放空间：',
                  'Host is offline. Run these local CLI commands for offline self-maintenance:',
                )}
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
              autoEnabled
                ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
                : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]'
            }`}
          >
            <ShieldCheck size={12} aria-hidden="true" />
            <span>{autoEnabled ? pick('低峰自动维护：开', 'Auto: On') : pick('低峰自动维护：关', 'Auto: Off')}</span>
          </button>
        )}
      </div>

      {showLowDiskBanner && report?.disk && (
        <div data-testid="host-maintenance-low-disk-alert" className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 leading-relaxed">
              {pick(
                `磁盘剩余空间偏低（可用 ${formatStorageBytes(report.disk.freeBytes)}，${report.disk.freePercent.toFixed(1)}%），建议先预览并安全释放冗余。`,
                `Low disk space (${formatStorageBytes(report.disk.freeBytes)} free, ${report.disk.freePercent.toFixed(1)}%). Run Dry-Run to reclaim safe space.`,
              )}
            </div>
          </div>
          <button
            type="button"
            data-testid="host-maintenance-dismiss-low-disk"
            onClick={() => { dismissLowDiskAlert(host.id); setDismissedLowDisk(true); }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-900/10 px-2 py-0.5 text-[11px] font-semibold hover:bg-amber-900/20 dark:bg-amber-300/15"
          >
            <X size={11} aria-hidden="true" />
            <span>{pick('24h 忽略', 'Dismiss 24h')}</span>
          </button>
        </div>
      )}

      {isOnline && report && (
        <div data-testid="host-maintenance-metrics" className="grid grid-cols-2 gap-2 rounded-xl bg-[var(--surface-solid)]/70 p-2.5 text-xs ring-1 ring-black/5 dark:ring-white/8">
          <div>
            <div className="text-[11px] text-[var(--ink-3)]">{pick('托管区总占用', 'Managed Storage')}</div>
            <div data-testid="host-maintenance-managed-bytes" className="mt-0.5 font-mono text-sm font-bold text-[var(--ink)]">
              {formatStorageBytes(report.managedBytes)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--ink-3)]">{pick('分区可用空间', 'Partition Free')}</div>
            <div data-testid="host-maintenance-disk-free" className="mt-0.5 font-mono text-sm font-bold text-[var(--ink)]">
              {report.disk.totalBytes > 0
                ? `${formatStorageBytes(report.disk.freeBytes)} / ${formatStorageBytes(report.disk.totalBytes)}`
                : pick('暂不可用', 'N/A')}
            </div>
          </div>
        </div>
      )}

      {isOnline && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="host-maintenance-dry-run-btn"
            disabled={isBusy}
            onClick={() => onRunDryRun?.(false)}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isDryRunning ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
            <span>{isDryRunning ? pick('扫描预览中…', 'Scanning…') : pick('预览可释放空间（Dry-Run）', 'Dry-Run Preview')}</span>
          </button>
          <button
            type="button"
            data-testid="host-maintenance-clean-btn"
            disabled={isBusy}
            onClick={() => onRunClean?.()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#0068d6]"
          >
            {isCleaning ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            <span>{isCleaning ? pick('安全释放中…', 'Cleaning…') : pick('一键安全释放', 'Safe Clean')}</span>
          </button>
          {!isLoading && (
            <button
              type="button"
              data-testid="host-maintenance-refresh-btn"
              disabled={isBusy}
              onClick={() => onRequestStatus?.()}
              aria-label={pick('刷新存储状态', 'Refresh storage status')}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] disabled:opacity-50"
            >
              <RefreshCw size={12} />
            </button>
          )}
        </div>
      )}

      {showCleanFeedback && (
        <div data-testid="host-maintenance-clean-feedback" className="rounded-xl bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {freedBytes > 0
            ? pick(`已完成安全释放，共腾出 ${formatStorageBytes(freedBytes)}。`, `Safe clean finished: freed ${formatStorageBytes(freedBytes)}.`)
            : pick('安全巡检已完成，当前无待释放托管冗余。', 'Safe maintenance complete: no managed redundancy to clean.')}
        </div>
      )}

      {isOnline && dryRunReport && (
        <div data-testid="host-maintenance-dry-run-result" className="space-y-1.5 rounded-xl bg-[var(--surface-solid)]/80 p-3 text-xs ring-1 ring-black/5 dark:ring-white/8">
          <div className="flex items-center justify-between font-semibold text-[var(--ink)]">
            <span>{pick('预计可安全释放', 'Estimated Reclaimable')}</span>
            <span className="font-mono text-[var(--accent)]">{formatStorageBytes(dryRunReport.totalReclaimableBytes)}</span>
          </div>
          <div className="divide-y divide-[var(--sep)]">
            {dryRunReport.categories.map((cat) => (
              <div key={`${cat.layer}-${cat.id}`} className="flex items-center justify-between gap-2 py-1.5">
                <div className="min-w-0 flex-1">
                  <span className="mr-1.5 rounded bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--ink-2)]">{cat.layer}</span>
                  <span className="font-medium text-[var(--ink)]">{cat.label}</span>
                  {(!cat.safeAuto || cat.layer === 'L4') && (
                    <span data-testid="host-maintenance-l4-manual-badge" className="ml-1.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      {pick('默认不自动清理', 'Opt-in only')}
                    </span>
                  )}
                </div>
                <div className="shrink-0 font-mono text-[11px] text-[var(--ink-2)]">
                  {formatStorageBytes(cat.reclaimableBytes)}
                  {cat.skippedCount > 0 ? pick(` · 跳过 ${cat.skippedCount}`, ` · ${cat.skippedCount} skipped`) : ''}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {isOnline && (auditSummary || lastRunText) && (
        <div data-testid="host-maintenance-audit-summary" className="rounded-xl bg-[var(--surface-solid)]/60 px-3 py-2 text-xs text-[var(--ink-2)]">
          {lastRunText && <span className="font-mono text-[11px] text-[var(--ink-3)]">{pick('上次维护：', 'Last run: ')}{lastRunText}</span>}
          {auditSummary && <div className={lastRunText ? 'mt-0.5 text-[var(--ink)]' : 'text-[var(--ink)]'}>{auditSummary}</div>}
        </div>
      )}

      {isOnline && status === 'error' && maintenanceState?.error && (
        <div data-testid="host-maintenance-error" className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {maintenanceState.error}
        </div>
      )}

      {isOnline && (
        <button
          type="button"
          data-testid="host-maintenance-cli-toggle"
          aria-expanded={cliExpanded}
          onClick={() => setCliExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-2)] transition hover:text-[var(--ink)]"
        >
          {cliExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Terminal size={12} aria-hidden="true" />
          <span>{pick('离线自救命令（CLI）', 'Offline CLI commands')}</span>
        </button>
      )}

      {showCliCommands && (
        <div data-testid={isOnline ? 'host-maintenance-cli-panel' : 'host-maintenance-offline'} className="space-y-1.5">
          {[CLI_DRY_RUN_CMD, CLI_CLEAN_CMD].map((cmd) => (
            <div key={cmd} className="flex items-center justify-between gap-2 rounded-xl bg-[#14161f] px-3 py-2 font-mono text-xs text-zinc-100">
              <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">$ {cmd}</code>
              <button
                type="button"
                data-testid={cmd === CLI_DRY_RUN_CMD ? 'host-maintenance-cli-copy-dry-run' : 'host-maintenance-cli-copy-clean'}
                onClick={() => handleCopyCmd(cmd)}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 text-[11px] font-semibold text-white transition hover:bg-white/25"
              >
                {copiedCmd === cmd ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                <span>{copiedCmd === cmd ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
              </button>
            </div>
          ))}
          {copyFallback && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              {pick('当前浏览器限制自动复制，请手动选择上方命令复制。', 'Clipboard unavailable. Please copy manually.')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
